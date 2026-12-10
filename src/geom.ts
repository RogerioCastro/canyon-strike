import * as THREE from 'three';

/** Utilitários de geometria para os modelos feitos em código. */

export type Half = 'top' | 'bottom' | 'full';

/**
 * Sólido de revolução ao longo do eixo Z a partir de um perfil (posição z, raio); o primeiro ponto é a frente (−Z).
 * `half` gera só a metade de cima ou de baixo (para pintar com materiais diferentes).
 */
export function revolve(profile: [number, number][], segments: number, squashY = 1, half: Half = 'full', squashX = 1): THREE.BufferGeometry {
  const points = profile.map(([z, r]) => new THREE.Vector2(Math.max(r, 0.001), -z));
  const [phiStart, phiLength] = half === 'top' ? [-Math.PI / 2, Math.PI] : half === 'bottom' ? [Math.PI / 2, Math.PI] : [0, Math.PI * 2];
  const g = new THREE.LatheGeometry(points, half === 'full' ? segments : Math.max(2, segments / 2), phiStart, phiLength);
  g.rotateX(-Math.PI / 2);
  g.scale(squashX, squashY, 1);
  g.computeVertexNormals();
  return g;
}

/** Superfície com espessura e bordas arredondadas, a partir da forma vista de cima (x, z). */
export function surface(outline: [number, number][], thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.5,
    bevelSize: Math.min(0.12, thickness),
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.rotateX(Math.PI / 2);
  g.translate(0, thickness / 2, 0);
  g.computeVertexNormals();
  return g;
}

/** Superfície vertical (ex.: leme), forma dada em (z, y), espessura em x. */
export function fin(outline: [number, number][], thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.4,
    bevelSize: Math.min(0.06, thickness),
    bevelSegments: 1,
  });
  g.rotateY(-Math.PI / 2);
  g.translate(thickness / 2, 0, 0);
  g.computeVertexNormals();
  return g;
}

/**
 * Casco por seções transversais (loft). Cada seção: posição z e meia-seção do eixo para fora,
 * como lista de (x, y) da quilha até a borda do convés. As seções são espelhadas em x.
 */
export function loft(sections: { z: number; half: [number, number][] }[]): THREE.BufferGeometry {
  const ringSize = sections[0].half.length * 2 - 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const zMin = sections[0].z;
  const zMax = sections[sections.length - 1].z;
  for (const s of sections) {
    // Anel: borda esquerda → quilha → borda direita.
    const ring: [number, number][] = [];
    for (let i = s.half.length - 1; i > 0; i--) ring.push([-s.half[i][0], s.half[i][1]]);
    for (const p of s.half) ring.push(p);
    ring.forEach(([x, y], i) => {
      positions.push(x, y, s.z);
      uvs.push((i / (ringSize - 1)) * 2, ((s.z - zMin) / (zMax - zMin)) * 3);
    });
  }
  const indices: number[] = [];
  for (let k = 0; k < sections.length - 1; k++) {
    for (let i = 0; i < ringSize - 1; i++) {
      const a = k * ringSize + i;
      const b = a + 1;
      const c = a + ringSize;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  // Tampa traseira (espelho de popa) em leque a partir do centro.
  const last = sections[sections.length - 1];
  const centerIndex = positions.length / 3;
  const ys = last.half.map((p) => p[1]);
  positions.push(0, (Math.min(...ys) + Math.max(...ys)) / 2, last.z);
  uvs.push(1, 3);
  const base = (sections.length - 1) * ringSize;
  for (let i = 0; i < ringSize - 1; i++) indices.push(centerIndex, base + i, base + i + 1);
  // Fecha o topo da tampa (linha do convés).
  indices.push(centerIndex, base + ringSize - 1, base);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/**
 * Caixa com UV em escala de mundo: a textura repete a cada `tile` metros em todas as faces,
 * sem esticar em peças compridas (tabuleiro de ponte, plataformas).
 */
export function tiledBox(w: number, h: number, d: number, tile: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  // Ordem das faces no BoxGeometry: +x, −x, +y, −y, +z, −z (4 vértices cada).
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * dims[f][0]) / tile, (uv.getY(i) * dims[f][1]) / tile);
    }
  }
  return g;
}

/** Tubo reto entre dois pontos (corrimãos, canos, escoras). */
export function rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, segments = 6): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(radius, radius, dir.length(), segments, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}
