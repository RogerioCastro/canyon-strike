import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CONFIG } from './config';
import { hash1, mulberry32, noise2, smoothstep } from './noise';
import type { RiverModel } from './river';
import { makeFoamMaterial, SHORE_WIDTH, waterTime } from './water';
import { biomeAt, makePalette, mixAt, paletteAt } from './biomes';

/** Distâncias fora da margem (em metros) onde ficam as colunas da malha. Mais densas na face do paredão. */
const OUTER_S = [0, 0.6, 1.3, 2.1, 3.0, 4.0, 5.1, 6.3, 7.6, 9, 10.8, 13, 16, 20, 26, 35, 48, 65, 88, 120, 160, 210];
/** Posições dentro da água, como fração da meia-largura. */
const INNER_T = [-0.9, -0.55, -0.2, 0.2, 0.55, 0.9];
/** Colunas da faixa de margem (água rasa + espuma): 0 na margem, 1 a SHORE_WIDTH metros para dentro. */
const FOAM_T = [0, 0.06, 0.14, 0.25, 0.4, 0.6, 0.8, 1];


interface Chunk {
  index: number;
  group: THREE.Group;
  disposables: { dispose(): void }[];
}

// ---------- Recursos compartilhados entre blocos (não são descartados ao reciclar) ----------

const terrainMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true,
  flatShading: true,
  roughness: 0.95,
  metalness: 0,
});
/**
 * Detalhe procedural no terreno (sem texturas): granulado, estratos e rachaduras nas faces íngremes,
 * manchas na grama, e relevo fino na iluminação. Usa a posição no mundo (sem esticar a textura).
 */
terrainMaterial.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTWPos;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvTWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vTWPos;
      float tHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float tNoise(vec3 x) {
        vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(tHash(i), tHash(i + vec3(1,0,0)), f.x), mix(tHash(i + vec3(0,1,0)), tHash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(tHash(i + vec3(0,0,1)), tHash(i + vec3(1,0,1)), f.x), mix(tHash(i + vec3(0,1,1)), tHash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      float tFbm(vec3 p) { return tNoise(p) * 0.55 + tNoise(p * 2.13) * 0.3 + tNoise(p * 4.7) * 0.15; }`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      {
        vec3 wp = vTWPos;
        vec3 nW = normalize(transpose(mat3(viewMatrix)) * normal);
        float steep = smoothstep(0.35, 0.8, 1.0 - nW.y);
        float n1 = tFbm(wp * 0.35);
        float n2 = tNoise(wp * 2.4);
        // Rocha: estratos horizontais finos e rachaduras verticais.
        float strata = smoothstep(0.55, 0.95, sin(wp.y * 2.6 + n1 * 3.0) * 0.5 + 0.5);
        float ridge = 1.0 - abs(tNoise(wp * vec3(0.45, 0.12, 0.45)) * 2.0 - 1.0);
        float crack = smoothstep(0.9, 0.99, ridge) * steep;
        float rockShade = 0.86 + 0.24 * n1 + 0.1 * n2 - 0.14 * strata * steep - 0.35 * crack;
        // Grama: manchas mais secas e mais escuras.
        float patches = tFbm(wp * vec3(0.08, 0.0, 0.08) + vec3(0.0, 3.1, 0.0));
        float grassShade = 0.8 + 0.4 * patches + 0.12 * n2;
        diffuseColor.rgb *= mix(grassShade, rockShade, max(steep, 0.35));
        // Relevo fino: inclina a normal pelo gradiente do ruído.
        float e = 0.25;
        float b0 = tFbm(wp * 0.9);
        vec3 grad = vec3(tFbm((wp + vec3(e, 0, 0)) * 0.9) - b0, tFbm((wp + vec3(0, e, 0)) * 0.9) - b0, tFbm((wp + vec3(0, 0, e)) * 0.9) - b0) / e;
        grad -= dot(grad, nW) * nW;
        nW = normalize(nW - grad * (0.35 + 0.5 * steep));
        normal = normalize(mat3(viewMatrix) * nW);
      }`,
    );
};
const foamMaterial = makeFoamMaterial();
foamMaterial.side = THREE.DoubleSide;

const vegetationMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
/**
 * Vento: a copa balança proporcionalmente ao quadrado da altura (o tronco fica parado),
 * com fase diferente por árvore (tirada da posição da instância) e rajadas lentas.
 */
vegetationMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTime = waterTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float uTime;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
      {
        vec3 ip = instanceMatrix[3].xyz;
        float phase = dot(ip.xz, vec2(0.13, 0.07));
        float gust = 0.6 + 0.4 * sin(uTime * 0.35 + ip.z * 0.01);
        float bend = pow(max(position.y - 1.5, 0.0) / 7.0, 2.0) * gust;
        transformed.x += bend * (0.22 * sin(uTime * 1.7 + phase) + 0.08 * sin(uTime * 4.3 + phase * 2.0));
        transformed.z += bend * 0.12 * sin(uTime * 1.3 + phase * 1.7);
      }
      #endif`,
    );
};
const rockMaterial = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.85 });

