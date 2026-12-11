import { CONFIG } from './config';
import { clamp, lerp, noise1, noise2, smoothstep } from './noise';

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

  width(d: number): number {
    const w = CONFIG.world;
    const base = lerp(w.widthStart, w.widthEnd, this.difficulty(d));
    const variation = 0.7 + 0.6 * noise1(d / 260, this.s[2]);
    let narrow = Math.max(base * variation, w.widthMin);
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
