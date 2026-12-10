import * as THREE from 'three';
import { CONFIG } from './config';
import { smoothstep } from './noise';

/**
 * Ambientes. Cada setor entre duas pontes tem um ambiente; a troca acontece em volta da ponte,
 * misturando cores do terreno (por vértice) e da atmosfera (pela posição do jato), sem corte.
 * A ordem se repete depois do último.
 */

export interface Palette {
  bed: THREE.Color;
  wetSand: THREE.Color;
  sand: THREE.Color;
  rockWarm: THREE.Color;
  rockCool: THREE.Color;
  rockDark: THREE.Color;
  ochre: THREE.Color;
  /** Cobertura do topo (grama, capim seco, neve). */
  top: THREE.Color;
  topAlt: THREE.Color;
  litter: THREE.Color;
}

export interface Atmosphere {
  sky: THREE.Color;
  sun: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  water: THREE.Color;
  shallow: THREE.Color;
}

export interface Biome {
  name: string;
  /** Texto do HUD ao lado do número da fase. */
  label: string;
  palette: Palette;
  atmosphere: Atmosphere;
  /** Fração das árvores possíveis que aparecem (0–1). */
  treeDensity: number;
  /** Matiz, saturação e luminosidade base das árvores e arbustos (HSL). */
  foliage: [number, number, number];
  shrubDensity: number;
  /** Onde começa a cobertura do topo (m a partir da margem); neve desce mais. */
  topStart: number;
}

const C = (hex: string) => new THREE.Color(hex);

export const BIOMES: Biome[] = [
  {
    name: 'canyon',
    label: 'CANYON SECTOR',
    palette: {
      bed: C('#4f4b3c'),
      wetSand: C('#8a7b58'),
      sand: C('#bba97c'),
      rockWarm: C('#8d8678'),
      rockCool: C('#6f736e'),
      rockDark: C('#4c4f4b'),
      ochre: C('#9a7f55'),
      top: C('#53702f'),
      topAlt: C('#8c8a4a'),
      litter: C('#5e5a34'),
    },
    atmosphere: {
      sky: C('#b9c8cc'),
      sun: C('#ffd9a0'),
      sunIntensity: 2.9,
      hemiSky: C('#d6e6ef'),
      hemiGround: C('#5e5640'),
      hemiIntensity: 1.05,
      water: C('#1b4e4a'),
      shallow: new THREE.Color(0.34, 0.47, 0.37),
    },
    treeDensity: 1,
    foliage: [0.28, 0.42, 0.25],
    shrubDensity: 1,
    topStart: 8.5,
  },
  {
    name: 'mesa',
    label: 'MESA SECTOR',
    palette: {
      bed: C('#5a4434'),
      wetSand: C('#a0704a'),
      sand: C('#d4a878'),
      rockWarm: C('#b0623c'),
      rockCool: C('#8f5a44'),
      rockDark: C('#5e3a2c'),
      ochre: C('#c98c4a'),
      top: C('#a8935a'),
      topAlt: C('#c2a46a'),
      litter: C('#7d6440'),
    },
    atmosphere: {
      sky: C('#dcc7a4'),
      sun: C('#ffcf8a'),
      sunIntensity: 3.3,
      hemiSky: C('#f0dcc0'),
      hemiGround: C('#7a4a32'),
      hemiIntensity: 1.0,
      water: C('#1d5f5c'),
      shallow: new THREE.Color(0.42, 0.55, 0.45),
    },
    treeDensity: 0.12,
    foliage: [0.2, 0.3, 0.24],
    shrubDensity: 0.7,
    topStart: 9.5,
  },
  {
    name: 'alpine',
    label: 'ALPINE SECTOR',
    palette: {
      bed: C('#3e4448'),
      wetSand: C('#6a6c66'),
      sand: C('#8f8e86'),
      rockWarm: C('#7d8084'),
      rockCool: C('#5f6870'),
      rockDark: C('#3a4046'),
      ochre: C('#8a8a86'),
      top: C('#e4ecf0'),
      topAlt: C('#cfd9e0'),
      litter: C('#9aa6ae'),
    },
    atmosphere: {
      sky: C('#c4d2dc'),
      sun: C('#fff0dc'),
      sunIntensity: 2.4,
      hemiSky: C('#dbe8f2'),
      hemiGround: C('#5a6068'),
      hemiIntensity: 1.15,
      water: C('#163f4c'),
      shallow: new THREE.Color(0.3, 0.44, 0.48),
    },
    treeDensity: 0.9,
    foliage: [0.36, 0.38, 0.16],
    shrubDensity: 0.3,
    topStart: 6.5,
  },
  {
    name: 'jungle',
    label: 'JUNGLE SECTOR',
    palette: {
      bed: C('#3a3a2a'),
      wetSand: C('#6e6244'),
      sand: C('#8f8058'),
      rockWarm: C('#6f6a52'),
      rockCool: C('#55604c'),
      rockDark: C('#363d30'),
      ochre: C('#5f7040'),
      top: C('#3f6a26'),
      topAlt: C('#5a7a2a'),
      litter: C('#40502a'),
    },
    atmosphere: {
      sky: C('#aebfae'),
      sun: C('#ffe2b0'),
      sunIntensity: 2.6,
      hemiSky: C('#cfe0cc'),
      hemiGround: C('#465232'),
      hemiIntensity: 1.1,
      water: C('#24463a'),
      shallow: new THREE.Color(0.36, 0.45, 0.3),
    },
    treeDensity: 1,
    foliage: [0.27, 0.5, 0.22],
    shrubDensity: 1.6,
    topStart: 6,
  },
];

