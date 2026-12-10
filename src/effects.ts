import * as THREE from 'three';

/**
 * Efeitos visuais com pools fixos (nenhuma alocação durante a partida):
 * - partículas em billboard (fogo, faíscas, fumaça, gotas), uma chamada de desenho por tipo;
 * - malhas para a coluna d'água e a onda de choque.
 */

// ---------- Texturas geradas em canvas (sem arquivos externos) ----------

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

const softDot = canvasTexture(64, (ctx, s) => {
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
});

const puff = canvasTexture(128, (ctx, s) => {
  // Vários círculos suaves sobrepostos formam uma nuvem irregular.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 18; i++) {
    const a = rnd() * Math.PI * 2;
    const r = rnd() * s * 0.22;
    const x = s / 2 + Math.cos(a) * r;
    const y = s / 2 + Math.sin(a) * r;
    const rad = s * (0.14 + rnd() * 0.16);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }
});

// ---------- Sistema de partículas ----------

type Curve = (t: number, base: THREE.Color, out: Float32Array, i: number) => number;

interface SystemOptions {
  capacity: number;
  texture: THREE.Texture;
  blending: THREE.Blending;
  /** Escreve rgba em out[i..i+3] para a idade normalizada t; retorna o fator de tamanho (0..1 → tamanho inicial..final). */
  curve: Curve;
  drag: number;
}

class ParticleSystem {
  readonly points: THREE.Points;
  private readonly capacity: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly color: Float32Array;
  private readonly size: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly size0: Float32Array;
  private readonly size1: Float32Array;
  private readonly gravity: Float32Array;
  private readonly base: THREE.Color[];
  private next = 0;
  private alive = 0;
  readonly material: THREE.ShaderMaterial;

