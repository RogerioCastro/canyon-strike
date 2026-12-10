import * as THREE from 'three';

/**
 * Texturas geradas em canvas na inicialização (nenhum arquivo para baixar).
 * Cada função devolve um par cor + relevo (bump) com o mesmo desenho.
 */

export interface TextureSet {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

type Rand = () => number;

function seeded(seed: number): Rand {
  let s = seed >>> 0 || 1;
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) ^ Math.imul(s ^ (s >>> 13), 3266489917)) >>> 0) / 4294967296;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function finish(canvas: HTMLCanvasElement, color: boolean, repeat = 1): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

/** Granulado fino (variação de tinta, poeira). */
function grain(ctx: CanvasRenderingContext2D, size: number, rand: Rand, amount: number, dark = true): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * amount * 255;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += dark ? n * 0.9 : n;
  }
  ctx.putImageData(img, 0, 0);
}

/** Manchas suaves (sujeira, desgaste, ferrugem). */
function blotches(ctx: CanvasRenderingContext2D, size: number, rand: Rand, count: number, color: string, maxAlpha: number, maxR: number): void {
  for (let i = 0; i < count; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = (0.2 + rand() * 0.8) * maxR;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color.replace('A', String(maxAlpha * (0.4 + rand() * 0.6))));
    g.addColorStop(1, color.replace('A', '0'));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

/** Escorrimentos verticais (chuva, óleo). */
function streaks(ctx: CanvasRenderingContext2D, size: number, rand: Rand, count: number, color: string): void {
  for (let i = 0; i < count; i++) {
    const x = rand() * size;
    const y = rand() * size * 0.7;
    const h = size * (0.1 + rand() * 0.3);
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, color.replace('A', '0.35'));
    g.addColorStop(1, color.replace('A', '0'));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, 1 + rand() * 3, h);
  }
}

/**
 * Pintura de aeronave/veículo com painéis, rebites, desgaste e sujeira.
 * @param base cor da tinta
 * @param panel tamanho médio dos painéis em pixels (0 = sem linhas de painel)
 */
export function paintTexture(opts: { base: string; panel: number; wear: number; grime: number; seed: number; size?: number }): TextureSet {
  const size = opts.size ?? 512;
  const rand = seeded(opts.seed);
  const [c, ctx] = makeCanvas(size);
  const [bc, bctx] = makeCanvas(size);

  ctx.fillStyle = opts.base;
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Painéis levemente diferentes entre si (tinta retocada).
  if (opts.panel > 0) {
    const cells: [number, number, number, number][] = [];
    for (let y = 0; y < size; ) {
      const h = opts.panel * (0.6 + rand() * 0.9);
      for (let x = 0; x < size; ) {
        const w = opts.panel * (0.7 + rand() * 1.4);
        cells.push([x, y, w, h]);
        x += w;
      }
      y += h;
    }
    for (const [x, y, w, h] of cells) {
      const v = (rand() - 0.5) * 0.07;
      ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
      ctx.fillRect(x, y, w, h);
      // Linha de painel: sulco escuro na cor e no relevo.
      ctx.strokeStyle = 'rgba(0,0,0,0.38)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      bctx.strokeStyle = '#3a3a3a';
      bctx.lineWidth = 1.5;
      bctx.strokeRect(x + 0.5, y + 0.5, w, h);
      // Rebites ao longo de algumas bordas.
      if (rand() < 0.5) {
        for (let k = 4; k < w - 2; k += 7) {
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.fillRect(x + k, y + 3, 1.5, 1.5);
          bctx.fillStyle = '#b0b0b0';
          bctx.fillRect(x + k, y + 3, 1.5, 1.5);
        }
      }
    }
  }

  blotches(ctx, size, rand, Math.round(40 * opts.grime), 'rgba(30,26,20,A)', 0.25 * opts.grime, size * 0.12);
  streaks(ctx, size, rand, Math.round(60 * opts.grime), 'rgba(25,22,18,A)');
  // Desgaste: lascas claras de tinta nas bordas.
  for (let i = 0; i < 260 * opts.wear; i++) {
    ctx.fillStyle = `rgba(200,195,185,${0.15 + rand() * 0.3})`;
    const s = 1 + rand() * 3;
    ctx.fillRect(rand() * size, rand() * size, s, s * (0.5 + rand()));
  }
  grain(ctx, size, rand, 0.025);
  grain(bctx, size, rand, 0.03, false);
  return { map: finish(c, true), bump: finish(bc, false) };
}

