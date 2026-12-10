import * as THREE from 'three';
import { CONFIG } from './config';
import { makeBomb, makeReticle } from './models';

interface Bullet {
  x: number;
  d: number;
  vd: number;
  travelled: number;
  active: boolean;
}

/** Canhão duplo. Os traçantes são um único InstancedMesh (uma chamada de desenho). */
export class Cannon {
  readonly mesh: THREE.InstancedMesh;
  private bullets: Bullet[] = [];
  private cooldown = 0;
  private matrix = new THREE.Matrix4();

  constructor(capacity = 80) {
    const geometry = new THREE.BoxGeometry(0.22, 0.22, 3.4);
    // Cor acima de 1 (HDR): o bloom faz o traçante brilhar.
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.1) });
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (let i = 0; i < capacity; i++) this.bullets.push({ x: 0, d: 0, vd: 0, travelled: 0, active: false });
  }

  /** Dispara se o intervalo permitir. Retorna true se disparou. */
  trigger(dt: number, held: boolean, x: number, d: number, playerSpeed: number): boolean {
    this.cooldown -= dt;
    if (!held || this.cooldown > 0) return false;
    this.cooldown = 1 / CONFIG.cannon.rate;
    for (const side of [-1, 1]) {
      const b = this.bullets.find((b) => !b.active);
      if (!b) break;
      b.x = x + side * CONFIG.cannon.spread;
      b.d = d + CONFIG.player.halfLength;
      b.vd = CONFIG.cannon.speed + playerSpeed;
      b.travelled = 0;
      b.active = true;
    }
    return true;
  }

  /**
   * Move os projéteis. `step` recebe o trecho percorrido no passo e devolve true se o projétil acabou.
   * `expire` é chamado quando o projétil chega ao fim do alcance.
   */
  update(dt: number, step: (x: number, d0: number, d1: number) => boolean, expire: (x: number, d: number) => void): void {
    for (const b of this.bullets) {
      if (!b.active) continue;
      const d0 = b.d;
      const delta = b.vd * dt;
      b.d += delta;
      b.travelled += delta;
      if (step(b.x, d0, b.d)) {
        b.active = false;
      } else if (b.travelled > CONFIG.cannon.range) {
        b.active = false;
        expire(b.x, b.d);
      }
    }
  }

  render(altitude: number): void {
    let n = 0;
    for (const b of this.bullets) {
      if (!b.active) continue;
      this.matrix.makeTranslation(b.x, altitude - 0.25, -b.d);
      this.mesh.setMatrixAt(n++, this.matrix);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    for (const b of this.bullets) b.active = false;
    this.cooldown = 0;
  }
}

interface Bomb {
  x: number;
  d: number;
  vd: number;
  t: number;
  active: boolean;
  obj: THREE.Group;
}

/** Bombas em queda e retículo de mira no ponto de impacto previsto. */
export class BombBay {
  readonly root = new THREE.Group();
  readonly reticle: THREE.Group;
  private bombs: Bomb[] = [];
  private gravity: number;

  constructor() {
    const { fallTime, radius } = CONFIG.bomb;
    this.gravity = (2 * CONFIG.player.altitude) / (fallTime * fallTime);
    for (let i = 0; i < 4; i++) {
      const obj = makeBomb();
      obj.visible = false;
      this.root.add(obj);
      this.bombs.push({ x: 0, d: 0, vd: 0, t: 0, active: false, obj });
    }
    this.reticle = makeReticle(radius);
    this.reticle.visible = false;
    this.root.add(this.reticle);
  }

  /** Quanto à frente (m) uma bomba lançada agora vai cair. */
  static throwDistance(speed: number): number {
    const { lead, throwFactor, fallTime } = CONFIG.bomb;
    return lead + speed * throwFactor * fallTime;
  }

  drop(x: number, d: number, speed: number): void {
    const b = this.bombs.find((b) => !b.active);
    if (!b) return;
    b.x = x;
    b.d = d;
    b.vd = BombBay.throwDistance(speed) / CONFIG.bomb.fallTime;
    b.t = 0;
    b.active = true;
    b.obj.visible = true;
  }

  update(dt: number, detonate: (x: number, d: number) => void): void {
    for (const b of this.bombs) {
      if (!b.active) continue;
      b.t += dt;
      b.d += b.vd * dt;
      const y = CONFIG.player.altitude - 0.6 - 0.5 * this.gravity * b.t * b.t;
      b.obj.position.set(b.x, Math.max(y, 0), -b.d);
      // Inclina o nariz para baixo conforme cai.
      b.obj.rotation.x = Math.atan2(-this.gravity * b.t, b.vd);
      if (b.t >= CONFIG.bomb.fallTime) {
        b.active = false;
        b.obj.visible = false;
        detonate(b.x, b.d);
      }
    }
  }

  showReticle(x: number, d: number, y: number, time: number): void {
    this.reticle.visible = true;
    this.reticle.position.set(x, y + 0.2, -d);
    this.reticle.rotation.z = time * 1.5;
    const s = 1 + Math.sin(time * 10) * 0.04;
    this.reticle.scale.set(s, s, s);
  }

  hideReticle(): void {
    this.reticle.visible = false;
  }

  clear(): void {
    for (const b of this.bombs) {
      b.active = false;
      b.obj.visible = false;
    }
    this.reticle.visible = false;
  }
}
