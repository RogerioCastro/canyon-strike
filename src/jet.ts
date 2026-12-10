import * as THREE from 'three';
import { emblemTexture, paintTexture } from './textures';

/**
 * Jato do jogador — projeto original de caça bimotor com asas trapezoidais e lemes duplos inclinados.
 * Montado em código: fuselagem por revolução de um perfil, asas extrudadas com bordas arredondadas,
 * pintura procedural em dois tons (dorso cinza, ventre claro) com linhas de painel.
 * O nariz aponta para −Z. Envergadura ≈ 7,6 m, comprimento ≈ 11,5 m.
 */

type Half = 'top' | 'bottom' | 'full';

/**
 * Revolução de um perfil (posição z, raio) ao longo do eixo Z; o primeiro ponto é o nariz.
 * `half` gera só a metade de cima ou de baixo (para pintar dorso e ventre com materiais diferentes).
 */
function revolve(profile: [number, number][], segments: number, squashY: number, half: Half = 'full'): THREE.BufferGeometry {
  const points = profile.map(([z, r]) => new THREE.Vector2(Math.max(r, 0.001), -z));
  const [phiStart, phiLength] = half === 'top' ? [-Math.PI / 2, Math.PI] : half === 'bottom' ? [Math.PI / 2, Math.PI] : [0, Math.PI * 2];
  const g = new THREE.LatheGeometry(points, half === 'full' ? segments : segments / 2, phiStart, phiLength);
  // Lathe gira em torno de Y; deitamos a peça (y do perfil → −z) e achatamos a seção.
  g.rotateX(-Math.PI / 2);
  g.scale(1, squashY, 1);
  g.computeVertexNormals();
  return g;
}

/** Superfície com espessura e bordas arredondadas, a partir da forma vista de cima (x, z). */
function surface(outline: [number, number][], thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.5,
    bevelSize: Math.min(0.12, thickness),
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.rotateX(Math.PI / 2); // forma no plano XZ, espessura para baixo
  g.translate(0, thickness / 2, 0);
  g.computeVertexNormals();
  return g;
}

export class Jet {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly flames: THREE.Mesh[] = [];
  private readonly flameMaterial: THREE.MeshBasicMaterial;
  private readonly navLights: THREE.Mesh[] = [];

