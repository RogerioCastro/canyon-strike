import * as THREE from 'three';
import { CONFIG } from './config';
import { hash1, mulberry32 } from './noise';
import type { RiverModel } from './river';
import { BRIDGE_DECK_Y, makeBoat, makeBridge, makeCrate, makeDepot, makeHeli, makeTruck } from './models';

export type Kind = 'boat' | 'heli' | 'depot' | 'crate' | 'truck' | 'bridge';

export interface Entity {
  kind: Kind;
  x: number;
  d: number;
  y: number;
  /** Meia-largura (x) e meio-comprimento (d) da caixa de colisão no plano da água. */
  halfX: number;
  halfD: number;
  hp: number;
  points: number;
  /** Alvo aéreo: a bomba não atinge. */
  air: boolean;
  /** Colide com o jogador (depósitos e caixas não: o jato passa por cima). */
  solid: boolean;
  alive: boolean;
  /** Já entrou no alcance de ativação (começa a se mover). */
  active: boolean;
  moving: boolean;
  vx: number;
  minX: number;
  maxX: number;
  obj: THREE.Group;
  bridgeIndex?: number;
  reinforced?: boolean;
  span?: THREE.Group;
  piers?: THREE.Group;
  bridge?: Entity;
}

const HALF_PI = Math.PI / 2;

/**
 * Entidades do rio (inimigos, depósitos, caixas, pontes).
 * Cada bloco gera as suas com uma semente própria: depois de renascer, o mesmo trecho
 * tem os mesmos inimigos nos mesmos lugares, o que permite memorizar o percurso.
 */
export class Entities {
  readonly root = new THREE.Group();
  list: Entity[] = [];
  /** Índice da última ponte destruída: pontes até ela não renascem. */
  lastBridgeDestroyed = 0;
  /** Sem inimigos neste intervalo de d (zona segura após o ponto de partida). */
  safeFrom = 0;
  safeUntil: number = CONFIG.enemies.safeZone;

  constructor(private model: RiverModel) {}

  setModel(model: RiverModel): void {
    this.clear();
    this.model = model;
  }

  clear(): void {
    for (const e of this.list) this.root.remove(e.obj);
    this.list = [];
  }

  // ---------- Geração ----------

  spawnChunk(index: number, d0: number, d1: number): void {
    const m = this.model;
    const sl = CONFIG.world.sectorLength;

    const k = Math.ceil(d0 / sl);
    if (k >= 1 && k * sl < d1 && k > this.lastBridgeDestroyed) this.spawnBridge(k);

    if (index === 0) return;
    const rand = mulberry32(Math.floor(hash1(index * 7 + 3, m.seed + 4049) * 2 ** 31));
    const diff = m.difficulty(d0);
    const L = d1 - d0;
    const nearBridge = (d: number) => {
      const b = m.nearestBridge(d);
      return b > 0 && Math.abs(d - b) < CONFIG.enemies.bridgeClearance;
    };
    const inSafeZone = (d: number) => d >= this.safeFrom && d < this.safeUntil;

    // Depósito junto a uma das margens.
    {
      const roll = rand();
      const d = d0 + 15 + rand() * (L - 30);
      const side = rand() < 0.5 ? -1 : 1;
      if (roll < CONFIG.fuel.depotChance && !nearBridge(d)) this.spawnDepot(d, side);
    }

    // Caixa de suprimento (+1 bomba), rara.
    {
      const roll = rand();
      const d = d0 + rand() * L;
      const t = rand();
      if (roll < CONFIG.enemies.crateChance && !nearBridge(d) && !inSafeZone(d)) this.spawnCrate(d, t);
    }

    // Inimigos: mais e mais rápidos conforme a dificuldade.
    const count = Math.floor(rand() * (1.8 + diff * 2.6)) + (rand() < 0.55 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const d = d0 + rand() * L;
      const kindRoll = rand();
      const t = rand();
      const moveRoll = rand();
      const dirRoll = rand();
      const speedRoll = rand();
      if (nearBridge(d) || inSafeZone(d)) continue;
      const dir = dirRoll < 0.5 ? -1 : 1;
      if (kindRoll < 0.32 + diff * 0.18) {
        this.spawnHeli(d, t, dir * (10 + diff * 8 + speedRoll * 5));
      } else {
        const moving = moveRoll < 0.4 + diff * 0.35;
        this.spawnBoat(d, t, moving, dir * (6 + diff * 6 + speedRoll * 4));
      }
    }
  }

