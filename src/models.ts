import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { fin, loft, revolve, rod, surface, tiledBox } from './geom';
import { asphaltTexture, concreteTexture, labelTexture, paintTexture, type TextureSet } from './textures';
import { makeWakeMaterial } from './water';

/**
 * Modelos feitos em código, com texturas procedurais (pintura, painéis, desgaste, concreto).
 * Identidade da facção inimiga: verde-oliva com faixas vermelhas.
 * Todos apontam para −Z (rio acima) por padrão.
 *
 * Cada modelo é montado uma vez, com as peças fundidas por material, e depois clonado:
 * as cópias compartilham geometria e material (pouca memória e poucas chamadas de desenho).
 */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function painted(set: TextureSet, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map: set.map, bumpMap: set.bump, bumpScale: 0.8, roughness: 0.7, metalness: 0.15, ...extra });
}

const olivePaint = paintTexture({ base: '#5c6440', panel: 60, wear: 0.8, grime: 0.9, seed: 31 });
const oliveDarkPaint = paintTexture({ base: '#424a32', panel: 70, wear: 0.6, grime: 0.8, seed: 32 });
const steelPaint = paintTexture({ base: '#6d7174', panel: 0, wear: 0.5, grime: 1.2, seed: 33 });
const steelDarkPaint = paintTexture({ base: '#3b3f42', panel: 0, wear: 0.6, grime: 1.0, seed: 34 });
const deckPaint = paintTexture({ base: '#55585a', panel: 90, wear: 0.4, grime: 1.0, seed: 35 });
const woodPaint = paintTexture({ base: '#7d5c33', panel: 28, wear: 0.2, grime: 0.6, seed: 36 });
const concrete = concreteTexture(3);
const asphalt = asphaltTexture(5);

export const MATS = {
  olive: painted(olivePaint),
  oliveDark: painted(oliveDarkPaint),
  red: new THREE.MeshStandardMaterial({ color: '#a8322a', roughness: 0.6 }),
  steel: painted(steelPaint, { metalness: 0.45, roughness: 0.55 }),
  steelDark: painted(steelDarkPaint, { metalness: 0.5, roughness: 0.5 }),
  concrete: painted(concrete, { roughness: 0.9, metalness: 0, bumpScale: 1.2 }),
  asphalt: painted(asphalt, { roughness: 0.9, metalness: 0, bumpScale: 0.6 }),
  deck: painted(deckPaint, { roughness: 0.8 }),
  glass: new THREE.MeshPhysicalMaterial({ color: '#1b2730', roughness: 0.08, metalness: 0.2, clearcoat: 1, envMapIntensity: 1.4 }),
  rubber: new THREE.MeshStandardMaterial({ color: '#1e1f20', roughness: 0.95 }),
  canvas: new THREE.MeshStandardMaterial({ color: '#7a7650', roughness: 0.95 }),
  white: new THREE.MeshStandardMaterial({ color: '#e8e6df', roughness: 0.5 }),
  yellow: new THREE.MeshStandardMaterial({ color: '#f2b51e', roughness: 0.5 }),
  hazard: new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.7 }),
  fuelTank: new THREE.MeshStandardMaterial({ map: labelTexture('FUEL'), roughness: 0.45, metalness: 0.2 }),
  platform: painted(paintTexture({ base: '#5a574f', panel: 80, wear: 0.5, grime: 1.1, seed: 37 }), { roughness: 0.85 }),
  pontoon: new THREE.MeshStandardMaterial({ color: '#2f3230', roughness: 0.8 }),
  wood: painted(woodPaint, { roughness: 0.9, metalness: 0 }),
  beacon: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.2, 0.6) }),
  lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.0, 1.4) }),
  wake: makeWakeMaterial(),
  rotorDisc: new THREE.MeshBasicMaterial({ color: '#d8d8d8', transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
};
MATS.wake.side = THREE.DoubleSide;

function hazardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1d1d1b';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#e2a61c';
  for (let i = -128; i < 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i + 16 + 128, 128);
    ctx.lineTo(i + 128, 128);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Materiais que não projetam sombra (transparentes ou luminosos). */
const NO_SHADOW = new Set<THREE.Material>([MATS.wake, MATS.rotorDisc, MATS.beacon, MATS.lamp]);

/**
 * Junta todas as malhas de um grupo numa malha por material.
 * Partes com nome (ex.: 'rotor', 'wake', 'beacon') ficam separadas para poderem ser animadas.
 */
export function bake(group: THREE.Group, keepNamed = false): THREE.Group {
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const kept: THREE.Object3D[] = [];
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (keepNamed && o !== group && o.name && o.parent === group) {
      kept.push(o);
      return;
    }
    if (!(o instanceof THREE.Mesh)) return;
    if (keepNamed && hasNamedAncestor(o, group)) return;
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const geo = g.index ? g.toNonIndexed() : g;
    if (!geo.getAttribute('uv')) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
    for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
    const list = byMaterial.get(o.material as THREE.Material) ?? [];
    list.push(geo);
    byMaterial.set(o.material as THREE.Material, list);
  });
  const out = new THREE.Group();
  for (const [material, geometries] of byMaterial) {
    const mesh = new THREE.Mesh(mergeGeometries(geometries)!, material);
    mesh.castShadow = !NO_SHADOW.has(material);
    mesh.receiveShadow = true;
    out.add(mesh);
    geometries.forEach((g) => g.dispose());
  }
  for (const k of kept) {
    k.traverse((c) => {
      if (c instanceof THREE.Mesh) c.castShadow = !NO_SHADOW.has(c.material as THREE.Material);
    });
    out.add(k);
  }
  return out;
}