function colored(geometry: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Desloca vértices por ruído da posição (vértices iguais recebem o mesmo deslocamento: sem frestas). */
function roughen(geometry: THREE.BufferGeometry, amount: number, seed: number, radialOnly = false): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const key = Math.round(v.x * 97) * 73856093 + Math.round(v.y * 97) * 19349663 + Math.round(v.z * 97) * 83492791;
    const n = hash1(key, seed) * 2 - 1;
    if (radialOnly) {
      const r = Math.hypot(v.x, v.z);
      if (r > 1e-3) {
        const k = 1 + n * amount;
        v.x *= k;
        v.z *= k;
      }
      v.y += (hash1(key, seed + 1) - 0.5) * amount * 0.6;
    } else {
      v.multiplyScalar(1 + n * amount);
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Camada de copa: cone irregular com a borda inferior caída (galhos). */
function pineLayer(radius: number, height: number, y: number, seed: number, hex: string): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(radius, height, 9, 2, true);
  roughen(g, 0.22, seed, true);
  return colored(g.translate(0, y, 0), hex);
}

/** Pinheiro: tronco + cinco camadas de copa irregulares, numa só geometria. Altura ≈ 9 m. */
const pineGeometry = mergeGeometries([
  colored(new THREE.CylinderGeometry(0.16, 0.34, 3.2, 6).translate(0, 1.6, 0), '#4e3b2a'),
  pineLayer(2.2, 2.6, 2.6, 1, '#d9d9d9'),
  pineLayer(1.9, 2.5, 3.9, 2, '#ececec'),
  pineLayer(1.55, 2.3, 5.1, 3, '#f6f6f6'),
  pineLayer(1.15, 2.1, 6.3, 4, '#ffffff'),
  pineLayer(0.7, 2.0, 7.6, 5, '#ffffff'),
])!;

/** Arbusto: bola irregular achatada. */
const shrubGeometry = colored(roughen(new THREE.IcosahedronGeometry(1, 1), 0.28, 9).scale(1, 0.7, 1).translate(0, 0.35, 0), '#ffffff');

/** Rocha: icosaedro subdividido e deformado — facetas irregulares em vez de um sólido perfeito. */
const rockGeometry = (() => {
  const g = new THREE.IcosahedronGeometry(1, 1);
  roughen(g, 0.3, 17);
  g.deleteAttribute('uv');
  return g;
})();

export class World {
  readonly root = new THREE.Group();
  private chunks = new Map<number, Chunk>();
  /** Chamado quando um bloco novo é criado (é onde as entidades do bloco nascem). */
  onChunkCreated: (index: number, dStart: number, dEnd: number) => void = () => {};

  constructor(private model: RiverModel) {}

  setModel(model: RiverModel): void {
    this.clear();
    this.model = model;
  }

  /** Descarta todos os blocos; o próximo update() recria (e repovoa) os necessários. */
  clear(): void {
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
  }

  /** Garante blocos ao redor da distância d e descarta os que ficaram para trás. */
  update(d: number): void {
    const { chunkLength, chunksAhead, chunksBehind } = CONFIG.world;
    const current = Math.floor(d / chunkLength);
    const first = Math.max(0, current - chunksBehind);
    const last = current + chunksAhead;

    for (const [index, chunk] of this.chunks) {
      if (index < first || index > last) {
        this.disposeChunk(chunk);
        this.chunks.delete(index);
      }
    }
    for (let i = first; i <= last; i++) {
      if (!this.chunks.has(i)) {
        this.chunks.set(i, this.buildChunk(i));
        this.onChunkCreated(i, i * chunkLength, (i + 1) * chunkLength);
      }
    }
  }

  get chunkCount(): number {
    return this.chunks.size;
  }

  private disposeChunk(chunk: Chunk): void {
    this.root.remove(chunk.group);
    for (const d of chunk.disposables) d.dispose();
  }

  private buildChunk(index: number): Chunk {
    const { chunkLength } = CONFIG.world;
    const d0 = index * chunkLength;
    const d1 = d0 + chunkLength;
    const group = new THREE.Group();
    group.name = `chunk-${index}`;

    const terrainGeometry = this.buildTerrain(d0, d1);
    const terrain = new THREE.Mesh(terrainGeometry, terrainMaterial);
    terrain.receiveShadow = true;
    terrain.castShadow = true;
    group.add(terrain);

    const foamGeometry = this.buildFoam(d0, d1);
    const foam = new THREE.Mesh(foamGeometry, foamMaterial);
    foam.renderOrder = 1;
    foam.userData.noAO = true;
    group.add(foam);

    const rand = mulberry32((this.model.seed * 7919) ^ (index * 104729));
    const trees = this.buildTrees(rand, d0);
    const rocks = this.buildRocks(rand, d0);
    const shrubs = this.buildShrubs(rand, d0);
    group.add(trees, rocks, shrubs);

    this.root.add(group);
    return { index, group, disposables: [terrainGeometry, foamGeometry, trees, rocks, shrubs] };
  }

  // ---------- Terreno ----------

  private buildTerrain(dStart: number, dEnd: number): THREE.BufferGeometry {
    const m = this.model;
    const rowSpacing = CONFIG.world.rowSpacing;
    const rows = Math.round((dEnd - dStart) / rowSpacing) + 1;

    // Colunas: margem esquerda (longe → perto), água, margem direita (perto → longe).
    const columns: { side: number; s?: number; t?: number }[] = [];
    for (let k = OUTER_S.length - 1; k >= 0; k--) columns.push({ side: -1, s: OUTER_S[k] });
    for (const t of INNER_T) columns.push({ side: Math.sign(t), t });
    for (let k = 0; k < OUTER_S.length; k++) columns.push({ side: 1, s: OUTER_S[k] });
    const cols = columns.length;

    const positions = new Float32Array(rows * cols * 3);
    const colors = new Float32Array(rows * cols * 3);
    const color = new THREE.Color();

    for (let r = 0; r < rows; r++) {
      const d = dStart + r * rowSpacing;
      const c = m.center(d);
      const half = m.width(d) / 2;

      for (let k = 0; k < cols; k++) {
        const col = columns[k];
        let u: number;
        let s: number;
        if (col.t !== undefined) {
          u = col.t * half;
          s = Math.abs(u) - half;
        } else {
          s = col.s!;
          u = col.side * (half + s);
        }
        let x = c + u;
        const h = m.heightAt(s, x, d, col.side);
        // Face do paredão com saliências e reentrâncias (só acima da praia: não altera a colisão).
        const face = smoothstep(1.3, 3, s) * (1 - smoothstep(9, 14, s));
        x += col.side * (noise2(x / 5, d / 4, m.seed + 21) - 0.45) * 2.6 * face;

        const i = (r * cols + k) * 3;
        positions[i] = x;
        positions[i + 1] = h;
        positions[i + 2] = -d;

        this.terrainColor(color, s, x, h, d);
        colors[i] = color.r;
        colors[i + 1] = color.g;
        colors[i + 2] = color.b;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(gridIndices(rows, cols));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }

  /** Paleta do ambiente na linha em construção (recalculada por linha de vértices). */
  private palette = makePalette();
  private rockPalette = makePalette();
  private topStart = 8.5;
  private paletteD = NaN;
  private topColor = new THREE.Color();

  private terrainColor(out: THREE.Color, s: number, x: number, h: number, d: number): void {
    if (d !== this.paletteD) {
      this.topStart = paletteAt(d, this.palette);
      this.paletteD = d;
    }
    const P = this.palette;
    const seed = this.model.seed;
    const n = noise2(x / 13, d / 13, seed + 5);
    if (s <= 0) {
      out.copy(P.bed);
      return;
    }
    if (s < 0.65) {
      out.copy(P.wetSand).multiplyScalar(0.92 + 0.16 * n);
      return;
    }
    if (s < 1.4) {
      out.copy(P.sand).multiplyScalar(0.9 + 0.2 * n);
      return;
    }
    // Rocha em estratos horizontais, com veios ocre e manchas escuras.
    const band = Math.sin(h * 1.15 + noise2(x / 20, d / 20, seed + 7) * 4) * 0.5 + 0.5;
    out.copy(P.rockCool).lerp(P.rockWarm, band);
    out.lerp(P.ochre, smoothstep(0.7, 0.95, noise2(x / 9, h / 3, seed + 11)) * 0.6);
    out.lerp(P.rockDark, smoothstep(0.55, 0.9, noise2(x / 4, d / 4 + h, seed + 13)) * 0.7);

    // Topo do cânion: grama, capim seco ou neve, conforme o ambiente.
    const cover = smoothstep(this.topStart, this.topStart + 4, s) * (0.8 + 0.2 * n);
    if (cover > 0) {
      const g = this.topColor.copy(P.top).lerp(P.topAlt, noise2(x / 40, d / 40, seed + 9));
      g.lerp(P.litter, smoothstep(0.6, 0.9, noise2(x / 8, d / 8, seed + 17)) * 0.6);
      out.lerp(g, cover);
    }
  }

  /** Faixas de espuma nas duas margens. */
  private buildFoam(dStart: number, dEnd: number): THREE.BufferGeometry {
    const m = this.model;
    const rowSpacing = CONFIG.world.rowSpacing;
    const rows = Math.round((dEnd - dStart) / rowSpacing) + 1;
    const cols = FOAM_T.length;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (const side of [-1, 1]) {
      const base = positions.length / 3;
      for (let r = 0; r < rows; r++) {
        const d = dStart + r * rowSpacing;
        const c = m.center(d);
        const half = m.width(d) / 2;
        for (const t of FOAM_T) {
          // Começa 0,5 m sob a praia para não deixar fresta; nunca passa do meio do rio.
          const inward = Math.min(t * (SHORE_WIDTH + 0.5), half + 0.5);
          positions.push(c + side * (half + 0.5 - inward), 0.06, -d);
          uvs.push(d, Math.max(0, inward - 0.5) / SHORE_WIDTH);
        }
      }
      for (const i of gridIndices(rows, cols)) indices.push(base + i);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    return geometry;
  }

  // ---------- Vegetação e rochas ----------

  private buildTrees(rand: () => number, d0: number): THREE.InstancedMesh {
    const m = this.model;
    const count = 260;
    const mesh = new THREE.InstancedMesh(pineGeometry, vegetationMaterial, count);
    mesh.castShadow = true;

    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < count; i++) {
      const d = d0 + rand() * CONFIG.world.chunkLength;
      const side = rand() < 0.5 ? -1 : 1;
      // Concentra árvores na borda do cânion, como na referência.
      const s = 10.5 + Math.pow(rand(), 1.8) * 170;
      const x = m.center(d) + side * (m.width(d) / 2 + s);
      const y = m.heightAt(s, x, d, side);
      const k = 0.75 + rand() * 0.75;

      // Mesmas sorteadas em qualquer ambiente (o percurso não muda); a densidade só esconde árvores.
      const keep = rand() < mixAt(d, (b) => b.treeDensity);
      pos.set(x, y - 0.4, -d);
      quat.setFromAxisAngle(up, rand() * Math.PI * 2);
      const sy = 0.85 + rand() * 0.55;
      const kk = keep ? k : 0;
      scale.set(kk, kk * sy, kk);
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);

      const [fh, fs, fl] = this.foliageAt(d);
      color.setHSL(fh + rand() * 0.06 - 0.03, fs + rand() * 0.2 - 0.1, fl + rand() * 0.1 - 0.05);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  /** Folhagem (HSL) misturada entre ambientes. */
  private foliageAt(d: number): [number, number, number] {
    const { a, b, t } = biomeAt(d);
    return [0, 1, 2].map((i) => a.foliage[i] + (b.foliage[i] - a.foliage[i]) * t) as [number, number, number];
  }

  /** Arbustos: na beira do cânion e na praia junto à água. */
  private buildShrubs(rand: () => number, d0: number): THREE.InstancedMesh {
    const m = this.model;
    const count = 140;
    const mesh = new THREE.InstancedMesh(shrubGeometry, vegetationMaterial, count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < count; i++) {
      const d = d0 + rand() * CONFIG.world.chunkLength;
      const side = rand() < 0.5 ? -1 : 1;
      const onBeach = rand() < 0.3;
      const s = onBeach ? 0.6 + rand() * 1.6 : 9.5 + Math.pow(rand(), 1.5) * 60;
      const x = m.center(d) + side * (m.width(d) / 2 + s);
      const y = m.heightAt(s, x, d, side);
      const density = mixAt(d, (b) => b.shrubDensity);
      // Densidade acima de 1 aumenta o tamanho (mata fechada); abaixo, esconde arbustos.
      const k = (rand() < density ? 1 : 0) * Math.max(1, density * 0.8) * (onBeach ? 0.5 + rand() * 0.6 : 0.7 + rand() * 1.1);
      pos.set(x, y - 0.15, -d);
      quat.setFromAxisAngle(up, rand() * Math.PI * 2);
      scale.set(k * (0.8 + rand() * 0.5), k, k * (0.8 + rand() * 0.5));
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);
      const [fh, fs, fl] = this.foliageAt(d);
      color.setHSL(fh - 0.05 + rand() * 0.1, fs - 0.1 + rand() * 0.2, fl - 0.06 + rand() * 0.1);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private buildRocks(rand: () => number, d0: number): THREE.InstancedMesh {
    const m = this.model;
    const count = 46;
    const mesh = new THREE.InstancedMesh(rockGeometry, rockMaterial, count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const d = d0 + rand() * CONFIG.world.chunkLength;
      const side = rand() < 0.5 ? -1 : 1;
      // 60% na base do paredão (pedras caídas junto à água), o resto no alto.
      const atBase = rand() < 0.6;
      const s = atBase ? 0.5 + rand() * 2.2 : 12 + rand() * 60;
      const x = m.center(d) + side * (m.width(d) / 2 + s);
      const y = m.heightAt(s, x, d, side);
      const k = atBase ? 0.8 + rand() * 1.8 : 0.8 + rand() * 2.4;

      pos.set(x, y + k * 0.2, -d);
      euler.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      quat.setFromEuler(euler);
      scale.set(k * (0.8 + rand() * 0.6), k * (0.5 + rand() * 0.4), k * (0.8 + rand() * 0.6));
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);

      // Tom da rocha do ambiente, com variação de claro/escuro entre pedras.
      paletteAt(d, this.rockPalette);
      const v = 0.85 + rand() * 0.5;
      color.copy(this.rockPalette.rockCool).lerp(this.rockPalette.rockWarm, rand()).multiplyScalar(v);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }
}

/** Índices de uma grade rows × cols, com faces voltadas para cima (d → −Z). */
function gridIndices(rows: number, cols: number): number[] {
  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let k = 0; k < cols - 1; k++) {
      const a = r * cols + k;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  return indices;
}
