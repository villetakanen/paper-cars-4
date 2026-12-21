import * as THREE from 'three';
import { getRoadBlockPiece } from '../city/catalog.js';
import { groundContainsPoint } from '../city/footprints.js';
import { gridCoordKey, type GridCoord } from '../city/grid.js';
import type { CityDefinition } from '../city/markers.js';
import { PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from '../city/profile.js';
import type { IndexedRoadPolygon, indexRoads } from './terrainRoadIndex.js';

type Cliff = HeightProfile['cliffs'][number];
type TerrainCity = Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>;
type Point = readonly [x: number, y: number, z: number];
type FacePoint = (along: number, height: number, recess?: number) => Point;

const SLATE = [0x495770, 0x56647b, 0x414d64, 0x303b50, 0x647189] as const;
const FISSURES = [0x222c40, 0x29354a, 0x364259] as const;
const CONCRETE = [0x808a9a, 0x8c95a3, 0x97a0aa] as const;
const EPSILON = 1e-8;

class FaceBatch {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  private readonly palette = new Map<number, THREE.Color>();

  quad(a: Point, b: Point, c: Point, d: Point, color: number, flip: boolean, returnColor = color): void {
    this.triangle(a, b, d, color, flip);
    this.triangle(b, c, d, returnColor, flip);
  }

  private triangle(a: Point, b: Point, c: Point, color: number, flip: boolean): void {
    if (samePoint(a, b) || samePoint(b, c) || samePoint(a, c)) return;
    this.positions.push(...a, ...(flip ? c : b), ...(flip ? b : c));
    let rgb = this.palette.get(color);
    if (!rgb) {
      rgb = new THREE.Color(color);
      this.palette.set(color, rgb);
    }
    const { r, g, b: blue } = rgb;
    this.colors.push(r, g, blue, r, g, blue, r, g, blue);
  }
}

function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a[0] - b[0]) < EPSILON && Math.abs(a[1] - b[1]) < EPSILON && Math.abs(a[2] - b[2]) < EPSILON;
}

function variation(x: number, z: number, band: number): number {
  const noise = Math.sin(x * 127.1 + z * 311.7 + band * 74.7) * 43758.5453;
  return noise - Math.floor(noise);
}

function band(
  batch: FaceBatch, at: FacePoint, flip: boolean,
  low: number, high: number, color: number, lowRecess = 0, highRecess = lowRecess,
  start = 0, end = 1,
): void {
  batch.quad(
    at(start, low, lowRecess), at(end, low, lowRecess),
    at(end, high, highRecess), at(start, high, highRecess),
    color, flip,
  );
}