function hasNamedAncestor(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let p = o.parent; p && p !== root; p = p.parent) if (p.name && p.parent === root) return true;
  return !!(o.name && o.parent === root);
}

/** Monta o modelo uma vez; as chamadas seguintes devolvem cópias que compartilham geometria. */
function cached(build: () => THREE.Group): () => THREE.Group {
  let template: THREE.Group | null = null;
  return () => {
    template ??= build();
    return template.clone();
  };
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z);
}

function rounded(w: number, h: number, d: number, r: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new RoundedBoxGeometry(w, h, d, 2, r), m, x, y, z);
}

// ---------- Lancha-patrulha (≈ 3,3 × 9,2 m) ----------

/** Plano da esteira com uv.y = 0 junto à popa e 1 no fim. */
const wakeGeometry = (() => {
  const g = new THREE.PlaneGeometry(7, 14);
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  return g;
})();

const buildBoat = cached(() => {
  const g = new THREE.Group();

  // Casco em V com proa levantada (seções da proa para a popa).
  const section = (z: number, w: number, keel: number, deck: number): { z: number; half: [number, number][] } => ({
    z,
    half: [
      [0, keel],
      [w * 0.55, keel + (deck - keel) * 0.35],
      [w * 0.92, deck - 0.25],
      [w, deck],
    ],
  });
  const hull = loft([
    section(-4.6, 0.04, 0.9, 1.55),
    section(-3.9, 0.7, 0.35, 1.45),
    section(-2.8, 1.3, -0.05, 1.32),
    section(-1.2, 1.62, -0.25, 1.22),
    section(1.0, 1.66, -0.28, 1.18),
    section(3.2, 1.62, -0.22, 1.16),
    section(4.2, 1.55, -0.1, 1.16),
  ]);
  g.add(mesh(hull, MATS.olive));

  // Convés: chapa antiderrapante seguindo o contorno do casco.
  const deckOutline: [number, number][] = [
    [0, -4.5],
    [0.66, -3.9],
    [1.26, -2.8],
    [1.58, -1.2],
    [1.62, 1.0],
    [1.58, 3.2],
    [1.5, 4.15],
    [-1.5, 4.15],
    [-1.58, 3.2],
    [-1.62, 1.0],
    [-1.58, -1.2],
    [-1.26, -2.8],
    [-0.66, -3.9],
  ];
  const deck = mesh(surface(deckOutline, 0.06), MATS.deck);
  deck.position.y = 1.14;
  g.add(deck);

  // Faixa de identificação vermelha ao longo do costado.
  for (const side of [-1, 1]) {
    const stripe = box(0.04, 0.18, 5.2, MATS.red, side * 1.63, 0.95, 0.9);
    g.add(stripe);
  }

  // Cabine com vidros e teto vermelho.
  g.add(rounded(2.3, 1.35, 2.9, 0.18, MATS.oliveDark, 0, 1.85, 0.9));
  g.add(rounded(2.36, 0.22, 3.0, 0.08, MATS.red, 0, 2.6, 0.9));
  g.add(box(2.0, 0.5, 0.05, MATS.glass, 0, 2.1, -0.58));
  for (const side of [-1, 1]) g.add(box(0.05, 0.45, 1.9, MATS.glass, side * 1.16, 2.1, 0.8));

  // Mastro com radar e antena.
  g.add(mesh(rod(V(0, 2.7, 1.4), V(0, 4.4, 1.4), 0.06), MATS.steelDark));
  g.add(box(1.1, 0.12, 0.3, MATS.steelDark, 0, 4.0, 1.4));
  g.add(mesh(rod(V(0.4, 2.7, 2.0), V(0.4, 5.2, 2.2), 0.02, 4), MATS.steelDark));

  // Torre de canhão na proa.
  g.add(mesh(new THREE.CylinderGeometry(0.55, 0.65, 0.4, 14), MATS.oliveDark, 0, 1.4, -2.6));
  g.add(rounded(0.8, 0.45, 0.9, 0.1, MATS.olive, 0, 1.78, -2.6));
  for (const side of [-1, 1]) g.add(mesh(rod(V(side * 0.14, 1.8, -2.9), V(side * 0.14, 1.85, -4.3), 0.055), MATS.steelDark));

  // Corrimão ao redor do convés (postes + barra superior).
  const railPts = deckOutline.slice(1, 6).map(([x, z]) => V(x * 0.94, 1.2, z));
  for (const side of [-1, 1]) {
    const pts = railPts.map((p) => V(p.x * side, p.y, p.z));
    for (let i = 0; i < pts.length - 1; i++) {
      g.add(mesh(rod(V(pts[i].x, 1.85, pts[i].z), V(pts[i + 1].x, 1.85, pts[i + 1].z), 0.03, 4), MATS.steel));
      g.add(mesh(rod(pts[i], V(pts[i].x, 1.85, pts[i].z), 0.025, 4), MATS.steel));
    }
  }

  // Bote salva-vidas e caixas na popa.
  g.add(mesh(new THREE.TorusGeometry(0.35, 0.1, 6, 12), MATS.red, -1.0, 1.55, 3.4));
  g.add(rounded(0.9, 0.5, 0.7, 0.05, MATS.oliveDark, 0.6, 1.45, 3.4));

  const baked = bake(g);
  const wake = new THREE.Mesh(wakeGeometry, MATS.wake);
  wake.name = 'wake';
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(0, 0.1, 4.2 + 7);
  baked.add(wake);
  return baked;
});

