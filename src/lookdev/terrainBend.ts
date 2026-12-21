import * as THREE from 'three';
import type { PlacedRoadBlock } from '../city/grid.js';
import { createHeightProfile } from '../city/profile.js';
import { worldUnits } from '../city/scale.js';
import type { TerrainTile } from '../city/terrain.js';

export const terrainBendId = 'terrain-bend';
export const bendCameraLabels = ['Low chase', 'Elevated chase', 'Builder height'] as const;

export function makeTerrainBend() {
  const corner: PlacedRoadBlock = {
    pieceId: 'pavement-road-corner-large', x: 0, z: 0, rotation: 0, elevation: 6,
  };
  const entry: PlacedRoadBlock[] = [2, 3, 4].map(z => ({
    pieceId: 'pavement-road', x: 1, z, rotation: 0, elevation: z + 4,
    slope: { uphill: 'south', highElevation: z + 5 },
  }));
  const exit: PlacedRoadBlock[] = [-1, -2, -3, -4, -5, -6].map(x => ({
    pieceId: 'pavement-road', x, z: 0, rotation: 90, elevation: x + 6,
    slope: { uphill: 'east', highElevation: x + 7 },
  }));
  const terrain: TerrainTile[] = [...entry, ...exit].map(({ x, z, elevation = 0 }) => ({
    x, z,
    corners: {
      northwest: elevation, northeast: elevation + Number(x < 0),
      southeast: elevation + 1, southwest: elevation + Number(x > 0),
    },
  }));
  const flat = (x: number, z: number, elevation: number, paved = false) => {
    terrain.push({
      x, z,
      corners: { northwest: elevation, northeast: elevation, southeast: elevation, southwest: elevation },
      ...(paved ? { paint: 'pavement' } : {}),
    });
  };
  for (const x of [0, 1]) for (const z of [0, 1]) flat(x, z, 6);
  // A continuous high shoulder wraps around the outside of the left turn.
  // Paving at the foot of the outgoing hill explains the short engineered cut.
  for (const [x, elevation] of [[-5, 4], [-4, 5], [-3, 7], [-2, 8], [-1, 10], [0, 12], [1, 14]] as const) {
    flat(x, -1, elevation, x === -3 || x === -2);
    flat(x, -2, elevation - 1);
    flat(x, -3, elevation - 2);
  }
  for (const [z, elevation] of [[-3, 10], [-2, 12], [-1, 14], [0, 15], [1, 17], [2, 17], [3, 15], [4, 13]] as const) {
    flat(2, z, elevation);
    flat(3, z, Math.min(20, elevation + 1));
    flat(4, z, elevation - 2);
    flat(5, z, elevation - 4);
  }
  // An uneven foothill sits below the guardrail and gives the high shelf depth.
  for (const [x, z, elevation] of [[-3, 1, 2], [-2, 1, 1], [-1, 1, 1], [-2, 2, 1], [-1, 2, 2], [-1, 3, 1], [0, 4, 2]] as const) {
    flat(x, z, elevation);
  }

  const city = { blocks: [corner, ...entry, ...exit], cellSize: 1, terrain };
  const profile = createHeightProfile(city);
  const position = { x: 1.03, z: 1.85 };
  const carY = profile.offset(position.x, position.z);
  // The car model faces -Z, so a descending approach pitches its nose down.
  const pitch = Math.atan2(profile.offset(position.x, position.z - 0.1) - profile.offset(position.x, position.z + 0.1), 0.2);
  return { city, profile, position, carY, pitch };
}

type TerrainBend = ReturnType<typeof makeTerrainBend>;
type RunPoint = readonly [x: number, z: number];

