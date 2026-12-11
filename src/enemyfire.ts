import * as THREE from 'three';
import { CONFIG } from './config';
import type { Entity } from './entities';
import { hash1, lerp } from './noise';

/**
 * Tiros inimigos. Helicópteros e parte das lanchas atiram no jato quando ele está à frente deles,
 * dentro da faixa de alcance. Antes de cada disparo há um brilho de aviso (windup) no inimigo.
 * O projétil vai até onde o jato estava no momento do disparo: andar de lado basta para desviar.
 */

interface Bolt {
  x: number;
  y: number;
  d: number;
  vx: number;
  vy: number;
  vd: number;
  life: number;
  passed: boolean;
}

interface GunState {
  cooldown: number;
  /** > 0 durante o aviso antes do disparo. */
  windup: number;
  /** Tiros que ainda faltam na rajada atual e tempo até o próximo. */
  burstLeft: number;
  burstTimer: number;
}

const MAX_BOLTS = 48;
const MAX_WARN = 16;

export interface FireEvents {
  /** Um projétil saiu (posição do inimigo e distância até o jato). */
  onShot(x: number, y: number, d: number): void;
  /** Projétil passou raspando (para o som de aviso). */
  onNearMiss(): void;
  /** Projétil bateu no paredão. */
  onWall(x: number, y: number, d: number): void;
}

export class EnemyFire {
  readonly root = new THREE.Group();
  private bolts: Bolt[] = [];
  private guns = new WeakMap<Entity, GunState>();
  private boltMesh: THREE.InstancedMesh;
  private warnMesh: THREE.InstancedMesh;
  private warnings: { x: number; y: number; d: number; k: number }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private readonly forward = new THREE.Vector3(0, 0, -1);