  private add(e: Omit<Entity, 'alive' | 'active' | 'minX' | 'maxX'> & Partial<Entity>): Entity {
    const entity: Entity = { alive: true, active: false, minX: -Infinity, maxX: Infinity, ...e };
    entity.obj.position.set(entity.x, entity.y, -entity.d);
    this.root.add(entity.obj);
    this.list.push(entity);
    return entity;
  }

  /** Posição x a uma fração t (0..1) da largura útil do rio. */
  private xAcross(d: number, t: number, margin: number): number {
    const [l, r] = this.model.banks(d);
    return l + margin + t * Math.max(0, r - l - 2 * margin);
  }

  private spawnBoat(d: number, t: number, moving: boolean, vx: number): void {
    const obj = makeBoat();
    if (moving) obj.rotation.y = vx > 0 ? -HALF_PI : HALF_PI;
    else {
      obj.rotation.y = Math.PI; // parada, de frente para o jogador
      obj.getObjectByName('wake')!.visible = false;
    }
    this.add({
      kind: 'boat',
      x: this.xAcross(d, t, 6),
      d,
      y: 0,
      halfX: moving ? 4.4 : 1.7,
      halfD: moving ? 1.7 : 4.4,
      hp: 2,
      points: CONFIG.points.boat,
      air: false,
      solid: true,
      moving,
      vx,
      obj,
    });
  }

  private spawnHeli(d: number, t: number, vx: number): void {
    const obj = makeHeli();
    obj.rotation.y = vx > 0 ? -HALF_PI : HALF_PI;
    this.add({
      kind: 'heli',
      x: this.xAcross(d, t, 6),
      d,
      y: 7.5,
      halfX: 3.2,
      halfD: 2.6,
      hp: 1,
      points: CONFIG.points.heli,
      air: true,
      solid: true,
      moving: true,
      vx,
      obj,
    });
  }

  private spawnDepot(d: number, side: number): void {
    const half = this.model.width(d) / 2;
    this.add({
      kind: 'depot',
      x: this.model.center(d) + side * (half - 5.2),
      d,
      y: 0,
      halfX: 4.5,
      halfD: 5.5,
      hp: 2,
      points: CONFIG.points.depot,
      air: false,
      solid: false,
      moving: false,
      vx: 0,
      obj: makeDepot(),
    });
  }

  private spawnCrate(d: number, t: number): void {
    this.add({
      kind: 'crate',
      x: this.xAcross(d, t, 8),
      d,
      y: 0,
      halfX: 1.8,
      halfD: 1.8,
      hp: 1,
      points: 0,
      air: false,
      solid: false,
      moving: false,
      vx: 0,
      obj: makeCrate(),
    });
  }

  private spawnBridge(k: number): void {
    const m = this.model;
    const d = k * CONFIG.world.sectorLength;
    const width = m.width(d);
    const length = width + 28;
    const reinforced = m.isReinforcedBridge(k);
    const piers = width > 46 ? [-width * 0.27, width * 0.27] : [0];
    const parts = makeBridge(length, piers, reinforced);
    const piersGroup = new THREE.Group();
    for (const child of [...parts.root.children]) if (child !== parts.span) piersGroup.add(child);
    parts.root.add(piersGroup);

    const bridge = this.add({
      kind: 'bridge',
      x: m.center(d),
      d,
      y: 0,
      halfX: length / 2,
      halfD: 3.8,
      hp: reinforced ? CONFIG.bridge.reinforcedHp : CONFIG.bridge.hp,
      points: CONFIG.points.bridge,
      air: false,
      solid: true,
      moving: false,
      vx: 0,
      obj: parts.root,
      bridgeIndex: k,
      reinforced,
      span: parts.span,
      piers: piersGroup,
    });

    // Veículos atravessando a ponte.
    const rand = mulberry32(Math.floor(hash1(k, m.seed + 777) * 2 ** 31));
    const trucks = 1 + (rand() < 0.5 ? 1 : 0);
    for (let i = 0; i < trucks; i++) {
      const vx = (rand() < 0.5 ? -1 : 1) * (5 + rand() * 4);
      const obj = makeTruck();
      obj.rotation.y = vx > 0 ? -HALF_PI : HALF_PI;
      this.add({
        kind: 'truck',
        x: bridge.x + (rand() - 0.5) * width * 0.8,
        d: d + (i === 0 ? -1.7 : 1.7),
        y: BRIDGE_DECK_Y + 0.45,
        halfX: 2.6,
        halfD: 1.2,
        hp: 1,
        points: CONFIG.points.truck,
        air: false,
        solid: true,
        moving: true,
        vx,
        minX: bridge.x - width / 2 - 6,
        maxX: bridge.x + width / 2 + 6,
        obj,
        bridge,
      });
    }
  }