function ribbonGeometry(vertices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function bendPoint(radius: number, angle: number): RunPoint {
  return [-0.5 + radius * Math.cos(angle), 1.5 - radius * Math.sin(angle)];
}

export function createBendMarkings({ profile }: TerrainBend): THREE.Group {
  const group = new THREE.Group();
  const paint = (color: number, brightness: number) => {
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(brightness),
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    material.userData.preserveGroundColor = true;
    return material;
  };
  const white = paint(0xfaf7ef, 1.8);
  const red = paint(0xd94a3e, 1.8);
  const lineVertices: number[] = [];
  const redVertices: number[] = [];
  const whiteVertices: number[] = [];
  const steps = 36;
  const straight = (length: number, point: (fraction: number) => RunPoint): RunPoint[] => {
    const count = Math.ceil(length / 0.1);
    return Array.from({ length: count }, (_, index) => point((index + 1) / count));
  };

  function strip(inner: RunPoint[], outer: RunPoint[], index: number, vertices: number[]) {
    const lift = ([x, z]: RunPoint) => [x, profile.offset(x, z) + 0.006, z];
    const a = lift(inner[index - 1]!);
    const b = lift(outer[index - 1]!);
    const c = lift(inner[index]!);
    const d = lift(outer[index]!);
    vertices.push(...a, ...d, ...c, ...a, ...b, ...d);
  }

  // The straight approaches meet the catalog arc tangentially.
  function linePath(radius: number): RunPoint[] {
    return [
      [radius - 0.5, 4.45],
      ...straight(2.95, f => [radius - 0.5, 4.45 - 2.95 * f]),
      ...Array.from({ length: steps }, (_, i) => bendPoint(radius, Math.PI * (i + 1) / (steps * 2))),
      ...straight(5.95, f => [-0.5 - 5.95 * f, 1.5 - radius]),
    ];
  }
  for (const radius of [1.32, 1.72]) {
    const halfWidth = worldUnits(0.11);
    const inner = linePath(radius - halfWidth);
    const outer = linePath(radius + halfWidth);
    for (let i = 1; i < inner.length; i++) strip(inner, outer, i, lineVertices);
  }

  // Narrow, alternating kerb paint follows the inside of the arc beside the edge line.
  const kerbPath = (radius: number) =>
    Array.from({ length: steps + 1 }, (_, i) => bendPoint(radius, Math.PI * i / (steps * 2)));
  const inner = kerbPath(1.251);
  const outer = kerbPath(1.307);
  for (let i = 1; i <= steps; i++) {
    strip(inner, outer, i, Math.floor((i - 1) / 3) % 2 === 0 ? redVertices : whiteVertices);
  }

  group.add(new THREE.Mesh(ribbonGeometry(lineVertices), white),
    new THREE.Mesh(ribbonGeometry(redVertices), red),
    new THREE.Mesh(ribbonGeometry(whiteVertices), white));
  return group;
}

export function createBendDressing({ profile }: TerrainBend): THREE.Group {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xbfcbd7, side: THREE.DoubleSide });
  const silver = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xe4efff).multiplyScalar(2.3), side: THREE.DoubleSide,
    emissive: 0x889bb9, emissiveIntensity: 0.15,
  });
  const enamel = new THREE.MeshStandardMaterial({ color: 0xf6e6c6, roughness: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x151d27, roughness: 0.93 });
  const reflector = new THREE.MeshStandardMaterial({ color: 0xec7c40, emissive: 0x823215, emissiveIntensity: 0.32 });
  const post = new THREE.BoxGeometry(worldUnits(0.18), 1, worldUnits(0.23));

  function addPost(material: THREE.Material, x: number, y: number, z: number, top: number, yaw = 0) {
    const mesh = new THREE.Mesh(post, material);
    mesh.rotation.y = yaw;
    mesh.position.set(x, (y + top) / 2, z);
    mesh.scale.y = top - y;
    group.add(mesh);
  }

  function buildRail(path: RunPoint[]) {
    const face: number[] = [];
    const lip: number[] = [];
    // The shallow upper fold catches sky light across the full run.
    const section = [[-0.06, 0.18], [0.16, 0.12], [0.12, 0.04],
      [0.06, 0], [0.14, -0.07], [0.05, -0.15]] as const;
    const run = path.map(([x, z], i) => {
      const [px, pz] = path[Math.max(0, i - 1)]!;
      const [nx, nz] = path[Math.min(path.length - 1, i + 1)]!;
      const normal = new THREE.Vector2(pz - nz, nx - px).normalize();
      const y = profile.terrainOffset(x - 0.023 * normal.x, z - 0.023 * normal.y);
      const top = profile.offset(x + 0.105 * normal.x, z + 0.105 * normal.y) + worldUnits(0.7);
      const postOffset = worldUnits(0.04);
      addPost(steel, x - postOffset * normal.x, y, z - postOffset * normal.y,
        top + worldUnits(0.09), Math.atan2(normal.x, normal.y));
      return section.map(([width, height]) => [
        x + worldUnits(width) * normal.x, top + worldUnits(height), z + worldUnits(width) * normal.y,
      ]);
    });
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1]!;
      const b = run[i]!;
      for (let j = 1; j < section.length; j++) {
        const vertices = j <= 2 ? lip : face;
        vertices.push(...a[j - 1]!, ...b[j]!, ...b[j - 1]!, ...a[j - 1]!, ...a[j]!, ...b[j]!);
      }
    }
    for (const [vertices, material] of [[lip, silver], [face, steel]] as const) {
      const mesh = new THREE.Mesh(ribbonGeometry(vertices), material);
      mesh.userData.noHull = true;
      mesh.userData.noCreases = true;
      group.add(mesh);
    }
  }

  const rail: RunPoint[] = [[0.68, 3.45], [0.68, 3.15], [0.68, 2.85], [0.68, 2.55], [0.68, 2.25], [0.68, 1.95], [0.68, 1.65]];
  for (let i = 0; i <= 7; i++) {
    // The catalog corner's inner arc is centred just diagonally inside the drop.
    const angle = Math.PI * i / 14;
    rail.push([-0.5 + 1.18 * Math.cos(angle), 1.5 - 1.18 * Math.sin(angle)]);
  }
  rail.push([-0.8, 0.33], [-1.1, 0.33], [-1.4, 0.33], [-1.7, 0.33], [-2, 0.33]);
  buildRail(rail);

  const board = new THREE.BoxGeometry(worldUnits(1.65), worldUnits(1.05), worldUnits(0.1));
  const arrow = new THREE.Shape();
  arrow.moveTo(worldUnits(-0.60), 0);
  arrow.lineTo(worldUnits(-0.13), worldUnits(0.39));
  arrow.lineTo(worldUnits(0.41), worldUnits(0.39));
  arrow.lineTo(worldUnits(-0.05), 0);
  arrow.lineTo(worldUnits(0.41), worldUnits(-0.39));
  arrow.lineTo(worldUnits(-0.13), worldUnits(-0.39));
  arrow.closePath();
  const symbol = new THREE.ShapeGeometry(arrow);
  const stud = new THREE.BoxGeometry(worldUnits(0.06), worldUnits(0.06), worldUnits(0.025));
  for (const [x, z, yaw] of [
    [1.46, 1.55, -0.32], [1.30, 0.63, -0.48], [0.83, 0.08, -0.65],
    [0.35, -0.23, -0.8], [-0.25, -0.37, -0.88], [-0.94, -0.37, -0.88],
  ] as const) {
    const y = profile.terrainOffset(x, z);
    const supportOffset = worldUnits(0.14);
    const signCentreY = y + worldUnits(1.85);
    addPost(dark, x - supportOffset * Math.sin(yaw), y, z - supportOffset * Math.cos(yaw),
      signCentreY + worldUnits(0.24), yaw);
    const sign = new THREE.Mesh(board, enamel);
    sign.position.set(x, signCentreY, z);
    sign.rotation.y = yaw;
    const chevron = new THREE.Mesh(symbol, dark);
    chevron.position.z = worldUnits(0.052);
    sign.add(chevron);
    for (const offset of [-0.69, 0.69]) {
      const bolt = new THREE.Mesh(stud, reflector);
      bolt.position.set(worldUnits(offset), 0, worldUnits(0.055));
      sign.add(bolt);
    }
    group.add(sign);
  }
  return group;
}


