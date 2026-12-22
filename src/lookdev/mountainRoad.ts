import * as THREE from 'three';
import { createHeightProfile, type CliffSegment } from '../city/profile.js';
import { addTerrainCliffs } from '../render/terrainCliffs.js';
import { indexRoads } from '../render/terrainRoadIndex.js';

export const slopeAsset = 'assets/kenney/city-kit-roads/road-slant-curve.glb';
export const mountainCameras = ['Valley', 'Overhead', 'Climb', 'Rock cutting', 'Descent', 'Reverse bend'];

export function mountainRoad(straight: THREE.Object3D, slope: THREE.Object3D, curve: THREE.Object3D) {
  const road = new THREE.Group();
  function place(model: THREE.Object3D, x: number, y: number, z: number, yaw = 0) {
    const piece = model.clone(true);
    piece.position.set(x, y, z);
    piece.rotation.y = yaw;
    if (model === slope) piece.scale.x = 2; // Keep the 8 m rise, spread it over 64 m.
    road.add(piece);
  }
  place(straight, -5.5, 0, -0.5);
  place(slope, -3, 0, -0.5);
  place(curve, 0, 0.5, 0);
  place(slope, 0.5, 0, 3, Math.PI / 2);
  place(straight, 0.5, 0, 5.5, Math.PI / 2);
  return road;
}

// Match the twelve straight chords of the GLB, including the exposed inner edge.
export function mountainBank(grass: THREE.Material) {
  const bank = new THREE.Group();
  const cutWalls: CliffSegment[] = [];
  const top: number[] = [];
  const crest = [0.71, 0.94, 1.03, 1.22, 1.28, 1.21, 1.34, 1.26, 1.05, 0.95, 0.95, 0.95, 0.76];
  function point(i: number, radius: number, y: number) {
    const angle = i * Math.PI / 24;
    return new THREE.Vector3(-1 + radius * Math.sin(angle), y, 1 - radius * Math.cos(angle));
  }
  function face(a: THREE.Vector3, b: THREE.Vector3, low: number, paved = false) {
    cutWalls.push({ x1: a.x, z1: a.z, x2: b.x, z2: b.z, a1: low, a2: low,
      b1: a.y, b2: b.y, cellX: paved ? 1 : 0, cellZ: 0 });
  }
  function strip(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
    for (const p of [a, b, c, c, b, d]) top.push(p.x, p.y, p.z);
  }
  for (let i = 0; i < 12; i++) {
    const a = point(i, 2, crest[i]!);
    const b = point(i + 1, 2, crest[i + 1]!);
    const c = point(i, 2.6, a.y + 0.12);
    const d = point(i + 1, 2.6, b.y + 0.12);
    face(a, b, 0, i >= 8);
    face(point(i + 1, 1, 0.5), point(i, 1, 0.5), 0);
    strip(a, b, c, d);
    const e = point(i, 3.8, 0);
    const f = point(i + 1, 3.8, 0);
    strip(c, d, e, f);
  }
  // Fade the ridge into the meadow along both approaches.
  for (const west of [true, false]) {
    const sections = [
      [0, crest[west ? 0 : 12]!, 0.6, 1.8],
      [0.72, 0.68, 0.85, 2.15],
      [1.46, 0.54, 0.58, 1.84],
      [2.28, 0.31, 0.43, 1.4],
      [3.1, 0.16, 0.32, 1.08],
      [4, 0, 0.18, 0.6],
    ] as const;
    const rows = sections.map(([distance, height, width, foot]) => {
      const along = (offset: number, y: number) => west
        ? new THREE.Vector3(-1 - distance, y, -1 - offset)
        : new THREE.Vector3(1 + offset, y, 1 + distance);
      return [along(0, height), along(width, distance === 0 ? height + 0.12 : height * 1.12), along(foot, 0)] as const;
    });
    if (west) rows.reverse();
    for (let i = 1; i < rows.length; i++) {
      const [a, c, e] = rows[i - 1]!;
      const [b, d, f] = rows[i]!;
      face(a, b, 0, !west && i <= 2);
      strip(a, b, c, d);
      strip(c, d, e, f);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
  geometry.computeVertexNormals();
  const turf = new THREE.Mesh(geometry, grass);
  turf.receiveShadow = true;
  bank.add(turf);
  // Paved segments select the same concrete panels as the Builder.
  const city = { blocks: [], cellSize: 1 };
  const corners = { northwest: 0, northeast: 0, southwest: 0, southeast: 0 };
  addTerrainCliffs(bank, { ...city, terrain: [{ x: 1, z: 0, corners, paint: 'pavement' }] },
    { ...createHeightProfile(city), cutWalls }, indexRoads([]));
  return bank;
}
