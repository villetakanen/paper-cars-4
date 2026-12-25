import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CityDefinition } from '../city/index.js';
import { createHeightProfile, PAVEMENT_HEIGHT, type HeightProfile } from '../city/profile.js';
import {
  generateScenery, sceneryTreeCanopyBase, sceneryTreeTrunkRadius, type SceneryObject,
} from '../city/scenery.js';
import { TERRAIN_PAINTS, type TerrainPaint } from '../city/terrain.js';
import { disposeObject3DResources } from './dispose.js';
import type { GraphicRole, GraphicStyle } from './graphicStyle.js';

const foliage = [
  [0x58613b, 0x7f8949, 0xa2a45e],
  [0x88473b, 0xb36144, 0xc37949],
  [0x996234, 0xb88642, 0xcb9750],
  [0x334d45, 0x50684c, 0x657a56],
] as const;

const groundDetails = {
  pavement: { stone: 0x87898c, gravel: 0xa3a5a1, shrub: 0x7c8456, wood: 0x8d7465 },
  asphalt: { stone: 0x65717a, gravel: 0x757c80, shrub: 0x757f54, wood: 0x766761 },
  rock: { stone: 0x838182, gravel: 0x8e8682, shrub: 0x777a58, wood: 0x867060 },
  dirt: { stone: 0x887767, gravel: 0xa69177, shrub: 0x867946, wood: 0xa38162 },
  sand: { stone: 0xa1957d, gravel: 0xb9a68c, shrub: 0x8b8b65, wood: 0xa68d70 },
  grass: { stone: 0x747e73, gravel: 0x8f8c79, shrub: 0x617b48, wood: 0x94755b },
} satisfies Record<TerrainPaint, { stone: number; gravel: number; shrub: number; wood: number }>;

const ivory = 0xe7e0d1;
const ink = 0x344351;
const metal = 0x667783;
const trims = [0x4f8984, 0x9b5142, 0x476879, 0x8d754b] as const;

class SceneryBatch {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(part: THREE.BufferGeometry, color: number) {
    const geometry = part.index ? part.toNonIndexed() : part;
    if (geometry !== part) part.dispose();
    const count = geometry.getAttribute('position').count;
    const colors = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3);
    const paint = new THREE.Color(color);
    for (let i = 0; i < count; i++) colors.setXYZ(i, paint.r, paint.g, paint.b);
    geometry.setAttribute('color', colors);
    if (!geometry.hasAttribute('uv')) {
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    this.parts.push(geometry);
  }

  box(x: number, y: number, z: number, width: number, height: number, depth: number, color: number) {
    this.add(new THREE.BoxGeometry(width, height, depth).translate(x, y + height / 2, z), color);
  }

  facet(x: number, y: number, z: number, width: number, height: number, depth: number, yaw: number, color: number) {
    this.add(new THREE.IcosahedronGeometry(1).rotateY(yaw).scale(width / 2, height / 2, depth / 2)
      .translate(x, y, z), color);
  }

  mesh(root: THREE.Group, name: string, role: GraphicRole, edges = false, surface?: 'glass' | 'glow') {
    if (this.parts.length === 0) return;
    const geometry = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    if (!geometry) return;
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, flatShading: true });
    if (surface) material.userData.celSurface = surface;
    if (role === 'ground') material.userData.preserveGroundColor = true;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.userData.graphicRole = role;
    mesh.userData.noHull = !edges;
    mesh.userData.noCreases = !edges;
    mesh.castShadow = role !== 'ground';
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

