import * as THREE from 'three';

// Hard normals at folds; batch by stock so trim needn't be individual meshes.
export class Panels {
  private readonly batches = new Map<THREE.Material, number[]>();

  face(stock: THREE.Material, outward: THREE.Vector3, ...corners: THREE.Vector3[]) {
    const batch = this.batches.get(stock) ?? [];
    for (let i = 1; i < corners.length - 1; i++) {
      const a = corners[0]!, b = corners[i]!, c = corners[i + 1]!;
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      if (normal.lengthSq() < 1e-10) continue;
      for (const p of normal.dot(outward) < 0 ? [a, c, b] : [a, b, c]) batch.push(p.x, p.y, p.z);
    }
    this.batches.set(stock, batch);
  }

  mesh(name: string, scale: THREE.Vector3, contact = 0) {
    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const materials: THREE.Material[] = [];
    for (const [stock, batch] of this.batches) {
      if (!batch.length) continue;
      geometry.addGroup(positions.length / 3, batch.length / 3, materials.length);
      materials.push(stock);
      for (let i = 0; i < batch.length; i += 3) {
        positions.push(batch[i]! * scale.x, (batch[i + 1]! - contact) * scale.y, batch[i + 2]! * scale.z);
      }
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.name = name;
    return mesh;
  }
}

export function stock(name: string, color: THREE.ColorRepresentation, celSurface?: 'glow') {
  const material = new THREE.MeshStandardMaterial({ name, color, roughness: .88, flatShading: true });
  if (celSurface) material.userData.celSurface = celSurface;
  if (celSurface === 'glow') material.emissive.set(color).multiplyScalar(.45);
  return material;
}

type Point = THREE.Vector3;
type Quad = [Point, Point, Point, Point];
type Stock = THREE.Material;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0), rear = v(0, 0, 1);
const sides = [-1, 1];

export function box(batch: Panels, mat: Stock, x: number, y: number, z: number, w: number, h: number, l: number) {
  const corner = (i: number, j: number, k: number) => v(x + i * w / 2, y + j * h / 2, z + k * l / 2);
  for (const s of sides) {
    batch.face(mat, v(s, 0, 0), corner(s, -1, -1), corner(s, 1, -1), corner(s, 1, 1), corner(s, -1, 1));
    batch.face(mat, v(0, s, 0), corner(-1, s, -1), corner(1, s, -1), corner(1, s, 1), corner(-1, s, 1));
    batch.face(mat, v(0, 0, s), corner(-1, -1, s), corner(1, -1, s), corner(1, 1, s), corner(-1, 1, s));
  }
}

export function tube(batch: Panels, mat: Stock, a: Point, b: Point, r: number) {
  const axis = b.clone().sub(a).normalize();
  const u = axis.clone().cross(Math.abs(axis.y) > .9 ? rear : up).normalize();
  const w = axis.clone().cross(u);
  const at = (i: number) => u.clone().multiplyScalar(r * Math.cos(i * Math.PI / 4))
    .addScaledVector(w, r * Math.sin(i * Math.PI / 4));
  for (let i = 0; i < 8; i++) {
    const p = at(i), q = at(i + 1);
    batch.face(mat, p, a.clone().add(p), b.clone().add(p), b.clone().add(q), a.clone().add(q));
  }
}

export function surround(batch: Panels, mat: Stock, out: Point, outer: Quad, inner: Quad) {
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    batch.face(mat, out, outer[i]!, outer[j]!, inner[j]!, inner[i]!);
  }
}

// Sections for a lamp bucket turned around the fore-aft axis. Use the
// radial normal for the barrel and an axial one for the rim and reflector.
export function bucket(batch: Panels, x: number, y: number, z: number, radius: number,
  bands: readonly [number, number, Stock][]) {
  const pos = (r: number, d: number, a: number) =>
    v(x + radius*r*Math.cos(a), y + radius*r*Math.sin(a), z + radius*d);
  const step = Math.PI/10;
  for (let j = 1; j < bands.length; j++) {
    const [r, d] = bands[j-1]!, [nextR, nextD, mat] = bands[j]!;
    for (let i = 0; i < 20; i++) {
      const a = i*step, b = a+step;
      const out = v((d-nextD)*Math.cos(a), (d-nextD)*Math.sin(a), nextR-r);
      batch.face(mat, out, pos(r, d, a), pos(r, d, b), pos(nextR, nextD, b), pos(nextR, nextD, a));
    }
  }
}

// A side elevation may include concave returns and openings for the glass.
export type Profile = readonly (readonly [number, number])[];
export function panel(batch: Panels, mat: Stock, out: Point, at: (u: number, y: number) => Point,
  outline: Profile, holes: Profile[] = []) {
  const path = (points: Profile) => points.map(([u, y]) => new THREE.Vector2(u, y));
  const vertices = [outline, ...holes].flatMap(loop => loop.map(([u, y]) => at(u, y)));
  for (const tri of THREE.ShapeUtils.triangulateShape(path(outline), holes.map(path))) {
    batch.face(mat, out, ...tri.map(i => vertices[i]!));
  }
}

export function join(batch: Panels, mat: Stock, out: Point, a: Point[], b: Point[], closed = false) {
  for (let i = 0; i < a.length - (closed ? 0 : 1); i++) {
    const j = (i+1) % a.length;
    batch.face(mat, out, a[i]!, a[j]!, b[j]!, b[i]!);
  }
}