export function makeBoat(): THREE.Group {
  return buildBoat();
}

// ---------- Helicóptero de ataque (rotor ≈ 9,6 m) ----------

const buildHeli = cached(() => {
  const g = new THREE.Group();

  // Fuselagem por revolução: cabine na frente, afinando para a cauda.
  g.add(
    mesh(
      revolve(
        [
          [-3.0, 0.1],
          [-2.6, 0.62],
          [-1.8, 1.05],
          [-0.6, 1.2],
          [0.8, 1.15],
          [1.9, 0.82],
          [2.6, 0.45],
        ],
        20,
        1.05,
        'full',
        0.85,
      ),
      MATS.olive,
    ),
  );
  // Vidro da cabine (frente).
  // Vidro da cabine: só a parte de cima e da frente do nariz, um pouco para fora da fuselagem.
  const canopy = mesh(new THREE.SphereGeometry(1, 20, 10, Math.PI * 0.62, Math.PI * 0.76, 0.12 * Math.PI, 0.36 * Math.PI), MATS.glass, 0, 0.05, -1.25);
  canopy.scale.set(0.9, 0.95, 1.55);
  g.add(canopy);
  g.add(mesh(rod(V(0, 1.0, -1.05), V(0, 0.55, -2.55), 0.05, 4), MATS.oliveDark));

  // Carenagem do motor com escapamentos.
  g.add(rounded(1.3, 0.6, 2.4, 0.2, MATS.oliveDark, 0, 1.15, 0.4));
  for (const side of [-1, 1]) g.add(mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.5, 10).rotateX(Math.PI / 2), MATS.steelDark, side * 0.5, 1.15, 1.75));

  // Cone de cauda, deriva com faixa vermelha, estabilizador e rotor de cauda.
  g.add(
    mesh(
      revolve(
        [
          [2.0, 0.48],
          [4.5, 0.28],
          [7.1, 0.18],
        ],
        12,
      ),
      MATS.olive,
      0,
      0.35,
      0,
    ),
  );
  g.add(
    mesh(
      fin(
        [
          [6.2, 0],
          [7.3, 0],
          [7.6, 1.7],
          [7.05, 1.7],
        ],
        0.12,
      ),
      MATS.olive,
      0,
      0.45,
      0,
    ),
  );
  g.add(box(0.14, 0.35, 0.75, MATS.red, 0, 1.75, 7.25));
  g.add(mesh(surface([[0, 0], [1.5, 0.25], [1.5, 0.75], [0, 0.85], [-1.5, 0.75], [-1.5, 0.25]], 0.08), MATS.olive, 0, 0.4, 5.6));

  // Asas curtas com casulos de foguetes.
  for (const side of [-1, 1]) {
    g.add(mesh(surface([[0, 0], [side * 1.6, 0.15], [side * 1.6, 0.85], [0, 0.95]], 0.12), MATS.oliveDark, side * 0.85, -0.1, -0.3));
    g.add(mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.5, 12).rotateX(Math.PI / 2), MATS.oliveDark, side * 2.05, -0.38, 0.1));
    g.add(mesh(new THREE.CircleGeometry(0.22, 12).rotateY(Math.PI), MATS.rubber, side * 2.05, -0.38, -0.66));
  }

  // Esquis de pouso.
  for (const side of [-1, 1]) {
    g.add(mesh(rod(V(side * 1.05, -1.25, -1.6), V(side * 1.05, -1.25, 1.8), 0.07, 6), MATS.steelDark));
    g.add(mesh(rod(V(side * 1.05, -1.25, -1.6), V(side * 1.15, -1.05, -2.05), 0.07, 6), MATS.steelDark));
    for (const z of [-0.9, 1.0]) g.add(mesh(rod(V(side * 0.55, -0.75, z), V(side * 1.05, -1.25, z), 0.06, 6), MATS.steelDark));
  }

  // Rotor principal: cubo + 4 pás afinadas (animado) e disco translúcido.
  const rotor = new THREE.Group();
  rotor.name = 'rotor';
  rotor.position.y = 1.62;
  rotor.add(mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.35, 10), MATS.steelDark));
  for (let i = 0; i < 4; i++) {
    const blade = box(4.6, 0.05, 0.32, MATS.steelDark, 2.45, 0.1, 0);
    const holder = new THREE.Group();
    holder.rotation.y = (i * Math.PI) / 2;
    holder.add(blade);
    rotor.add(holder);
  }
  g.add(rotor);
  const disc = mesh(new THREE.CircleGeometry(4.9, 40).rotateX(-Math.PI / 2), MATS.rotorDisc, 0, 1.74, 0);
  disc.name = 'disc';
  g.add(disc);

  // Rotor de cauda.
  const tailRotor = new THREE.Group();
  tailRotor.name = 'tailRotor';
  tailRotor.position.set(0.18, 1.35, 7.2);
  tailRotor.add(box(0.05, 1.5, 0.16, MATS.steelDark));
  tailRotor.add(box(0.05, 0.16, 1.5, MATS.steelDark));
  g.add(tailRotor);

  return bake(g, true);
});