  // ---------- Atualização ----------

  update(dt: number, playerD: number, time: number): void {
    const activation = CONFIG.enemies.activationRange;
    let removed = false;

    for (const e of this.list) {
      if (e.d < playerD - 80) {
        this.root.remove(e.obj);
        e.alive = false;
        removed = true;
        continue;
      }
      if (!e.alive) continue;
      if (!e.active && e.d - playerD < activation) e.active = true;

      if (e.kind === 'heli') {
        e.obj.getObjectByName('rotor')!.rotation.y += dt * 28;
        e.obj.getObjectByName('tailRotor')!.rotation.x += dt * 45;
        e.obj.position.y = e.y + Math.sin(time * 2 + e.d) * 0.3;
      } else if (e.kind === 'crate') {
        e.obj.position.y = Math.sin(time * 2.5 + e.d) * 0.25;
        e.obj.rotation.y += dt * 0.6;
        e.obj.getObjectByName('beacon')!.visible = Math.sin(time * 8) > -0.3;
      }

      if (e.active && e.moving) {
        e.x += e.vx * dt;
        let lo = e.minX;
        let hi = e.maxX;
        if (e.kind !== 'truck') {
          const [l, r] = this.model.banks(e.d);
          lo = l + e.halfX + 1.5;
          hi = r - e.halfX - 1.5;
        }
        if ((e.x < lo && e.vx < 0) || (e.x > hi && e.vx > 0)) {
          e.vx = -e.vx;
          e.obj.rotation.y = e.vx > 0 ? -HALF_PI : HALF_PI;
        }
        e.obj.position.x = e.x;
      }
    }
    if (removed) this.list = this.list.filter((e) => e.alive || (e.kind === 'bridge' && e.d >= playerD - 80));
  }

  // ---------- Consultas ----------

  /** Primeiro alvo atingido por um projétil que andou de d0 a d1 na posição x. */
  bulletHit(x: number, d0: number, d1: number): Entity | null {
    let best: Entity | null = null;
    let bestScore = Infinity;
    for (const e of this.list) {
      if (!e.alive || e.kind === 'crate') continue;
      if (Math.abs(x - e.x) > e.halfX) continue;
      const front = e.d - e.halfD;
      if (d1 < front || d0 > e.d + e.halfD) continue;
      // Veículos sobre a ponte têm prioridade sobre a própria ponte.
      const score = front + (e.kind === 'bridge' ? 5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  /** Alvos de solo/água cuja caixa está a até `radius` do ponto. */
  inBlast(x: number, d: number, radius: number): Entity[] {
    const out: Entity[] = [];
    for (const e of this.list) {
      if (!e.alive || e.air || e.kind === 'crate') continue;
      const dx = Math.max(0, Math.abs(x - e.x) - e.halfX);
      const dd = Math.max(0, Math.abs(d - e.d) - e.halfD);
      if (dx * dx + dd * dd <= radius * radius) out.push(e);
    }
    return out;
  }

  overlapping(x: number, d: number, halfX: number, halfD: number, filter: (e: Entity) => boolean): Entity | null {
    for (const e of this.list) {
      if (!e.alive || !filter(e)) continue;
      if (Math.abs(x - e.x) < e.halfX + halfX && Math.abs(d - e.d) < e.halfD + halfD) return e;
    }
    return null;
  }

  /** Próxima ponte de pé à frente de d. */
  nextBridge(d: number): Entity | null {
    let best: Entity | null = null;
    for (const e of this.list) {
      if (e.kind === 'bridge' && e.alive && e.d > d && (!best || e.d < best.d)) best = e;
    }
    return best;
  }

  /**
   * Marca a entidade como destruída. Para pontes, derruba o vão, quebra os pilares
   * e devolve os veículos que estavam sobre ela (também destruídos).
   */
  destroy(e: Entity): Entity[] {
    e.alive = false;
    const extra: Entity[] = [];
    if (e.kind === 'bridge') {
      e.span!.visible = false;
      e.piers!.scale.y = 0.35;
      for (const t of this.list) {
        if (t.bridge === e && t.alive) {
          t.alive = false;
          this.root.remove(t.obj);
          extra.push(t);
        }
      }
    } else {
      this.root.remove(e.obj);
    }
    return extra;
  }
}