  constructor(private readonly seed: number) {
    // Projétil: cápsula alongada em cor HDR (passa do limite de brilho → bloom).
    const boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.9, 0.35), toneMapped: true });
    const boltGeo = new THREE.CapsuleGeometry(0.32, 2.2, 3, 8).rotateX(Math.PI / 2);
    this.boltMesh = new THREE.InstancedMesh(boltGeo, boltMat, MAX_BOLTS);
    this.boltMesh.count = 0;
    this.boltMesh.frustumCulled = false;
    // Brilho de aviso: esfera aditiva que cresce durante o windup.
    const warnMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.2, 0.7, 0.25),
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.warnMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), warnMat, MAX_WARN);
    this.warnMesh.count = 0;
    this.warnMesh.frustumCulled = false;
    this.root.add(this.boltMesh, this.warnMesh);
  }

  /** Dificuldade (0–1) do último update: velocidade dos projéteis e lanchas com artilheiro. */
  private difficulty = 0;

  private gun(e: Entity): GunState | null {
    let g = this.guns.get(e);
    if (!g) {
      const [s0, s1] = CONFIG.enemyFire.boatShooterChance;
      const shooter = e.kind === 'heli' || e.kind === 'aa' || (e.kind === 'boat' && hash1(Math.round(e.d * 7 + e.x * 13), this.seed) < lerp(s0, s1, this.difficulty));
      if (!shooter) return null;
      // Primeiro disparo com atraso variado, para os inimigos não atirarem em sincronia.
      const [f0, fr] = CONFIG.enemyFire.firstShot;
      const delay = (f0 + hash1(Math.round(e.d * 3), this.seed + 5) * fr) * lerp(1, CONFIG.enemyFire.firstShotScale, this.difficulty);
      g = { cooldown: delay, windup: 0, burstLeft: 0, burstTimer: 0 };
      this.guns.set(e, g);
    }
    return g;
  }

  /**
   * @param enemies lista de entidades vivas
   * @param px,pd posição do jato; speed velocidade dele; difficulty 0–1
   * @param banks margens do rio numa distância d
   * @returns true se o jato foi atingido
   */
  update(
    dt: number,
    enemies: readonly Entity[],
    px: number,
    pd: number,
    speed: number,
    difficulty: number,
    firing: boolean,
    banks: (d: number) => [number, number],
    events: FireEvents,
  ): boolean {
    const cfg = CONFIG.enemyFire;
    const alt = CONFIG.player.altitude;
    this.warnings.length = 0;
    this.difficulty = difficulty;

    if (firing && pd >= cfg.startDistance) {
      for (const e of enemies) {
        if (!e.alive || !e.active || (e.kind !== 'heli' && e.kind !== 'boat' && e.kind !== 'aa')) continue;
        const ahead = e.d - pd;
        const maxRange = e.kind === 'aa' ? CONFIG.aa.maxRange : lerp(cfg.maxRange[0], cfg.maxRange[1], difficulty);
        if (ahead < cfg.minRange || ahead > maxRange) continue;
        const g = this.gun(e);
        if (!g) continue;
        const gy = e.kind === 'heli' ? e.y - 0.4 : e.kind === 'aa' ? 3.0 : 2.2;
        const gd = e.kind === 'aa' ? e.d - 2.5 : e.d - 1.5;
        if (g.burstLeft > 0) {
          // Rajada da bateria: tiros seguidos, cada um mirado de novo (um leve espalhamento).
          g.burstTimer -= dt;
          if (g.burstTimer <= 0) {
            this.fire(e.x, gy, gd, px + (Math.random() - 0.5) * 3, alt, pd, speed);
            events.onShot(e.x, gy, e.d);
            g.burstLeft--;
            g.burstTimer = CONFIG.aa.burstGap;
          }
        } else if (g.windup > 0) {
          g.windup -= dt;
          this.warnings.push({ x: e.x, y: gy, d: gd, k: 1 - g.windup / cfg.windup });
          if (g.windup <= 0) {
            this.fire(e.x, gy, gd, px, alt, pd, speed);
            events.onShot(e.x, gy, e.d);
            const [c0, c1] = e.kind === 'heli' ? cfg.heliCooldown : e.kind === 'aa' ? CONFIG.aa.cooldown : cfg.boatCooldown;
            g.cooldown = lerp(c0, c1, difficulty) * (0.85 + Math.random() * 0.3);
            if (e.kind === 'aa') {
              g.burstLeft = CONFIG.aa.burst - 1;
              g.burstTimer = CONFIG.aa.burstGap;
            }
          }
        } else {
          g.cooldown -= dt;
          if (g.cooldown <= 0) g.windup = cfg.windup;
        }
      }
    }

    // Movimento e colisão.
    const p = CONFIG.player;
    let hit = false;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      const prevD = b.d;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.d += b.vd * dt;
      b.life -= dt;
      // Varredura em d: o jato e o projétil se aproximam a ~70 m/s.
      const minD = Math.min(prevD, b.d) - cfg.radius - p.halfLength * 0.8;
      const maxD = Math.max(prevD, b.d) + cfg.radius + p.halfLength * 0.8;
      const lateral = Math.abs(b.x - px);
      if (pd >= minD && pd <= maxD && lateral < p.halfWidth * 0.8 + cfg.radius && firing) {
        hit = true;
        this.bolts.splice(i, 1);
        continue;
      }
      if (!b.passed && b.d < pd) {
        b.passed = true;
        if (lateral < 8) events.onNearMiss();
      }
      const [l, r] = banks(b.d);
      if (b.x < l - 1 || b.x > r + 1) {
        events.onWall(b.x, b.y, b.d);
        this.bolts.splice(i, 1);
        continue;
      }
      if (b.life <= 0 || b.d < pd - 60) this.bolts.splice(i, 1);
    }
    return hit;
  }

  private fire(sx: number, sy: number, sd: number, px: number, py: number, pd: number, speed: number): void {
    if (this.bolts.length >= MAX_BOLTS) return;
    const vb = lerp(CONFIG.enemyFire.speed[0], CONFIG.enemyFire.speed[1], this.difficulty);
    const t = Math.max(0.3, (sd - pd) / (vb + speed));
    this.bolts.push({ x: sx, y: sy, d: sd, vx: (px - sx) / t, vy: (py - sy) / t, vd: -vb, life: 6, passed: false });
  }

  render(time: number): void {
    let n = 0;
    for (const b of this.bolts) {
      this.p.set(b.x, b.y, -b.d);
      this.dir.set(b.vx, b.vy, -b.vd).normalize();
      this.q.setFromUnitVectors(this.forward, this.dir);
      this.s.setScalar(1);
      this.m.compose(this.p, this.q, this.s);
      this.boltMesh.setMatrixAt(n++, this.m);
    }
    this.boltMesh.count = n;
    this.boltMesh.instanceMatrix.needsUpdate = true;

    n = 0;
    for (const w of this.warnings) {
      if (n >= MAX_WARN) break;
      const pulse = 0.8 + 0.2 * Math.sin(time * 40);
      this.p.set(w.x, w.y, -w.d);
      this.q.identity();
      this.s.setScalar((0.3 + w.k * 1.1) * pulse);
      this.m.compose(this.p, this.q, this.s);
      this.warnMesh.setMatrixAt(n++, this.m);
    }
    this.warnMesh.count = n;
    this.warnMesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    this.bolts.length = 0;
    this.warnings.length = 0;
    this.guns = new WeakMap();
    this.boltMesh.count = 0;
    this.warnMesh.count = 0;
  }

  get count(): number {
    return this.bolts.length;
  }
}