function tree(root: THREE.Group, object: SceneryObject) {
  const { width, height, depth, variant } = object;
  const bark = new SceneryBatch();
  const crown = new SceneryBatch();
  const palette = foliage[variant % foliage.length]!;
  const trunkRadius = sceneryTreeTrunkRadius(object);
  const evergreen = variant % foliage.length === 3;
  const trunkHeight = height * (evergreen ? 0.82 : 0.72);
  bark.add(new THREE.CylinderGeometry(trunkRadius * 0.59, trunkRadius, trunkHeight, 6)
    .translate(0, trunkHeight / 2, 0), 0x62554d);

  if (evergreen) {
    for (let tier = 0; tier < 3; tier++) {
      const spread = 1 - tier * 0.23;
      const length = height * (0.50 - tier * 0.04);
      const base = sceneryTreeCanopyBase(object) + height * tier * 0.17;
      crown.add(new THREE.ConeGeometry(1, length, 7).rotateY(tier * 0.3)
        .scale(width * spread / 2, 1, depth * spread / 2).translate(0, base + length / 2, 0),
      palette[tier]!);
    }
  } else {
    crown.facet(-width * 0.19, sceneryTreeCanopyBase(object) + height * 0.235, depth * 0.05,
      width * 0.63, height * 0.47, depth * 0.82, 0.2, palette[0]);
    crown.facet(width * 0.20, height * 0.72, -depth * 0.06, width * 0.62, height * 0.49, depth * 0.81, 0.8, palette[1]);
    crown.facet(-width * 0.04, height * 0.79, depth * 0.06, width * 0.68, height * 0.45, depth * 0.66, 0.55, palette[2]);
  }
  bark.mesh(root, 'trunk', 'prop');
  crown.mesh(root, 'canopy', 'foliage', true);
}

// Local +Z is the street elevation. Shallow canopy, dock doors and upper glazing
// make the entrance identifiable from the car as well as from the Builder.
function industrial(root: THREE.Group, width: number, height: number, depth: number,
  warehouse: boolean, variant: number) {
  const walls = new SceneryBatch();
  const details = new SceneryBatch();
  const glazing = new SceneryBatch();
  const lights = new SceneryBatch();
  const roof = height * (warehouse ? 0.80 : 0.89);
  const front = depth / 2;
  const accent = trims[variant % trims.length]!;
  const lip = height * 0.022;
  walls.box(0, 0, 0, width, roof, depth, ivory);
  walls.box(0, 0, 0, width * 1.006, height * 0.13, depth * 1.006, metal);
  walls.box(0, roof, 0, width * 1.025, height * 0.065, depth * 1.025, accent);

  if (warehouse) {
    const lanes = Math.min(3, Math.max(1, Math.round(depth / Math.max(height, 0.01))));
    for (let i = 0; i < lanes; i++) {
      const span = depth * 0.66 / lanes;
      const z = (i + 0.5 - lanes / 2) * depth * 0.82 / lanes;
      walls.box(0, roof + height * 0.065, z, width * 0.88, height * 0.135, span, metal);
      glazing.box(0, roof + height * 0.085, z + span / 2, width * 0.79, height * 0.09, lip, 0x637982);
      details.box(0, height - lip, z, width * 0.92, lip, span * 1.08, ink);
    }
  } else {
    walls.box(width * 0.30, roof, -depth * 0.22, width * 0.19, height * 0.11, depth * 0.21, metal);
    details.box(-width * 0.08, height * 0.65, front + depth * 0.025,
      width * 0.77, height * 0.045, depth * 0.10, accent);
    glazing.box(-width * 0.04, height * 0.72, front, width * 0.52, height * 0.095, lip, 0x687a80);
    for (const x of [-0.20, -0.02, 0.16]) {
      details.box(width * x, height * 0.72, front + lip / 2, lip * 0.62, height * 0.095, lip / 2, ink);
    }
  }

  const bays = warehouse ? Math.max(2, Math.min(5, Math.round(width / (height * 0.8)))) : 1;
  for (let i = 0; i < bays; i++) {
    const pitch = width * (warehouse ? 0.90 : 0.64) / bays;
    const x = (i + 0.5 - bays / 2) * pitch - (warehouse ? 0 : width * 0.12);
    const doorHeight = height * (warehouse ? 0.43 : 0.56);
    const doorBase = height * (warehouse ? 0.11 : 0.02);
    details.box(x, doorBase, front, pitch * 0.76, doorHeight, lip, ink);
    details.box(x, doorBase + lip, front + lip / 2, pitch * 0.66, doorHeight - lip * 2, lip, metal);
    for (let strip = 1; strip < 5; strip++) {
      details.box(x, doorBase + doorHeight * strip / 5, front + lip, pitch * 0.65, lip * 0.34, lip * 0.24, 0x526372);
    }
    lights.box(x, doorBase + doorHeight + height * 0.056, front + lip, pitch * 0.25, height * 0.025, lip, 0xdca772);
  }
  if (!warehouse) {
    details.box(width * 0.31, height * 0.02, front, width * 0.17, height * 0.50, lip, ink);
    glazing.box(width * 0.31, height * 0.25, front + lip / 2, width * 0.13, height * 0.23, lip, 0x75908b);
    details.box(width * 0.31, height * 0.54, front, width * 0.21, height * 0.038, lip * 1.3, accent);
  }
  for (const side of [-1, 1]) {
    const panels = warehouse ? 5 : 2;
    for (let i = 0; i < panels; i++) {
      const z = (i + 0.5 - panels / 2) * depth / panels;
      details.box(side * width / 2, height * 0.13, z, lip * 0.65, roof - height * 0.15, lip, 0xbab9ad);
    }
    glazing.box(side * width / 2, roof * 0.69, -depth * 0.12,
      lip, height * 0.10, depth * 0.60, 0x748588);
  }
  walls.mesh(root, 'walls-and-roof', 'structure', true);
  details.mesh(root, 'doors-and-cladding', 'structure');
  glazing.mesh(root, 'industrial-glazing', 'structure', false, 'glass');
  lights.mesh(root, 'dock-lamps', 'structure', false, 'glow');
}