export function createBendPine(seed: number): THREE.Group {
  const tree = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.023, 0.44, 5),
    new THREE.MeshStandardMaterial({ color: 0x554439 }));
  trunk.position.y = 0.22;
  tree.add(trunk);

  // Stagger the branch tips around a narrow, overlapping crown.
  const sides = 10;
  const vertices: number[] = [];
  for (const [layer, height, radius, depth] of [
    [0, 0.18, 0.176, 0.32], [1, 0.30, 0.143, 0.28], [2, 0.41, 0.103, 0.25],
    [3, 0.51, 0.064, 0.225],
  ] as const) {
    const ring = Array.from({ length: sides }, (_, index) => {
      const angle = 2 * Math.PI * index / sides + layer * 0.51;
      const branch = index % 2 === 0;
      const asymmetry = Math.sin(index * 3.2 + layer * 2.8 + seed);
      const width = radius * ((branch ? 1 : 0.62) + 0.12 * asymmetry);
      return [width * Math.cos(angle), height + (branch ? 0 : 0.045) + 0.023 * asymmetry,
        width * Math.sin(angle)];
    });
    const apex = [0.025 * Math.sin(seed + layer), height + depth, 0.016 * Math.cos(seed + layer)];
    const underside = [0, height - 0.015, 0];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      vertices.push(...apex, ...b, ...a, ...underside, ...a, ...b);
    }
  }
  tree.add(new THREE.Mesh(ribbonGeometry(vertices), new THREE.MeshStandardMaterial({ color: 0x284536 })));
  return tree;
}
