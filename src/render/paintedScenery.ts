import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CityDefinition } from '../city/index.js';
import { createHeightProfile, PAVEMENT_HEIGHT, type HeightProfile } from '../city/profile.js';
import {
  generateScenery, type SceneryObject,
} from '../city/scenery.js';
import { TERRAIN_PAINTS, type TerrainPaint } from '../city/terrain.js';
import { disposeObject3DResources } from './dispose.js';
import type { GraphicRole, GraphicStyle } from './graphicStyle.js';
import { populateIndustrial } from './paintedIndustrial.js';
import { populateWoodland, type WoodlandTemplates } from './paintedWoodland.js';

const groundDetails = {
  pavement: { stone: 0x87898c, gravel: 0xa3a5a1, shrub: 0x7c8456, wood: 0x8d7465 },
  asphalt: { stone: 0x65717a, gravel: 0x757c80, shrub: 0x757f54, wood: 0x766761 },
  rock: { stone: 0x838182, gravel: 0x8e8682, shrub: 0x777a58, wood: 0x867060 },
  dirt: { stone: 0x887767, gravel: 0xa69177, shrub: 0x867946, wood: 0xa38162 },
  sand: { stone: 0xa1957d, gravel: 0xb9a68c, shrub: 0x8b8b65, wood: 0xa68d70 },
  grass: { stone: 0x747e73, gravel: 0x8f8c79, shrub: 0x617b48, wood: 0x94755b },
} satisfies Record<TerrainPaint, { stone: number; gravel: number; shrub: number; wood: number }>;

const metal = 0x667783;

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

  mesh(root: THREE.Group, name: string, role: GraphicRole, edges = false) {
    if (this.parts.length === 0) return;
    const geometry = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    if (!geometry) return;
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, flatShading: true });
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
  if (kind === 'crate') {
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
  batch.mesh(root, kind, 'prop', kind !== 'fence');
}

/** Both committed and hypothetical cities use the same generator. Woodland instances borrow scene templates. */
export function createPaintedScenery(
  city: CityDefinition, objects = generateScenery(city), woodlandTemplates?: WoodlandTemplates,
): THREE.Group {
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
    if (object.kind === 'tree' || object.kind === 'shrub' || object.kind === 'rock') {
      populateWoodland(root, object, woodlandTemplates);
    } else if (object.kind === 'workshop' || object.kind === 'warehouse') {
      populateIndustrial(root, object, width, depth, city.cellSize);
    } else dressing(root, object, width, depth, profile, city.cellSize);
    if (root.children.length) group.add(root);
  }
  return group;
}

/** Preserve the paint surfaces for race cutaways before adding noninteractive ink. */
export function stylePaintedScenery(group: THREE.Group, style: GraphicStyle) {
  const buildings: { root: THREE.Object3D; surfaces: THREE.Mesh[] }[] = [];
  for (const root of group.children) {
    if (root.userData.woodlandTemplate) continue;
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
  const owned = group.children.filter(root => !root.userData.woodlandTemplate);
  disposeObject3DResources(owned, sharedInk);
}