function addRock(
  rock: FaceBatch, soil: FaceBatch, at: FacePoint, flip: boolean, seedX: number, seedZ: number,
): void {
  const noise = (i: number) => variation(seedX, seedZ, i);
  const bankLean = (noise(2) - 0.42) * 0.36;
  const fissures = [0.28, 0.72].map((center, i) => {
    const seed = 10 + i * 10;
    return {
      center: center + (noise(seed) - 0.5) * 0.11,
      lean: bankLean + (noise(seed + 1) - 0.5) * 0.20,
      widestAt: 0.22 + noise(seed + 2) * 0.56,
      width: 0.027 + noise(seed + 3) * 0.048,
      span: 0.27 + noise(seed + 4) * 0.37,
    };
  });
  const heights = [0, 0.17 + noise(4) * 0.12, 0.41 + noise(5) * 0.16, 0.68 + noise(6) * 0.11, 0.925, 0.972, 1];
  // Join adjoining rock panels at the same subdivisions while the interior varies.
  const edgeHeights = [0, 0.23, 0.49, 0.735, 0.925, 0.972, 1];
  const rows = heights.map((height, row) => {
    const perimeter = row === 0 || row === heights.length - 1;
    const inner = fissures.flatMap((fissure, i) => {
      const seed = 30 + row * 8 + i * 4;
      const center = fissure.center + (height - 0.5) * fissure.lean + (noise(seed) - 0.5) * 0.055;
      const width = 0.003 + fissure.width * Math.max(0, 1 - Math.abs(height - fissure.widestAt) / fissure.span);
      const faceHeight = perimeter ? height : height + (noise(seed + 1) - 0.5) * (row > 3 ? 0.026 : 0.09);
      const lip = perimeter ? 0 : 0.009 + noise(seed + 2) * 0.022;
      const recess = perimeter ? 0 : lip + 0.026 + noise(seed + 3) * 0.065;
      const left = at(center - width, faceHeight, i === 0 ? lip : recess);
      const right = at(center + width, faceHeight, i === 0 ? recess : lip);
      return [left, right];
    });
    return [at(0, edgeHeights[row]!), ...inner, at(1, edgeHeights[row]!)];
  });
  const firstSlab = Math.floor(noise(3) * SLATE.length);

  for (let row = 0; row < rows.length - 1; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      const current = rows[row]!;
      const upper = rows[row + 1]!;
      const fracture = col === 1 || col === 3;
      const stone = SLATE[(firstSlab + col + Number(noise(102 + row * 5 + col) < 0.34)) % SLATE.length]!;
      const cleft = FISSURES[Math.floor(noise(131 + row * 5 + col) * FISSURES.length)]!;
      const splitPlane = row < 4 && !fracture && noise(161 + row * 5 + col) < 0.35;
      const batch = row < 4 ? rock : soil;
      const hue = row === 5 ? (col === 2 || col === 4 ? 0x527150 : 0x3c5946)
        : row === 4 ? (fracture ? 0x464747 : 0x60594e) : fracture ? cleft : stone;
      batch.quad(
        current[col]!, current[col + 1]!, upper[col + 1]!, upper[col]!,
        hue, flip, splitPlane ? SLATE[(firstSlab + col + 2) % SLATE.length]! : hue,
      );
    }
  }
}

function addRetainingWall(walls: FaceBatch, at: FacePoint, flip: boolean, length: number, cellSize: number): void {
  const panels = Math.max(1, Math.round(length / (0.46 * cellSize)));
  const gap = Math.min(0.022, 0.006 * cellSize / length);

  for (let i = 0; i < panels; i += 1) {
    const start = i / panels;
    const end = (i + 1) / panels;
    const panelColor = CONCRETE[i % CONCRETE.length]!;
    const jointColor = 0x445165;
    for (const [left, right, color] of [
      [start, start + gap, jointColor],
      [start + gap, end - gap, panelColor],
      [end - gap, end, jointColor],
    ] as const) {
      band(walls, at, flip, 0, 0.08, 0x515e71, 0, 0, left, right);
      band(walls, at, flip, 0.08, 0.115, 0x788494, 0, 0.024, left, right);
      band(walls, at, flip, 0.115, 0.135, 0x5c697d, 0.024, 0.045, left, right);
      band(walls, at, flip, 0.135, 0.902, color, 0.045, 0.045, left, right);
      band(walls, at, flip, 0.902, 0.937, 0x586579, 0.045, 0, left, right);
      band(walls, at, flip, 0.937, 0.982, 0xadb4bd, 0, 0, left, right);
      band(walls, at, flip, 0.982, 1, 0xc3c8cc, 0, 0, left, right);
    }
  }
}

function cliffMesh(name: string, batch: FaceBatch, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  return mesh;
}

