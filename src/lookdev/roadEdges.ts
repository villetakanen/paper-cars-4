import * as THREE from 'three';

const edgeLabels = ['Pavement', 'Grass', 'Pavement + grass'] as const;
const deck = 0.01;
const edge = 0.4;
const shoulder = 0.025; // 40 cm at 16 m per tile
export const meadowHeight = 0.008;

// Kenney's quarter turns pivot about the southwest corner of their 1×1 or
// 2×2 footprint. The inner edge is on the +Z side at the western opening.
export type BendSize = 1 | 2;
function lateral(x: number, z: number, size?: BendSize) {
  if (!size) return z;
  const half = size / 2;
  return size - 0.5 - Math.hypot(x + half, z - half);
}

/** Keep the indexed deck, UVs and markings. Remove only the selected
 * raised edges, including their vertical faces and end caps. */
function withoutPavement(source: THREE.BufferGeometry, both: boolean, size?: BendSize) {
  const pos = source.getAttribute('position');
  const index = source.getIndex()!;
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const face = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (face.some(v => pos.getY(v) > deck + 1e-6 &&
      (both || lateral(pos.getX(v), pos.getZ(v), size) > 0))) continue;
    kept.push(...face);
  }
  const geometry = source.clone();
  geometry.setIndex(kept);
  return geometry;
}

// Use the model's actual curb vertices. A smooth mathematical arc would
// leave slivers of grass between the shoulder and the straight mesh chords.
function curbPoints(source: THREE.BufferGeometry, side: number, size?: BendSize) {
  const pos = source.getAttribute('position');
  const unique = new Map<string, THREE.Vector2>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    if (Math.abs(pos.getY(i) - deck) < 1e-6 && Math.abs(lateral(x, z, size) - side * edge) < 1e-5) {
      unique.set(`${x},${z}`, new THREE.Vector2(x, z));
    }
  }
  // Both X and Z increase along the quarter turn. Reverse the outer strip
  // so its triangles still face up as it extends away from the deck.
  return [...unique.values()].sort((a, b) => side * (a.x + a.y - b.x - b.y));
}

function gravelStrip(source: THREE.BufferGeometry, side: number, size?: BendSize) {
  const points = curbPoints(source, side, size);
  const half = (size ?? 0) / 2;
  const normals = points.map(p => size
    ? new THREE.Vector2(-half - p.x, half - p.y).normalize().multiplyScalar(side)
    : new THREE.Vector2(0, side));
  const divisions = size ? 4 * size : 48;
  const segments = (points.length - 1) * divisions;
  const strip = new THREE.PlaneGeometry(1, 1, segments, 2);
  const position = strip.getAttribute('position');
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const column = i % (segments + 1);
    const t = Math.floor(i / (segments + 1)) / 2;
    const chord = Math.min(Math.floor(column / divisions), points.length - 2);
    const fraction = column / divisions - chord;
    const jitter = Math.sin(i * 35.17) * Math.cos(i * 9.91);
    const width = shoulder + (t === 1 && column !== 0 && column !== segments ? jitter * 0.004 : 0);
    const point = points[chord]!.clone().lerp(points[chord + 1]!, fraction);
    const normal = normals[chord]!.clone().lerp(normals[chord + 1]!, fraction).normalize();
    point.addScaledVector(normal, width * t);
    position.setXYZ(i, point.x, deck + (meadowHeight - deck) * t, point.y);
    const value = 0.84 + 0.26 * jitter;
    colors.push(value, value, value);
  }
  strip.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  strip.computeVertexNormals();
  return strip;
}

export function roadEdgeStudies(template: THREE.Object3D, size?: BendSize) {
  const mesh = template.getObjectByProperty('isMesh', true) as THREE.Mesh;
  const gravel = new THREE.MeshLambertMaterial({ color: 0xb3ada1, vertexColors: true });
  gravel.userData.preserveGroundColor = true;
  const inner = gravelStrip(mesh.geometry, 1, size);
  const outer = gravelStrip(mesh.geometry, -1, size);
  return edgeLabels.map((label, i) => {
    const road = template.clone(true);
    road.name = label;
    if (i === 0) return road;
    const both = i === 1;
    road.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry = withoutPavement(object.geometry, both, size);
    });
    for (const strip of both ? [inner, outer] : [inner]) {
      const verge = new THREE.Mesh(strip, gravel);
      verge.userData.noCreases = true;
      road.add(verge);
    }
    return road;
  });
}

/** On a west-to-east straight, let the original sidewalks start at the gravel
 * width and rise from road level to their full curb height at the paved end. */
export function pavementApproach(template: THREE.Object3D) {
  const approach = template.clone(true);
  approach.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = object.geometry.clone();
    const pos = geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      if (pos.getX(i) > 0) continue;
      const z = pos.getZ(i);
      if (Math.abs(z) > edge + 1e-6) pos.setZ(i, Math.sign(z) * (edge + shoulder));
      if (pos.getY(i) > deck) pos.setY(i, deck);
    }
    // Retain the kit's flat top normals. Recomputing for the 1% grade
    // moves the whole ramp into a different cel band at sunset.
    object.geometry = geometry;
  });
  return approach;
}