export function makeHeli(): THREE.Group {
  return buildHeli();
}

// ---------- Caminhão militar (sobre a ponte) ----------

const buildTruck = cached(() => {
  const g = new THREE.Group();
  // Cabine e capô.
  g.add(rounded(2.2, 1.5, 1.8, 0.15, MATS.oliveDark, 0, 1.75, -1.6));
  g.add(rounded(2.0, 0.9, 1.2, 0.12, MATS.oliveDark, 0, 1.3, -2.95));
  g.add(box(1.9, 0.6, 0.05, MATS.glass, 0, 2.1, -2.52));
  for (const side of [-1, 1]) g.add(box(0.05, 0.5, 0.9, MATS.glass, side * 1.11, 2.1, -1.6));
  g.add(box(2.2, 0.25, 0.2, MATS.steelDark, 0, 0.95, -3.6));
  for (const side of [-1, 1]) g.add(mesh(new THREE.CircleGeometry(0.13, 10).rotateY(Math.PI), MATS.lamp, side * 0.75, 1.35, -3.56));
  // Chassi, carroceria e lona.
  g.add(box(2.1, 0.3, 6.6, MATS.steelDark, 0, 0.85, 0));
  g.add(box(2.3, 0.6, 3.8, MATS.olive, 0, 1.3, 1.3));
  const cover = mesh(new THREE.CylinderGeometry(1.15, 1.15, 3.7, 14, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2), MATS.canvas, 0, 1.6, 1.3);
  cover.scale.y = 0.95;
  g.add(cover);
  g.add(box(2.32, 0.18, 1.2, MATS.red, 0, 2.4, 1.3));
  // Rodas (3 eixos).
  const wheel = new THREE.CylinderGeometry(0.5, 0.5, 0.4, 14).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.24, 0.24, 0.42, 10).rotateZ(Math.PI / 2);
  for (const z of [-2.3, 0.6, 2.0]) {
    for (const side of [-1, 1]) {
      g.add(mesh(wheel, MATS.rubber, side * 1.0, 0.5, z));
      g.add(mesh(hub, MATS.steel, side * 1.02, 0.5, z));
    }
  }
  return bake(g);
});