export function addTerrainCliffs(
  group: THREE.Group, city: TerrainCity, profile: HeightProfile, roadCells: ReturnType<typeof indexRoads>,
): void {
  if (!profile.cliffs.length) return;
  const { blocks, cellSize, terrain = [] } = city;
  const paved = new Set(terrain.filter(({ paint }) => paint === 'pavement').map(gridCoordKey));
  const buildings = new Set<string>();
  for (const block of blocks) {
    if (getRoadBlockPiece(block.pieceId)?.category === 'building') buildings.add(gridCoordKey(block));
  }

  const targeting = new FaceBatch();
  const rock = new FaceBatch();
  const soil = new FaceBatch();
  const walls = new FaceBatch();

  function append(cliff: Cliff, start: number, end: number, aHigh: boolean): void {
    const east = cliff.x1 === cliff.x2;
    const highCell = { x: cliff.cellX + Number(!aHigh && east), z: cliff.cellZ + Number(!aHigh && !east) };
    const highKey = gridCoordKey(highCell);
    const highStart = aHigh ? cliff.a1 : cliff.b1;
    const highEnd = aHigh ? cliff.a2 : cliff.b2;
    const lowStart = aHigh ? cliff.b1 : cliff.a1;
    const lowEnd = aHigh ? cliff.b2 : cliff.a2;
    const inward = aHigh ? -1 : 1;
    const flip = aHigh === east;
    const lerp = THREE.MathUtils.lerp;
    const length = Math.hypot(cliff.x2 - cliff.x1, cliff.z2 - cliff.z1) * (end - start);
    const point: FacePoint = (along, height, recess = 0) => {
      const t = lerp(start, end, along);
      const low = lerp(lowStart, lowEnd, t);
      const high = lerp(highStart, highEnd, t);
      const depth = Math.min(recess * cellSize, length * Math.min(along, 1 - along) * 0.4,
        Math.max(0, high - low) * Math.min(height, 1 - height) * 0.48);
      return [
        lerp(cliff.x1, cliff.x2, t) + (east ? inward * depth : 0),
        lerp(low, high, height),
        lerp(cliff.z1, cliff.z2, t) + (east ? 0 : inward * depth),
      ];
    };

    // The full authored cliff face is the only raycast target. Rendered detail occupies
    // the bank side and vanishes at the ends, so joined corners share the same world edge.
    band(targeting, point, flip, 0, 1, 0);
    if (paved.has(highKey) || buildings.has(highKey) ||
      supportsRoad(roadCells.get(highKey)?.clips ?? [], point, highCell, cellSize)) {
      addRetainingWall(walls, point, flip, length, cellSize);
    } else {
      const [x, , z] = point(0, 0);
      addRock(rock, soil, point, flip, x / cellSize, z / cellSize);
    }
  }

  for (const cliff of profile.cliffs) {
    const from = cliff.a1 - cliff.b1;
    const to = cliff.a2 - cliff.b2;
    if (from * to < 0) {
      const crossing = from / (from - to);
      append(cliff, 0, crossing, from > 0);
      append(cliff, crossing, 1, to > 0);
    } else {
      append(cliff, 0, 1, from + to > 0);
    }
  }

  const targetMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, visible: false });
  group.add(cliffMesh('terrain-cliff-target', targeting, targetMaterial));
  const visual = [
    ['terrain-cliff-rock', rock],
    ['terrain-cliff-soil', soil],
    ['terrain-retaining-walls', walls],
  ] as const;
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.94,
    vertexColors: true,
    side: THREE.DoubleSide,
    emissive: 0x202c48,
    emissiveIntensity: 0.24,
  });
  const rockMaterial = material.clone();
  rockMaterial.emissive.set(0xffffff);
  rockMaterial.emissiveIntensity = 0.68;
  rockMaterial.onBeforeCompile = (shader) => {
    // Keep the painted slate and fissures distinct in shade by applying their own
    // linear vertex colors to the light floor.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= diffuseColor.rgb;',
    );
  };
  for (const [name, batch] of visual) {
    if (!batch.positions.length) continue;
    const mesh = cliffMesh(name, batch, batch === rock ? rockMaterial : material);
    mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(batch.colors, 3));
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.raycast = () => {};
    group.add(mesh);
  }
}

function supportsRoad(
  clips: readonly IndexedRoadPolygon[], at: FacePoint, highCell: GridCoord, cellSize: number,
): boolean {
  // A road must sit on the upper terrain and reach the adjoining shoulder. A separate
  // overhead deck or a road across the foot of the cut has its own visual treatment.
  return clips.some(({ block, polygons }) => {
    return [0.25, 0.75].every((t) => {
      const [edgeX, high, edgeZ] = at(t, 1);
      const x = edgeX + (highCell.x * cellSize - edgeX) * 0.55;
      const z = edgeZ + (highCell.z * cellSize - edgeZ) * 0.55;
      return groundContainsPoint(polygons, { x: x / cellSize, z: z / cellSize }) &&
        Math.abs(roadHeightOffset(block, cellSize, edgeX, edgeZ) - high) <= PAVEMENT_HEIGHT;
    });
  });
}