/** Ambiente de um setor (0 = antes da primeira ponte). */
export function biomeOfSector(sector: number): Biome {
  return BIOMES[((sector % BIOMES.length) + BIOMES.length) % BIOMES.length];
}

/** A troca começa este tanto antes da ponte e termina este tanto depois. */
const BLEND_BEFORE = 140;
const BLEND_AFTER = 40;

/**
 * Ambiente na distância d: o do setor atual, o do próximo e o peso da mistura (0–1).
 * A transição fica em volta da ponte, que marca a fronteira entre setores.
 */
export function biomeAt(d: number): { a: Biome; b: Biome; t: number } {
  const L = CONFIG.world.sectorLength;
  // A mistura em volta da ponte k·L vai de k·L − BLEND_BEFORE até k·L + BLEND_AFTER.
  const k = Math.round(d / L);
  const local = d - k * L;
  if (k >= 1 && local > -BLEND_BEFORE && local < BLEND_AFTER) {
    return { a: biomeOfSector(k - 1), b: biomeOfSector(k), t: smoothstep(-BLEND_BEFORE, BLEND_AFTER, local) };
  }
  const b = biomeOfSector(Math.floor(d / L));
  return { a: b, b, t: 0 };
}

const PALETTE_KEYS = ['bed', 'wetSand', 'sand', 'rockWarm', 'rockCool', 'rockDark', 'ochre', 'top', 'topAlt', 'litter'] as const;

export function makePalette(): Palette {
  const p = {} as Palette;
  for (const k of PALETTE_KEYS) p[k] = new THREE.Color();
  return p;
}

/** Paleta misturada na distância d (escreve em `out`). Devolve também o início da cobertura do topo. */
export function paletteAt(d: number, out: Palette): number {
  const { a, b, t } = biomeAt(d);
  for (const k of PALETTE_KEYS) out[k].copy(a.palette[k]).lerp(b.palette[k], t);
  return a.topStart + (b.topStart - a.topStart) * t;
}

/** Valores numéricos misturados (densidades, folhagem). */
export function mixAt(d: number, pick: (b: Biome) => number): number {
  const { a, b, t } = biomeAt(d);
  return pick(a) + (pick(b) - pick(a)) * t;
}

export function atmosphereAt(d: number, out: Atmosphere): Atmosphere {
  const { a, b, t } = biomeAt(d);
  const A = a.atmosphere;
  const B = b.atmosphere;
  out.sky.copy(A.sky).lerp(B.sky, t);
  out.sun.copy(A.sun).lerp(B.sun, t);
  out.hemiSky.copy(A.hemiSky).lerp(B.hemiSky, t);
  out.hemiGround.copy(A.hemiGround).lerp(B.hemiGround, t);
  out.water.copy(A.water).lerp(B.water, t);
  out.shallow.copy(A.shallow).lerp(B.shallow, t);
  out.sunIntensity = A.sunIntensity + (B.sunIntensity - A.sunIntensity) * t;
  out.hemiIntensity = A.hemiIntensity + (B.hemiIntensity - A.hemiIntensity) * t;
  return out;
}

export function makeAtmosphere(): Atmosphere {
  return {
    sky: new THREE.Color(),
    sun: new THREE.Color(),
    sunIntensity: 0,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 0,
    water: new THREE.Color(),
    shallow: new THREE.Color(),
  };
}