export function makeTruck(): THREE.Group {
  return buildTruck();
}

// ---------- Depósito flutuante de combustível ----------

const buildDepot = cached(() => {
  const g = new THREE.Group();
  // Flutuadores e plataforma de chapa com borda de segurança.
  // Comprimento total ≈ 16,4 m (3 tanques); halfD do depósito em entities.ts acompanha.
  for (const x of [-3.3, 3.3]) g.add(rounded(2.0, 1.0, 16.6, 0.3, MATS.pontoon, x, 0.0, 0));
  g.add(mesh(tiledBox(9, 0.5, 16.4, 4), MATS.platform, 0, 0.75, 0));
  for (const z of [-8.15, 8.15]) g.add(mesh(tiledBox(9, 0.12, 0.15, 1), MATS.hazard, 0, 1.06, z));
  for (const x of [-4.45, 4.45]) g.add(mesh(tiledBox(0.15, 0.12, 16.4, 1), MATS.hazard, x, 1.06, 0));

  // Três tanques com rótulo, tampo em cúpula, passarela e escada.
  const tank = new THREE.CylinderGeometry(2.1, 2.1, 3.6, 28, 1, true);
  const dome = new THREE.SphereGeometry(2.1, 28, 8, 0, Math.PI * 2, 0, Math.PI * 0.22);
  for (const z of [-5.2, 0, 5.2]) {
    g.add(mesh(tank, MATS.fuelTank, 0, 2.8, z));
    const top = mesh(dome, MATS.white, 0, 4.6 - 2.1 * Math.cos(Math.PI * 0.22), z);
    g.add(top);
    g.add(mesh(new THREE.TorusGeometry(2.0, 0.04, 4, 28).rotateX(Math.PI / 2), MATS.steel, 0, 5.15, z));
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      g.add(mesh(rod(V(Math.cos(ang) * 2.0, 4.6, z + Math.sin(ang) * 2.0), V(Math.cos(ang) * 2.0, 5.15, z + Math.sin(ang) * 2.0), 0.03, 4), MATS.steel));
    }
    // Escada lateral.
    for (const dz of [-0.25, 0.25]) g.add(mesh(rod(V(2.2, 1.0, z + dz), V(2.2, 4.7, z + dz), 0.035, 4), MATS.steel));
    for (let y = 1.3; y < 4.6; y += 0.4) g.add(mesh(rod(V(2.2, y, z - 0.25), V(2.2, y, z + 0.25), 0.025, 4), MATS.steel));
  }
  // Tubulação entre os tanques e o ponto de abastecimento.
  g.add(mesh(rod(V(-1.4, 1.35, -5.2), V(-1.4, 1.35, 5.2), 0.14, 8), MATS.yellow));
  g.add(mesh(rod(V(-1.4, 1.35, 0), V(-3.8, 1.35, 0), 0.14, 8), MATS.yellow));
  g.add(mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.5, 10), MATS.red, -3.8, 1.25, 0));
  // Cabeços de amarração.
  for (const [x, z] of [
    [-4, -7.7],
    [4, -7.7],
    [-4, 7.7],
    [4, 7.7],
  ]) {
    g.add(mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.45, 8), MATS.steelDark, x, 1.22, z));
  }
  return bake(g);
});

