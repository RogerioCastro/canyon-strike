import * as THREE from 'three';

/** Tempo compartilhado pelos shaders animados (água, espuma, esteiras). */
export const waterTime = { value: 0 };
/** Cor da água rasa junto às margens (muda com o ambiente). */
export const shallowColor = { value: new THREE.Color(0.34, 0.47, 0.37) };

const NOISE_GLSL = /* glsl */ `
  float wHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float wNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash(i), wHash(i + vec2(1, 0)), u.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), u.x), u.y);
  }
`;

/**
 * Água: MeshStandardMaterial com a normal perturbada por ondas procedurais.
 * Mantém iluminação, sombras, névoa e reflexo do ambiente do Three.js.
 * O rio corre em +Z (em direção ao jogador, que sobe o rio).
 */
export function makeWaterMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: '#1b4e4a',
    roughness: 0.12,
    metalness: 0.05,
    transparent: true,
    opacity: 0.93,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vWPos;
        ${NOISE_GLSL}
        vec2 waveGrad(vec2 p, vec2 dir, float freq, float amp, float speed) {
          dir = normalize(dir);
          float ph = dot(p, dir) * freq - uTime * speed;
          return dir * freq * amp * cos(ph);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Faixas de espuma arrastadas pela correnteza.
        vec2 fp = vec2(vWPos.x * 0.09, vWPos.z * 0.025 - uTime * 0.18);
        float streak = smoothstep(0.72, 0.95, wNoise(fp) * 0.7 + wNoise(fp * 3.1) * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.86, 0.85), streak * 0.35);
        // Variação lenta de tom (áreas mais fundas e mais rasas).
        float tone = wNoise(vWPos.xz * 0.012);
        diffuseColor.rgb *= 0.85 + 0.3 * tone;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vWPos.xz;
          vec2 g = vec2(0.0);
          g += waveGrad(p, vec2(0.15, -1.0), 0.21, 0.10, 2.2);
          g += waveGrad(p, vec2(-0.6, -1.0), 0.37, 0.06, 2.9);
          g += waveGrad(p, vec2(0.8, -0.7), 0.61, 0.035, 3.7);
          g += waveGrad(p, vec2(-1.0, -0.2), 1.13, 0.018, 4.4);
          // Ruído fino para quebrar a regularidade.
          vec2 np = p * 0.45 + vec2(0.0, -uTime * 0.8);
          float e = 0.35;
          float n0 = wNoise(np);
          g += vec2(wNoise(np + vec2(e, 0.0)) - n0, wNoise(np + vec2(0.0, e)) - n0) * 0.12;
          vec3 nWorld = normalize(vec3(-g.x, 1.0, -g.y));
          normal = normalize((viewMatrix * vec4(nWorld, 0.0)).xyz);
        }`,
      );
  };
  return material;
}

function withSharedTime(m: THREE.ShaderMaterial): THREE.ShaderMaterial {
  m.uniforms.uTime = waterTime;
  return m;
}

/** Largura (m) da faixa de margem: água rasa + espuma. */
export const SHORE_WIDTH = 10;

/**
 * Margem: água rasa mais clara e espuma ao longo da beira.
 * uv.x = distância ao longo do rio (m); uv.y = 0 na margem, 1 a SHORE_WIDTH metros para dentro da água.
 */
export function makeFoamMaterial(): THREE.ShaderMaterial {
  const material = withSharedTime(new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec3 uShallow;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        float m = vUv.y * ${SHORE_WIDTH.toFixed(1)};      // metros a partir da margem
        float f = clamp(m / 5.0, 0.0, 1.0);          // espuma nos primeiros 5 m
        float edge = 1.0 - f;
        // Linhas de arrebentação que vão e voltam.
        float lap = sin(f * 9.0 - uTime * 2.4 + wNoise(vec2(vUv.x * 0.15, uTime * 0.2)) * 6.0) * 0.5 + 0.5;
        float n = wNoise(vec2(vUv.x * 0.6, f * 3.0 + uTime * 0.6));
        float n2 = wNoise(vec2(vUv.x * 2.3, f * 6.0 - uTime * 0.9));
        float breakup = smoothstep(0.25, 0.75, n * 0.6 + n2 * 0.4);
        float foam = clamp((0.6 * pow(edge, 3.0) + 0.5 * pow(lap, 3.0) * edge * edge) * breakup * 0.85, 0.0, 0.8);
        // Água rasa: fundo de areia aparecendo, esverdeado e mais claro perto da margem.
        float shallow = (1.0 - smoothstep(0.0, ${(SHORE_WIDTH - 1).toFixed(1)}, m)) * (0.42 + 0.12 * wNoise(vec2(vUv.x * 0.12, m * 0.3)));
        vec3 col = mix(uShallow, vec3(0.9, 0.95, 0.94), foam / max(foam + shallow * (1.0 - foam), 0.001));
        float a = foam + shallow * (1.0 - foam);
        gl_FragColor = vec4(col, a);
        #include <fog_fragment>
      }`,
  }));
  material.uniforms.uShallow = shallowColor;
  return material;
}

/**
 * Esteira em "V" atrás das lanchas. uv.y = 0 na popa, 1 no fim da esteira.
 */
export function makeWakeMaterial(): THREE.ShaderMaterial {
  return withSharedTime(new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        float x = abs(vUv.x - 0.5) * 2.0;          // 0 no centro, 1 nas bordas
        float spread = 0.25 + vUv.y * 0.75;        // a esteira abre para trás
        float arms = smoothstep(0.25, 0.0, abs(x - spread * 0.85)) ;
        float center = smoothstep(0.35, 0.0, x) * (1.0 - vUv.y);
        float n = wNoise(vec2(vUv.x * 12.0, vUv.y * 18.0 - uTime * 6.0));
        float a = (arms * 0.8 + center * 0.9) * (0.5 + 0.7 * n) * (1.0 - vUv.y);
        gl_FragColor = vec4(vec3(0.94, 0.97, 0.97), clamp(a, 0.0, 0.85));
        #include <fog_fragment>
      }`,
  }));
}

/**
 * Mapa de ambiente (reflexos na água e no metal) gerado a partir de um céu em gradiente
 * com brilho controlado: zênite azul, horizonte claro e quente, chão escuro, halo do sol.
 */
export function makeEnvironment(renderer: THREE.WebGLRenderer, sunDirection: THREE.Vector3): THREE.Texture {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSun: { value: sunDirection.clone().normalize() },
      uZenith: { value: new THREE.Color('#5f8fb3') },
      uHorizon: { value: new THREE.Color('#d9dccd') },
      uGround: { value: new THREE.Color('#3d3a2e') },
      uSunColor: { value: new THREE.Color('#ffd9a0') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun, uZenith, uHorizon, uGround, uSunColor;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
        vec3 col = h >= 0.0 ? sky : mix(uHorizon * 0.6, uGround, clamp(-h * 4.0, 0.0, 1.0));
        float sd = max(dot(d, normalize(uSun)), 0.0);
        col += uSunColor * (pow(sd, 400.0) * 6.0 + pow(sd, 12.0) * 0.35);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), material);
  const skyScene = new THREE.Scene();
  skyScene.add(sphere);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(skyScene, 0, 1, 500).texture;
  pmrem.dispose();
  sphere.geometry.dispose();
  material.dispose();
  return texture;
}