  constructor() {
    const topPaint = paintTexture({ base: '#959fa5', panel: 46, wear: 0.4, grime: 0.5, seed: 21 });
    const bellyPaint = paintTexture({ base: '#c2c8cb', panel: 52, wear: 0.3, grime: 0.6, seed: 22 });
    for (const t of [topPaint.map, topPaint.bump, bellyPaint.map, bellyPaint.bump]) t.repeat.set(2, 2);

    const hull = new THREE.MeshStandardMaterial({ map: topPaint.map, bumpMap: topPaint.bump, bumpScale: 0.6, roughness: 0.5, metalness: 0.3 });
    const belly = new THREE.MeshStandardMaterial({ map: bellyPaint.map, bumpMap: bellyPaint.bump, bumpScale: 0.6, roughness: 0.55, metalness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: '#3d4448', roughness: 0.55, metalness: 0.5 });
    const nozzleMat = new THREE.MeshStandardMaterial({ color: '#5a524a', roughness: 0.35, metalness: 0.85, side: THREE.DoubleSide });
    const glass = new THREE.MeshPhysicalMaterial({
      color: '#2a3a46',
      roughness: 0.04,
      metalness: 0.1,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.6,
    });

    // Fuselagem central achatada, com nariz afilado; dorso e ventre em tons diferentes.
    const fuselageProfile: [number, number][] = [
      [-6.4, 0],
      [-6.0, 0.16],
      [-5.2, 0.38],
      [-4.0, 0.62],
      [-2.6, 0.82],
      [-1.0, 0.92],
      [1.0, 0.95],
      [3.0, 0.9],
      [4.1, 0.78],
    ];
    this.body.add(new THREE.Mesh(revolve(fuselageProfile, 24, 0.78, 'top'), hull));
    this.body.add(new THREE.Mesh(revolve(fuselageProfile, 24, 0.78, 'bottom'), belly));

    for (const side of [-1, 1]) {
      // Naceles dos motores.
      const nacelleProfile: [number, number][] = [
        [-2.4, 0.2],
        [-1.6, 0.5],
        [0, 0.6],
        [3.6, 0.58],
        [4.6, 0.5],
      ];
      for (const [half, mat] of [
        ['top', hull],
        ['bottom', belly],
      ] as const) {
        const nacelle = new THREE.Mesh(revolve(nacelleProfile, 16, 0.9, half), mat);
        nacelle.position.set(side * 0.62, -0.12, 0);
        this.body.add(nacelle);
      }

      // Entrada de ar retangular com boca escura.
      const intake = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 1.6), hull);
      intake.position.set(side * 1.02, -0.12, -1.7);
      this.body.add(intake);
      const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.5), new THREE.MeshBasicMaterial({ color: '#0d0f10' }));
      mouth.position.set(side * 1.02, -0.12, -2.51);
      mouth.rotation.y = Math.PI;
      this.body.add(mouth);

      // Bocal do motor: anel metálico e interior incandescente.
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.4, 0.7, 16, 1, true), nozzleMat);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(side * 0.62, -0.12, 4.85);
      this.body.add(nozzle);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(0.38, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.6, 0.2) }));
      inner.position.set(side * 0.62, -0.12, 4.6);
      this.body.add(inner);
    }

    // Asas principais (trapezoidais) e extensões do bordo de ataque até o nariz.
    const wing = new THREE.Mesh(
      surface(
        [
          [0, -2.4],
          [3.8, 1.5],
          [3.8, 2.4],
          [0, 2.6],
          [-3.8, 2.4],
          [-3.8, 1.5],
        ],
        0.16,
      ),
      hull,
    );
    wing.position.y = -0.05;
    this.body.add(wing);
    const lerx = new THREE.Mesh(
      surface(
        [
          [0, -4.6],
          [1.15, -2.0],
          [1.4, 0],
          [-1.4, 0],
          [-1.15, -2.0],
        ],
        0.1,
      ),
      hull,
    );
    lerx.position.y = 0.05;
    this.body.add(lerx);

    for (const side of [-1, 1]) {
      // Estabilizador horizontal.
      const stab = new THREE.Mesh(
        surface(
          [
            [0, 0],
            [side * 1.9, 0.9],
            [side * 1.9, 1.5],
            [0, 1.4],
          ],
          0.1,
        ),
        hull,
      );
      stab.position.set(side * 0.9, -0.15, 3.3);
      this.body.add(stab);

      // Leme inclinado para fora.
      const finShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.9, 0), new THREE.Vector2(1.5, 2.1), new THREE.Vector2(0.75, 2.1)]);
      const finGeometry = new THREE.ExtrudeGeometry(finShape, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.05, bevelSegments: 1 });
      finGeometry.rotateY(-Math.PI / 2);
      const fin = new THREE.Mesh(finGeometry, hull);
      fin.position.set(side * 0.75, 0.35, 2.1);
      fin.rotation.z = side * -0.3;
      this.body.add(fin);
    }

    // Cabine: bolha de vidro alongada com moldura.
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass);
    canopy.scale.set(0.95, 0.85, 2.9);
    canopy.position.set(0, 0.48, -2.9);
    this.body.add(canopy);
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.035, 6, 20, Math.PI), dark);
    frame.position.set(0, 0.48, -2.2);
    this.body.add(frame);

    // Emblema fictício nas asas.
    const emblemMat = new THREE.MeshStandardMaterial({ map: emblemTexture(), transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const side of [-1, 1]) {
      const emblem = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2), emblemMat);
      emblem.position.set(side * 2.4, 0.135, 1.4);
      this.body.add(emblem);
    }

    // Cabides sob as asas com as bombas, e mísseis nas pontas.
    const podMat = new THREE.MeshStandardMaterial({ color: '#4a5236', roughness: 0.6 });
    const railMat = new THREE.MeshStandardMaterial({ color: '#d8dad6', roughness: 0.4 });
    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 1.0), dark);
      pylon.position.set(side * 2.2, -0.28, 1.3);
      this.body.add(pylon);
      const pod = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 1.5, 4, 10), podMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(side * 2.2, -0.58, 1.3);
      this.body.add(pod);
      const missile = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 1.8, 3, 8), railMat);
      missile.rotation.x = Math.PI / 2;
      missile.position.set(side * 3.85, 0.0, 1.7);
      this.body.add(missile);
    }

    // Luzes de navegação nas pontas das asas (vermelha à esquerda, verde à direita).
    for (const [side, color] of [
      [-1, new THREE.Color(4, 0.3, 0.2)],
      [1, new THREE.Color(0.3, 4, 0.6)],
    ] as const) {
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), new THREE.MeshBasicMaterial({ color }));
      light.position.set(side * 3.85, 0.15, 2.45);
      this.body.add(light);
      this.navLights.push(light);
    }

    this.flameMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.5, 2.0, 0.8),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    for (const side of [-1, 1]) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.34, 2.2, 12, 1, true), this.flameMaterial);
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(side * 0.62, -0.12, 5.4);
      this.body.add(flame);
      this.flames.push(flame);
    }

    this.body.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const glow = o.material === this.flameMaterial || o.material === emblemMat || this.navLights.includes(o);
      if (!glow) o.castShadow = true;
    });
    this.root.add(this.body);
  }

  /**
   * @param roll inclinação lateral em radianos
   * @param throttle 0 (lento) a 1 (rápido)
   */
  pose(roll: number, throttle: number, time: number): void {
    this.body.rotation.z = roll;
    this.body.rotation.x = -throttle * 0.05;
    const flicker = 0.85 + 0.15 * Math.sin(time * 60) * Math.sin(time * 37);
    const length = (0.45 + throttle * 1.1) * flicker;
    for (const flame of this.flames) {
      flame.scale.set(0.8 + throttle * 0.35, length, 0.8 + throttle * 0.35);
      flame.position.z = 4.9 + 1.1 * length;
    }
    this.flameMaterial.opacity = 0.55 + throttle * 0.4;
    const blink = time % 1.2 < 0.08;
    for (const l of this.navLights) l.visible = blink;
  }
}