export function makeDepot(): THREE.Group {
  return buildDepot();
}

// ---------- Caixa de suprimento (+1 bomba) ----------

const buildCrate = cached(() => {
  const g = new THREE.Group();
  g.add(rounded(2.6, 1.6, 2.6, 0.08, MATS.wood, 0, 0.5, 0));
  g.add(box(2.64, 0.32, 2.64, MATS.yellow, 0, 0.85, 0));
  for (const x of [-1, 1]) g.add(box(0.12, 1.62, 2.62, MATS.steelDark, x * 0.9, 0.5, 0));
  // Boias laterais.
  for (const x of [-1.6, 1.6]) g.add(mesh(new THREE.CapsuleGeometry(0.35, 2.0, 4, 10).rotateX(Math.PI / 2), MATS.red, x, 0.05, 0));
  const baked = bake(g);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), MATS.beacon);
  beacon.name = 'beacon';
  beacon.position.y = 1.55;
  baked.add(beacon);
  baked.add(mesh(rod(V(0, 1.3, 0), V(0, 1.5, 0), 0.08, 6), MATS.steelDark));
  return baked;
});

export function makeCrate(): THREE.Group {
  return buildCrate();
}

// ---------- Ponte treliçada ----------

export const BRIDGE_DECK_Y = 6.5;

export interface BridgeParts {
  root: THREE.Group;
  /** Partes que somem quando a ponte cai (os pilares ficam). */
  span: THREE.Group;
}

/**
 * @param length comprimento total do tabuleiro (cruza o rio e entra nos paredões)
 * @param piers posições x (locais) dos pilares dentro da água
 */
