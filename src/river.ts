import { CONFIG } from './config';
import { clamp, hash1, lerp, noise1, noise2, smoothstep } from './noise';

/**
 * Definição matemática do rio: linha central e largura em função da distância d.
 * A mesma definição gera a malha do terreno e a colisão, então o que se vê é o que colide.
 */
export class RiverModel {
  private readonly s: number[];

  constructor(readonly seed: number) {
    this.s = Array.from({ length: 8 }, (_, i) => (seed * 31 + i * 1013) | 0);
  }

  /** 0 no início; sobe um pouco a cada setor até 1 (ver CONFIG.world.difficultyRamp/Full). */
  difficulty(d: number): number {
    const w = CONFIG.world;
    const t = Math.max(d, 0) / w.sectorLength;
    return clamp(Math.max(1 - Math.exp(-t / w.difficultyRamp), t / w.difficultyFull), 0, 1);
  }

  /** Quanto o trecho inicial (reto e largo) ainda pesa: 1 no começo, 0 depois de ~400 m. */
  private intro(d: number): number {
    return 1 - smoothstep(80, 420, d);
  }

  center(d: number): number {
    const w = CONFIG.world;
    const big = (noise1(d / w.riverBigWave, this.s[0]) - 0.5) * 2 * w.riverBigAmp;
    const small = (noise1(d / w.riverSmallWave, this.s[1]) - 0.5) * 2 * w.riverSmallAmp;
    return (big + small) * (1 - this.intro(d));
  }

  /** A célula c tem garganta? Nunca duas seguidas: depois de uma, o rio sempre volta a alargar. */
  private hasGorge(c: number): boolean {
    if (c < 1) return false; // nada na primeira célula (largada)
    const w = CONFIG.world;
    const sorteia = (i: number) => hash1(i, this.s[6]) < lerp(w.narrowChance[0], w.narrowChance[1], this.difficulty((i + 0.5) * w.narrowCell));
    if (!sorteia(c)) return false;
    // Recua enquanto as anteriores também foram sorteadas: numa sequência, só as alternadas ficam.
    let run = 0;
    for (let i = c - 1; i >= 1 && sorteia(i); i--) run++;
    return run % 2 === 0;
  }

  /**
   * Garganta ativa em d: quanto ela pesa (0–1, com rampas suaves) e a largura no meio dela.
   * Olha a célula de d e as vizinhas (uma garganta pode começar perto da borda da célula).
   */
  private gorge(d: number): { k: number; width: number } {
    const w = CONFIG.world;
    const cell = Math.floor(d / w.narrowCell);
    let best = { k: 0, width: 0 };
    for (let c = cell - 1; c <= cell + 1; c++) {
      if (!this.hasGorge(c)) continue;
      const c0 = c * w.narrowCell;
      const diff = this.difficulty(c0 + w.narrowCell / 2);
      const len = lerp(w.narrowLength[0], w.narrowLength[1], hash1(c * 3 + 1, this.s[6]));
      const start = c0 + hash1(c * 3 + 2, this.s[6]) * Math.max(0, w.narrowCell - len);
      const r = w.narrowRamp;
      const k = smoothstep(start - r, start, d) * (1 - smoothstep(start + len, start + len + r, d));
      if (k > best.k) {
        const width = lerp(w.narrowWidth[0], w.narrowWidth[1], diff) * (0.9 + 0.2 * hash1(c * 3 + 3, this.s[6]));
        best = { k, width };
      }
    }
    return best;
  }

  width(d: number): number {
    const w = CONFIG.world;
    const base = lerp(w.widthStart, w.widthEnd, this.difficulty(d));
    const variation = 0.8 + 0.4 * noise1(d / 260, this.s[2]);
    let narrow = base * variation;
    // Garganta: aperta só se for mais estreita que o trecho normal.
    const g = this.gorge(d);
    if (g.k > 0) narrow = lerp(narrow, Math.min(narrow, g.width), g.k);
    narrow = Math.max(narrow, w.widthMin);
    // Perto das pontes o rio fica numa faixa de largura controlada.
    const b = this.nearestBridge(d);
    if (b > 0) {
      const influence = 1 - smoothstep(25, 110, Math.abs(d - b));
      narrow = lerp(narrow, clamp(narrow, CONFIG.bridge.minWidth, CONFIG.bridge.maxWidth), influence);
    }
    return lerp(narrow, 90, this.intro(d));
  }

  /** Distância da ponte mais próxima (uma por fim de setor; 0 = nenhuma). */
  nearestBridge(d: number): number {
    return Math.round(d / CONFIG.world.sectorLength) * CONFIG.world.sectorLength;
  }

  isReinforcedBridge(index: number): boolean {
    return index % CONFIG.bridge.reinforcedEvery === 0;
  }

  /** Limites da água em x (esquerda, direita). */
  banks(d: number): [number, number] {
    const c = this.center(d);
    const h = this.width(d) / 2;
    return [c - h, c + h];
  }

  /** Altura dos paredões no lado indicado (-1 esquerda, +1 direita). */
  cliffHeight(d: number, side: number): number {
    return 16 + 16 * noise1(d / 170 + (side > 0 ? 97 : 0), this.s[3]);
  }

  /**
   * Altura do terreno a uma distância s fora da margem (s < 0 está dentro da água).
   * x é a posição absoluta, usada para o ruído.
   */
  heightAt(s: number, x: number, d: number, side: number): number {
    if (s <= 0) {
      return lerp(-0.6, -4, smoothstep(0, 3, -s));
    }
    const cliff = this.cliffHeight(d, side) * smoothstep(0.8, 7, s);
    const rough = (noise2(x / 7, d / 7, this.s[4]) - 0.5) * 3.5 * smoothstep(0.5, 5, s);
    const hills = noise2(x / 55, d / 55, this.s[5]) * 16 * smoothstep(12, 50, s);
    return 0.35 + cliff + rough + hills;
  }

  /** Altura do terreno numa posição absoluta (x, d). */
  heightAtWorld(x: number, d: number): number {
    const c = this.center(d);
    const u = x - c;
    const s = Math.abs(u) - this.width(d) / 2;
    return this.heightAt(s, x, d, Math.sign(u) || 1);
  }

  sectorOf(d: number): number {
    return Math.floor(Math.max(d, 0) / CONFIG.world.sectorLength);
  }
}