  constructor(private opts: SystemOptions) {
    const n = (this.capacity = opts.capacity);
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.color = new Float32Array(n * 4);
    this.size = new Float32Array(n);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n).fill(-1);
    this.size0 = new Float32Array(n);
    this.size1 = new Float32Array(n);
    this.gravity = new Float32Array(n);
    this.base = Array.from({ length: n }, () => new THREE.Color());

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(this.color, 4).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: opts.blending,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 600 }, uMap: { value: null } }]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        attribute float aSize;
        attribute vec4 aColor;
        uniform float uScale;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(-mvPosition.z, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        uniform sampler2D uMap;
        varying vec4 vColor;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(vColor.rgb, vColor.a * tex.a);
          if (gl_FragColor.a < 0.004) discard;
          #include <fog_fragment>
        }`,
    });
    this.material.uniforms.uMap.value = opts.texture;
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
  }

  emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size0: number,
    size1: number,
    gravity: number,
    color: THREE.ColorRepresentation,
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.age[i] = 0;
    this.life[i] = life;
    this.size0[i] = size0;
    this.size1[i] = size1;
    this.gravity[i] = gravity;
    this.base[i].set(color);
  }

  update(dt: number): void {
    const { pos, vel, age, life, size, color } = this;
    const drag = Math.exp(-this.opts.drag * dt);
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (life[i] < 0) continue;
      age[i] += dt;
      const t = age[i] / life[i];
      if (t >= 1) {
        life[i] = -1;
        size[i] = 0;
        color[i * 4 + 3] = 0;
        continue;
      }
      alive++;
      const j = i * 3;
      vel[j] *= drag;
      vel[j + 1] = vel[j + 1] * drag + this.gravity[i] * dt;
      vel[j + 2] *= drag;
      pos[j] += vel[j] * dt;
      pos[j + 1] = Math.max(pos[j + 1] + vel[j + 1] * dt, -0.5);
      pos[j + 2] += vel[j + 2] * dt;
      const k = this.opts.curve(t, this.base[i], color, i * 4);
      size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * k;
    }
    this.alive = alive;
    if (alive > 0 || this.points.visible) {
      const g = this.points.geometry;
      g.attributes.position.needsUpdate = true;
      g.attributes.aColor.needsUpdate = true;
      g.attributes.aSize.needsUpdate = true;
    }
    this.points.visible = alive > 0;
  }

  get count(): number {
    return this.alive;
  }

  clear(): void {
    this.life.fill(-1);
    this.size.fill(0);
    this.points.visible = false;
  }
}

// Curvas de cor/tamanho.
const FIRE_STOPS = [new THREE.Color(1, 0.95, 0.75), new THREE.Color(1, 0.62, 0.18), new THREE.Color(0.85, 0.22, 0.05), new THREE.Color(0.15, 0.08, 0.05)];
const tmp = new THREE.Color();
const fireCurve: Curve = (t, _base, out, i) => {
  const f = Math.min(t * 3, 2.999);
  const k = Math.floor(f);
  tmp.copy(FIRE_STOPS[k]).lerp(FIRE_STOPS[k + 1], f - k);
  const hdr = 3.2 * (1 - t); // acima de 1: o bloom faz o fogo brilhar
  out[i] = tmp.r * hdr;
  out[i + 1] = tmp.g * hdr;
  out[i + 2] = tmp.b * hdr;
  out[i + 3] = Math.min(1, (1 - t) * 1.6);
  return 1 - (1 - t) * (1 - t);
};
const sparkCurve: Curve = (t, base, out, i) => {
  const hdr = 4 * (1 - t);
  out[i] = base.r * hdr;
  out[i + 1] = base.g * hdr;
  out[i + 2] = base.b * hdr;
  out[i + 3] = 1 - t;
  return t;
};
const smokeCurve: Curve = (t, base, out, i) => {
  out[i] = base.r;
  out[i + 1] = base.g;
  out[i + 2] = base.b;
  out[i + 3] = Math.min(t * 6, 1) * (1 - t) * 0.75;
  return Math.sqrt(t);
};
const dropCurve: Curve = (t, base, out, i) => {
  out[i] = base.r;
  out[i + 1] = base.g;
  out[i + 2] = base.b;
  out[i + 3] = (1 - t) * 0.9;
  return t;
};

// ---------- Malhas com pool (coluna d'água e onda de choque) ----------

interface MeshSlot {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  size: number;
  active: boolean;
}

class MeshPool {
  private slots: MeshSlot[] = [];
  private next = 0;

  constructor(
    parent: THREE.Object3D,
    count: number,
    geometry: THREE.BufferGeometry,
    params: THREE.MeshBasicMaterialParameters,
    private readonly animate: (s: MeshSlot, t: number) => void,
  ) {
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, ...params });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      parent.add(mesh);
      this.slots.push({ mesh, material, age: 0, life: 1, size: 1, active: false });
    }
  }

  spawn(x: number, y: number, z: number, size: number, life: number): void {
    const s = this.slots[this.next];
    this.next = (this.next + 1) % this.slots.length;
    s.mesh.position.set(x, y, z);
    s.mesh.rotation.y = Math.random() * Math.PI * 2;
    Object.assign(s, { age: 0, life, size, active: true });
    s.mesh.visible = true;
    this.animate(s, 0);
  }

  update(dt: number): void {
    for (const s of this.slots) {
      if (!s.active) continue;
      s.age += dt;
      const t = s.age / s.life;
      if (t >= 1) {
        s.active = false;
        s.mesh.visible = false;
      } else {
        this.animate(s, t);
      }
    }
  }

  clear(): void {
    for (const s of this.slots) {
      s.active = false;
      s.mesh.visible = false;
    }
  }
}

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class Effects {
  readonly root = new THREE.Group();
  private fire: ParticleSystem;
  private sparks: ParticleSystem;
  private smoke: ParticleSystem;
  private drops: ParticleSystem;
  private column: MeshPool;
  private ring: MeshPool;

  constructor() {
    this.smoke = new ParticleSystem({ capacity: 360, texture: puff, blending: THREE.NormalBlending, curve: smokeCurve, drag: 0.8 });
    this.drops = new ParticleSystem({ capacity: 500, texture: softDot, blending: THREE.NormalBlending, curve: dropCurve, drag: 0.4 });
    this.fire = new ParticleSystem({ capacity: 420, texture: puff, blending: THREE.AdditiveBlending, curve: fireCurve, drag: 2.6 });
    this.sparks = new ParticleSystem({ capacity: 420, texture: softDot, blending: THREE.AdditiveBlending, curve: sparkCurve, drag: 0.6 });
    // Ordem de desenho: fumaça atrás, fogo e faíscas por cima.
    this.smoke.points.renderOrder = 2;
    this.drops.points.renderOrder = 3;
    this.fire.points.renderOrder = 4;
    this.sparks.points.renderOrder = 5;
    this.root.add(this.smoke.points, this.drops.points, this.fire.points, this.sparks.points);

    const column = new THREE.CylinderGeometry(0.35, 1, 1, 14, 1, true).translate(0, 0.5, 0);
    this.column = new MeshPool(this.root, 24, column, { color: '#eef6f6', side: THREE.DoubleSide }, (s, t) => {
      const h = Math.sin(Math.min(t * 1.5, 1) * Math.PI) * s.size * 2.4;
      const w = s.size * (0.45 + t * 0.7);
      s.mesh.scale.set(w, Math.max(h, 0.01), w);
      s.material.opacity = 0.75 * (1 - t);
    });
    const ringGeometry = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
    this.ring = new MeshPool(this.root, 10, ringGeometry, { color: '#ffffff', side: THREE.DoubleSide }, (s, t) => {
      s.mesh.scale.setScalar(0.5 + easeOut(t) * s.size);
      s.material.opacity = 0.65 * (1 - t);
    });
  }

  /** Converte o tamanho em metros para pixels: chamar ao redimensionar a tela ou mudar o FOV. */
  setViewport(heightPx: number, fovDeg: number): void {
    const scale = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
    for (const s of [this.fire, this.sparks, this.smoke, this.drops]) s.material.uniforms.uScale.value = scale;
  }

  /** Bola de fogo, faíscas, destroços e fumaça. size ≈ raio em metros. */
  explosion(x: number, y: number, z: number, size: number): void {
    const n = Math.round(10 + size * 2.5);
    for (let i = 0; i < n; i++) {
      const v = randomDir();
      const sp = rand(0.6, 1.6) * size * 1.6;
      this.fire.emit(x + v.x * size * 0.2, y + v.y * size * 0.2, z + v.z * size * 0.2, v.x * sp, Math.abs(v.y) * sp + size * 0.6, v.z * sp, rand(0.35, 0.75), size * 0.7, size * rand(1.4, 2.1), 2, 0xffffff);
    }
    for (let i = 0; i < n; i++) {
      const v = randomDir();
      const sp = rand(10, 26) * Math.sqrt(size / 4);
      this.sparks.emit(x, y, z, v.x * sp, Math.abs(v.y) * sp * 0.9 + 4, v.z * sp, rand(0.4, 0.95), 0.45, 0.1, -26, '#ffc870');
    }
    // Destroços escuros caindo.
    for (let i = 0; i < Math.round(size * 1.5); i++) {
      const v = randomDir();
      const sp = rand(6, 16);
      this.drops.emit(x, y, z, v.x * sp, Math.abs(v.y) * sp + 6, v.z * sp, rand(0.7, 1.2), 0.5, 0.35, -28, '#2b2620');
    }
    for (let i = 0; i < Math.round(4 + size * 1.2); i++) {
      this.smoke.emit(
        x + rand(-1, 1) * size * 0.6,
        y + size * 0.3,
        z + rand(-1, 1) * size * 0.6,
        rand(-1.5, 1.5),
        rand(2.5, 5.5),
        rand(-1.5, 1.5),
        rand(1.6, 2.6),
        size * 1.1,
        size * rand(2.8, 3.8),
        0.6,
        i % 3 === 0 ? '#5a554d' : '#3c3a36',
      );
    }
  }

  /** Coluna d'água com gotas e névoa. */
  splashAt(x: number, z: number, size: number): void {
    this.column.spawn(x, 0, z, size, 0.6 + size * 0.07);
    const n = Math.round(6 + size * 5);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(0.5, 1.6) * size;
      this.drops.emit(x, 0.2, z, Math.cos(a) * r, rand(5, 11) * Math.sqrt(size), Math.sin(a) * r, rand(0.6, 1.0), size * 0.22, size * 0.12, -24, '#f2f8f8');
    }
    for (let i = 0; i < Math.max(1, Math.round(size)); i++) {
      this.smoke.emit(x + rand(-1, 1) * size * 0.5, size * 0.6, z + rand(-1, 1) * size * 0.5, rand(-1, 1), rand(1, 2.5), rand(-1, 1), rand(0.8, 1.4), size * 0.9, size * 2.2, 0, '#e8f0f0');
    }
  }

  shockwave(x: number, y: number, z: number, radius: number): void {
    this.ring.spawn(x, y + 0.15, z, radius, 0.7);
  }

  /** Impacto de projétil: faíscas e um clarão curto. */
  sparkAt(x: number, y: number, z: number): void {
    this.fire.emit(x, y, z, 0, 0, 0, 0.12, 1.2, 1.8, 0, 0xffffff);
    for (let i = 0; i < 5; i++) {
      const v = randomDir();
      this.sparks.emit(x, y, z, v.x * 14, Math.abs(v.y) * 12 + 2, v.z * 14, rand(0.15, 0.35), 0.3, 0.05, -20, '#ffd27a');
    }
  }

  /** Impacto no paredão: faíscas e poeira. */
  dustAt(x: number, y: number, z: number): void {
    this.sparkAt(x, y, z);
    this.smoke.emit(x, y, z, rand(-1, 1), rand(0.5, 1.5), rand(-1, 1), rand(0.5, 0.9), 0.8, 2.4, 0, '#8a7f6c');
  }

  /** Clarão na boca do canhão. */
  muzzle(x: number, y: number, z: number): void {
    this.fire.emit(x, y, z, 0, 0, -20, 0.06, 1.1, 0.6, 0, 0xffffff);
  }

  get particleCount(): number {
    return this.fire.count + this.sparks.count + this.smoke.count + this.drops.count;
  }

  update(dt: number): void {
    this.fire.update(dt);
    this.sparks.update(dt);
    this.smoke.update(dt);
    this.drops.update(dt);
    this.column.update(dt);
    this.ring.update(dt);
  }

  clear(): void {
    this.fire.clear();
    this.sparks.clear();
    this.smoke.clear();
    this.drops.clear();
    this.column.clear();
    this.ring.clear();
  }
}

const dir = new THREE.Vector3();
function randomDir(): THREE.Vector3 {
  const u = Math.random() * 2 - 1;
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - u * u);
  return dir.set(r * Math.cos(a), u, r * Math.sin(a));
}