export function makeBridge(length: number, piers: number[], reinforced: boolean): BridgeParts {
  const root = new THREE.Group();
  const span = new THREE.Group();
  const steel = reinforced ? MATS.steelDark : MATS.steel;
  const Y = BRIDGE_DECK_Y;

  // Tabuleiro: laje de concreto, asfalto, meio-fio e longarinas por baixo.
  span.add(mesh(tiledBox(length, 0.7, 7.6, 4), MATS.concrete, 0, Y - 0.1, 0));
  span.add(mesh(tiledBox(length, 0.06, 6.4, 8), MATS.asphalt, 0, Y + 0.27, 0));
  for (const z of [-3.5, 3.5]) span.add(mesh(tiledBox(length, 0.3, 0.5, 2), MATS.concrete, 0, Y + 0.4, z));
  for (const z of [-2.6, 0, 2.6]) span.add(box(length, 0.7, 0.35, steel, 0, Y - 0.8, z));
  if (reinforced) {
    for (const z of [-3.85, 3.85]) span.add(mesh(tiledBox(length, 0.45, 0.06, 1.2), MATS.hazard, 0, Y + 0.1, z));
  }

  // Treliças laterais em perfil I simplificado (alma + mesas).
  const trussH = reinforced ? 6.5 : 5;
  const n = Math.max(2, Math.round(length / 9));
  const segLen = length / n;
  const beam = reinforced ? 0.6 : 0.42;
  const top = Y + 0.55 + trussH;
  const bottom = Y + 0.55;
  for (const z of [-3.6, 3.6]) {
    span.add(box(length, beam, beam * 1.3, steel, 0, top, z));
    span.add(box(length, beam, beam * 1.3, steel, 0, bottom, z));
    for (let i = 0; i <= n; i++) {
      const x = -length / 2 + segLen * i;
      span.add(box(beam, trussH, beam, steel, x, (top + bottom) / 2, z));
      if (i < n) {
        const a = V(x, bottom, z);
        const b = V(x + segLen, top, z);
        span.add(mesh(rod(i % 2 === 0 ? a : V(x, top, z), i % 2 === 0 ? b : V(x + segLen, bottom, z), beam * 0.45, 4), steel));
      }
    }
    // Guarda-corpo.
    span.add(mesh(rod(V(-length / 2, Y + 1.5, z * 0.93), V(length / 2, Y + 1.5, z * 0.93), 0.05, 4), MATS.steel));
  }
  // Travessas superiores e contraventamento em X.
  for (let i = 0; i <= n; i++) {
    const x = -length / 2 + segLen * i;
    span.add(box(beam, beam, 7.2, steel, x, top, 0));
    if (i < n && i % 2 === 0) {
      span.add(mesh(rod(V(x, top, -3.6), V(x + segLen, top, 3.6), beam * 0.3, 4), steel));
      span.add(mesh(rod(V(x, top, 3.6), V(x + segLen, top, -3.6), beam * 0.3, 4), steel));
    }
  }

  // Pilares de concreto com quebra-mar.
  const pierGroup = new THREE.Group();
  for (const px of piers) {
    pierGroup.add(mesh(tiledBox(4.0, Y + 3.6, 3.2, 3), MATS.concrete, px, (Y - 4.2) / 2, 0));
    pierGroup.add(mesh(tiledBox(4.8, 0.6, 3.8, 3), MATS.concrete, px, Y - 0.75, 0));
    const cutwater = mesh(new THREE.CylinderGeometry(2.3, 2.6, 1.6, 4, 1).rotateY(Math.PI / 4), MATS.concrete, px, 0.1, 0);
    cutwater.scale.set(1, 1, 1.5);
    pierGroup.add(cutwater);
  }

  // Uma malha por material: dezenas de peças viram 3–5 chamadas de desenho.
  const bakedSpan = bake(span);
  root.add(bakedSpan, bake(pierGroup));
  return { root, span: bakedSpan };
}

// ---------- Bateria antiaérea (na margem; só a bomba destrói) ----------

const sandbagMat = new THREE.MeshStandardMaterial({ color: '#8a7a55', roughness: 0.95 });

const buildAA = cached(() => {
  const g = new THREE.Group();
  // Base de concreto meio sobre a água, com parapeito de sacos de areia.
  g.add(mesh(tiledBox(6.4, 1.4, 6.4, 3), MATS.concrete, 0, 0.2, 0));
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    // Abertura voltada para o rio abaixo (+Z, de onde vem o jogador).
    if (Math.abs(Math.sin(a / 2)) < 0.22) continue;
    const bag = mesh(new RoundedBoxGeometry(1.15, 0.5, 0.6, 2, 0.2), sandbagMat, Math.sin(a) * 2.6, 1.15, Math.cos(a) * 2.6);
    bag.rotation.y = a;
    g.add(bag);
    const top = mesh(new RoundedBoxGeometry(1.1, 0.45, 0.55, 2, 0.2), sandbagMat, Math.sin(a + 0.22) * 2.6, 1.6, Math.cos(a + 0.22) * 2.6);
    top.rotation.y = a + 0.22;
    g.add(top);
  }
  const baked = bake(g);

  // Torre giratória: pedestal, berço, escudo e dois canos (apontam para −Z antes de girar).
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.y = 0.9;
  turret.add(mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.7, 14), MATS.oliveDark, 0, 0.35, 0));
  const cradle = new THREE.Group();
  cradle.position.y = 1.35;
  cradle.rotation.x = 0.35; // canos levantados
  cradle.add(rounded(1.5, 0.9, 1.6, 0.15, MATS.olive, 0, 0, 0));
  cradle.add(box(2.0, 1.1, 0.12, MATS.oliveDark, 0, 0.15, -0.85));
  cradle.add(box(1.6, 0.12, 1.2, MATS.red, 0, 0.5, 0.1));
  for (const side of [-1, 1]) {
    cradle.add(mesh(rod(V(side * 0.35, 0.05, -0.7), V(side * 0.35, 0.05, -3.4), 0.09, 8), MATS.steelDark));
    cradle.add(mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.5, 8).rotateX(Math.PI / 2), MATS.steelDark, side * 0.35, 0.05, -3.3));
  }
  turret.add(cradle);
  turret.traverse((c) => {
    if (c instanceof THREE.Mesh) c.castShadow = true;
  });
  baked.add(turret);
  return baked;
});