function gravelPatch(root: THREE.Group, object: SceneryObject, width: number, depth: number,
  profile: HeightProfile, cellSize: number, color: number, variant: number) {
  const batch = new SceneryBatch();
  const points: number[] = [];
  const uvs: number[] = [];
  const cos = Math.cos(object.yaw), sin = Math.sin(object.yaw);
  const sides = 10;
  const lift = Math.min(width, depth) * 0.006;
  const phase = variant * 0.37;

  const vertex = (i: number, ring: number): THREE.Vector3 => {
    const angle = 2 * Math.PI * i / sides;
    const radius = ring * (0.86 + 0.11 * Math.sin(3 * angle + phase));
    const x = width * radius * Math.cos(angle) / 2;
    const z = depth * radius * Math.sin(angle) / 2;
    const worldX = object.x + x * cos + z * sin;
    const worldZ = object.z - x * sin + z * cos;
    const material = profile.surfaceContours.materialAt(worldX / cellSize, worldZ / cellSize);
    const y = profile.terrainOffset(worldX, worldZ) + (material === 'pavement' ? PAVEMENT_HEIGHT : 0);
    return new THREE.Vector3(x, y - object.y + lift, z);
  };
  function face(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    points.push(...a, ...b, ...c);
    uvs.push(0, 0, 0, 0, 0, 0);
  }
  const center = vertex(0, 0);
  for (let i = 0; i < sides; i++) {
    const a = vertex(i, 0.52), b = vertex(i + 1, 0.52);
    const c = vertex(i, 1), d = vertex(i + 1, 1);
    face(center, b, a);
    face(a, d, c);
    face(a, b, d);
  }
  const geometry = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    .setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  batch.add(geometry, color);
  batch.mesh(root, 'gravel-shape', 'ground');
}

