import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * Gradação de cor final (depois do tone mapping, em sRGB):
 * sombras levemente frias, luzes quentes, um pouco de contraste e vinheta — o "fim de tarde" da referência.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.32 },
    uWarmth: { value: 0.06 },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.08 },
    uFlash: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uWarmth;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uFlash;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 c = tex.rgb;
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // Tons divididos: sombras puxando para o azul-esverdeado, luzes para o âmbar.
      vec3 shadowTint = vec3(-0.02, 0.01, 0.03);
      vec3 lightTint = vec3(0.05, 0.02, -0.03);
      c += mix(shadowTint, lightTint, smoothstep(0.2, 0.8, luma)) * (uWarmth / 0.06);
      c = mix(vec3(luma), c, uSaturation);
      c = (c - 0.5) * uContrast + 0.5;
      vec2 q = vUv - 0.5;
      float v = 1.0 - dot(q, q) * 2.2 * uVignette * 2.0;
      c *= clamp(v, 0.0, 1.0);
      c = mix(c, vec3(1.0, 0.92, 0.8), uFlash);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), tex.a);
    }`,
};

export type Quality = 'alto' | 'médio' | 'baixo';

export const QUALITY: Record<Quality, { pixelRatio: number; bloom: boolean; shadows: boolean; shadowMap: number; msaa: number; ao: boolean }> = {
  alto: { pixelRatio: 2, bloom: true, shadows: true, shadowMap: 2048, msaa: 4, ao: false },
  médio: { pixelRatio: 1.25, bloom: true, shadows: true, shadowMap: 1024, msaa: 2, ao: false },
  baixo: { pixelRatio: 1, bloom: false, shadows: false, shadowMap: 512, msaa: 0, ao: false },
};

export class PostFX {
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  /** Oclusão de ambiente (sombra de contato nos cantos e junto à água). Custa um passe extra de normais. */
  private ao: GTAOPass;
  private grade: ShaderPass;
  private target: THREE.WebGLRenderTarget;

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, this.target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = new GTAOPass(scene, camera, size.x, size.y);
    // Faixas transparentes (espuma da margem, esteiras, fumaça) não entram no passe de normais:
    // elas ficam sobre a água e o AO as trataria como superfícies sólidas.
    const pass = this.ao as unknown as { _overrideVisibility(): void; _visibilityCache: THREE.Object3D[] };
    pass._overrideVisibility = () => {
      scene.traverse((o) => {
        if (!o.visible) return;
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        const hide = (o as THREE.Points).isPoints || (o as THREE.Line).isLine || o.userData.noAO || (m && !Array.isArray(m) && m.transparent && !m.depthWrite);
        if (hide) {
          o.visible = false;
          pass._visibilityCache.push(o);
        }
      });
    };
    // Meia resolução: o AO é um efeito suave e o filtro de remoção de ruído esconde a diferença; custa ~4× menos.
    const fullSetSize = this.ao.setSize.bind(this.ao);
    this.ao.setSize = (w: number, h: number) => fullSetSize(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
    this.ao.setSize(size.x, size.y);
    this.ao.updateGtaoMaterial({ radius: 4, distanceExponent: 1.5, thickness: 2, scale: 1, samples: 8 });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, rings: 2, samples: 8 });
    this.ao.blendIntensity = 0.85;
    this.composer.addPass(this.ao);
    // Limiar alto: só o que é realmente brilhante (traçantes, chamas, explosões) "vaza" luz.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.55, 0.45, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
  }

  set flash(v: number) {
    this.grade.uniforms.uFlash.value = v;
  }

  setBloom(on: boolean): void {
    this.bloom.enabled = on;
  }

  setAO(on: boolean): void {
    this.ao.enabled = on;
  }

  setMsaa(samples: number): void {
    this.target.samples = samples;
  }

  setSize(w: number, h: number): void {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  render(): void {
    this.composer.render();
  }
}