export function makeAA(): THREE.Group {
  return buildAA();
}

// ---------- Jato inimigo (asa delta, monomotor) ----------

const buildEnemyJet = cached(() => {
  const g = new THREE.Group();
  // Fuselagem fina e comprida; nariz em −Z.
  g.add(
    mesh(
      revolve(
        [
          [-5.6, 0],
          [-4.8, 0.3],
          [-3.2, 0.62],
          [-1.0, 0.8],
          [2.2, 0.78],
          [3.9, 0.6],
        ],
        18,
        0.85,
      ),
      MATS.oliveDark,
    ),
  );
  // Asa delta e canards.
  g.add(mesh(surface([[0, -2.2], [3.6, 2.6], [3.6, 3.2], [-3.6, 3.2], [-3.6, 2.6]], 0.14), MATS.olive, 0, -0.1, 0));
  g.add(mesh(surface([[0, -3.6], [1.3, -2.6], [1.3, -2.3], [-1.3, -2.3], [-1.3, -2.6]], 0.08), MATS.olive, 0, 0.15, 0));
  // Faixas vermelhas nas pontas das asas (identidade inimiga).
  for (const side of [-1, 1]) g.add(box(0.9, 0.2, 0.7, MATS.red, side * 3.2, -0.04, 2.9));
  // Leme único.
  g.add(mesh(fin([[1.2, 0], [3.8, 0], [3.9, 2.3], [3.1, 2.3]], 0.12), MATS.olive, 0, 0.4, 0));
  g.add(box(0.14, 0.4, 0.8, MATS.red, 0, 2.45, 3.4));
  // Cabine.
  const canopy = mesh(new THREE.SphereGeometry(0.5, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), MATS.glass, 0, 0.45, -2.8);
  canopy.scale.set(0.9, 0.8, 2.4);
  g.add(canopy);
  // Bocal.
  g.add(mesh(new THREE.CylinderGeometry(0.5, 0.45, 0.6, 14, 1, true).rotateX(Math.PI / 2), MATS.steelDark, 0, 0, 4.1));
  const baked = bake(g);
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.42, 2.4, 10, 1, true).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3.5, 1.6, 0.6), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  flame.name = 'flame';
  flame.position.z = 5.4;
  baked.add(flame);
  return baked;
});

export function makeEnemyJet(): THREE.Group {
  return buildEnemyJet();
}

// ---------- Armas ----------

const buildBomb = cached(() => {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CapsuleGeometry(0.32, 1.4, 4, 12).rotateX(Math.PI / 2), MATS.oliveDark));
  g.add(mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.12, 12).rotateX(Math.PI / 2), MATS.yellow, 0, 0, -0.5));
  for (const r of [0, Math.PI / 2]) {
    const finMesh = box(1.1, 0.05, 0.5, MATS.steelDark, 0, 0, 0.95);
    finMesh.rotation.z = r;
    g.add(finMesh);
  }
  return bake(g);
});

export function makeBomb(): THREE.Group {
  return buildBomb();
}

export function makeReticle(radius: number): THREE.Group {
  const g = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({
    color: '#ffc23d',
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.6, radius, 48), material);
  g.add(ring);
  for (let i = 0; i < 4; i++) {
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.45, radius * 0.45), material);
    const a = (i * Math.PI) / 2;
    tick.position.set(Math.cos(a) * radius * 0.62, Math.sin(a) * radius * 0.62, 0);
    tick.rotation.z = a + Math.PI / 2;
    g.add(tick);
  }
  g.rotation.x = -Math.PI / 2;
  g.renderOrder = 10;
  return g;
}