function dressing(root: THREE.Group, object: SceneryObject, width: number, depth: number,
  profile: () => HeightProfile, cellSize: number) {
  const { kind, variant, height } = object;
  const colors = groundDetails[TERRAIN_PAINTS[variant % TERRAIN_PAINTS.length]!];
  const phase = Math.floor(variant / TERRAIN_PAINTS.length);
  const batch = new SceneryBatch();

  if (kind === 'gravel') {
    gravelPatch(root, object, width, depth, profile(), cellSize, colors.gravel, phase);
    return;
  }
  if (kind === 'rock') {
    batch.facet(0, height * 0.38, 0, width, height * 1.24, depth, 0.6 + phase, colors.stone);
  } else if (kind === 'shrub') {
    batch.facet(-width * 0.18, height * 0.39, 0, width * 0.63, height * 0.85, depth, 0.2 + phase, colors.shrub);
    batch.facet(width * 0.20, height * 0.55, 0, width * 0.67, height * 0.92, depth * 0.82, 0.7, colors.shrub);
  } else if (kind === 'crate') {
    const board = Math.min(width, depth) * 0.062;
    batch.box(0, 0, 0, width, height, depth, colors.wood);
    for (const x of [-width * 0.37, width * 0.37]) {
      batch.box(x, 0, 0, board, height * 1.015, depth * 1.015, 0x665a50);
    }
    batch.box(0, height * 0.28, 0, width * 1.008, board, depth * 1.008, 0x786759);
  } else if (kind === 'fence') {
    const post = Math.min(depth, width * 0.078);
    for (const x of [-0.44, 0, 0.44]) {
      batch.box(width * x, 0, 0, post, height, depth, metal);
    }
    for (const y of [0.24, 0.66]) {
      batch.box(0, height * y, 0, width, height * 0.14, depth * 0.54, colors.wood);
    }
  }
  batch.mesh(root, kind, kind === 'shrub' ? 'foliage' : 'prop', kind !== 'fence');
}

/** The returned group owns its meshes. Both committed and hypothetical cities use the same generator. */
export function createPaintedScenery(city: CityDefinition, objects = generateScenery(city)): THREE.Group {
  const group = new THREE.Group();
  group.name = 'painted-scenery';
  let heightProfile: HeightProfile | undefined;
  const profile = () => heightProfile ??= createHeightProfile(city);
  for (const object of objects) {
    const root = new THREE.Group();
    root.name = `painted-${object.kind}`;
    root.position.set(object.x, object.y, object.z);
    root.rotation.y = object.yaw;
    // The generator supplies world-axis extents. Quarter-turned frontages
    // exchange those extents in local space before applying their rotation.
    const sideOn = Math.abs(Math.sin(object.yaw)) > Math.abs(Math.cos(object.yaw));
    const [width, depth] = sideOn ? [object.depth, object.width] : [object.width, object.depth];
    if (object.kind === 'tree') tree(root, object);
    else if (object.kind === 'workshop' || object.kind === 'warehouse') {
      industrial(root, width, object.height, depth, object.kind === 'warehouse', object.variant);
    } else dressing(root, object, width, depth, profile, city.cellSize);
    group.add(root);
  }
  return group;
}

/** Preserve the paint surfaces for race cutaways before adding noninteractive ink. */
export function stylePaintedScenery(group: THREE.Group, style: GraphicStyle) {
  const buildings: { root: THREE.Object3D; surfaces: THREE.Mesh[] }[] = [];
  for (const root of group.children) {
    const surfaces: THREE.Mesh[] = [];
    for (const child of root.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const role = child.userData.graphicRole as GraphicRole;
      const { material, geometry } = child;
      style.style(child, role);
      if (child.material !== material) (material as THREE.Material).dispose();
      if (child.geometry !== geometry) geometry.dispose();
      if (role === 'ground') child.castShadow = false;
      surfaces.push(child);
    }
    if (root.name === 'painted-workshop' || root.name === 'painted-warehouse') {
      buildings.push({ root, surfaces });
    }
  }
  return buildings;
}

/** The stage owns the shared ink materials. The mesh buffers remain exclusive to this group. */
export function disposePaintedScenery(group: THREE.Group): void {
  const sharedInk = new Set<THREE.Material>();
  group.traverse(object => {
    if ((object.name === 'graphic-hull' || object.name === 'graphic-creases') &&
        (object instanceof THREE.Mesh || object instanceof THREE.LineSegments)) {
      for (const material of [object.material].flat()) sharedInk.add(material);
    }
  });
  disposeObject3DResources([group], sharedInk);
}