/** Concreto com manchas, poros e escorrimentos. */
export function concreteTexture(seed = 3): TextureSet {
  const size = 512;
  const rand = seeded(seed);
  const [c, ctx] = makeCanvas(size);
  const [bc, bctx] = makeCanvas(size);
  ctx.fillStyle = '#9a968c';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);
  blotches(ctx, size, rand, 60, 'rgba(60,56,50,A)', 0.25, 80);
  blotches(ctx, size, rand, 30, 'rgba(200,196,186,A)', 0.2, 60);
  streaks(ctx, size, rand, 90, 'rgba(40,36,30,A)');
  // Juntas de forma (concreto moldado).
  for (let y = 0; y < size; y += 128) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0, y, size, 2);
    bctx.fillStyle = '#404040';
    bctx.fillRect(0, y, size, 2);
  }
  for (let i = 0; i < 1500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    bctx.fillStyle = '#5a5a5a';
    bctx.fillRect(x, y, 1.5, 1.5);
  }
  grain(ctx, size, rand, 0.12);
  grain(bctx, size, rand, 0.2, false);
  return { map: finish(c, true), bump: finish(bc, false) };
}

/** Asfalto do tabuleiro da ponte, com faixa central. */
export function asphaltTexture(seed = 5): TextureSet {
  const size = 256;
  const rand = seeded(seed);
  const [c, ctx] = makeCanvas(size);
  const [bc, bctx] = makeCanvas(size);
  ctx.fillStyle = '#3c3d3e';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);
  blotches(ctx, size, rand, 25, 'rgba(20,20,20,A)', 0.4, 40);
  // Faixa tracejada (o tabuleiro corre em x: a textura repete em x).
  ctx.fillStyle = 'rgba(220,200,120,0.75)';
  for (let x = 0; x < size; x += 64) ctx.fillRect(x, size / 2 - 3, 36, 6);
  grain(ctx, size, rand, 0.18);
  grain(bctx, size, rand, 0.35, false);
  return { map: finish(c, true), bump: finish(bc, false) };
}

/** Rótulo pintado (ex.: tanques de combustível): faixa amarela com texto em preto. */
export function labelTexture(text: string, band = '#f2b51e', base = '#e6e3da'): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = seeded(11);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = band;
  ctx.fillRect(0, h * 0.34, w, h * 0.32);
  ctx.fillStyle = '#1d1d1b';
  ctx.font = `bold ${Math.round(h * 0.22)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const x of [w * 0.25, w * 0.75]) ctx.fillText(text, x, h / 2 + 2);
  streaks(ctx, w, rand, 70, 'rgba(60,50,35,A)');
  blotches(ctx, w, rand, 20, 'rgba(110,80,40,A)', 0.2, 40);
  grain(ctx, w, rand, 0.05);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Emblema fictício da força do jogador: chevron âmbar num disco escuro. */
export function emblemTexture(): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#26323a';
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s * 0.46, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c9d2d6';
  ctx.lineWidth = s * 0.04;
  ctx.stroke();
  ctx.fillStyle = '#f0a92a';
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.2);
  ctx.lineTo(s * 0.78, s * 0.62);
  ctx.lineTo(s * 0.62, s * 0.62);
  ctx.lineTo(s * 0.5, s * 0.44);
  ctx.lineTo(s * 0.38, s * 0.62);
  ctx.lineTo(s * 0.22, s * 0.62);
  ctx.closePath();
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
