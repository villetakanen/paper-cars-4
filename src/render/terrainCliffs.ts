import * as THREE from 'three';
import { getRoadBlockPiece } from '../city/catalog.js';
import { groundContainsPoint } from '../city/footprints.js';
import { gridCoordKey, type GridCoord } from '../city/grid.js';
import type { CityDefinition } from '../city/markers.js';
import { HEIGHT_STEP, isSuspendedRoad, PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from '../city/profile.js';
import type { IndexedRoadPolygon, indexRoads } from './terrainRoadIndex.js';

type Cliff = HeightProfile['cliffs'][number];
type TerrainCity = Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>;
type Point = readonly [x: number, y: number, z: number];
type FacePoint = (along: number, height: number, recess?: number) => Point;

const SLATE = [0x44516a, 0x4d5a72, 0x38455d, 0x556279] as const;
const FISSURES = [0x111a26, 0x1b2533, 0x151f2c] as const;
const CONCRETE = [0x808a9a, 0x8c95a3, 0x97a0aa] as const;
const FOOTING_CONCRETE = [0x909db1, 0x8795a9, 0x8c99ad] as const;
const FOOTING_HEIGHT = 0.23;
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
  roadsideFooting: FaceBatch | undefined,
): void {
  const noise = (i: number) => variation(seedX, seedZ, i);
  const direction = noise(2) < 0.22 ? -1 : 1;
  const edgeHeights = [0, FOOTING_HEIGHT, 0.49, 0.735, 0.925, 0.976, 1];
  const rows = edgeHeights.map((height, row) => {
    if (roadsideFooting && row <= 1) return footingRow(at, height, row === 0 ? 0 : 0.012);
    const perimeter = row === 0 || row === edgeHeights.length - 1;
    const inner = [0.26, 0.73].flatMap((origin, i) => {
      const seed = 30 + row * 8 + i * 4;
      const lean = 0.28 + noise(10 + i) * 0.1;
      const kink = (noise(seed) - 0.5) * 0.095;
      const widestAt = 0.36 + noise(13 + i) * 0.38;
      const taper = Math.max(0, 1 - Math.abs(height - widestAt) / 0.47);
      const width = 0.004 + (i === 0 ? 0.103 : 0.055) * taper;
      const center = THREE.MathUtils.clamp(origin + direction * (height - 0.5) * lean + kink, width, 1 - width);
      const faceHeight = perimeter
        ? height : height + (noise(seed + 1) - 0.5) * (row > 3 ? 0.023 : 0.16);
      const lip = perimeter ? 0 : 0.006 + noise(seed + 2) * 0.019;
      const recess = perimeter ? 0 : lip + 0.065 + noise(seed + 3) * 0.048;
      const left = at(center - width, faceHeight, direction > 0 ? lip : recess);
      const right = at(center + width, faceHeight, direction > 0 ? recess : lip);
      return [left, right];
    });
    // Keep every outer vertex on the common authored edge, including the concrete-to-rock join.
    return [at(0, height), ...inner, at(1, height)];
  });
  const firstSlab = Math.floor(noise(3) * SLATE.length);

  if (roadsideFooting) addFooting(roadsideFooting, at, flip, rows[0]!, rows[1]!, firstSlab);
  for (let row = roadsideFooting ? 1 : 0; row < rows.length - 1; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      const current = rows[row]!;
      const upper = rows[row + 1]!;
      const fracture = col % 2 === 1;
      const plane = firstSlab + Math.floor(col / 2);
      const slab = plane % SLATE.length;
      const stone = SLATE[slab]!;
      const cleft = FISSURES[(firstSlab + row + col) % FISSURES.length]!;
      const batch = row < 4 ? rock : soil;
      const hue = row === 5 ? (fracture ? 0x3c5341 : 0x577053)
        : row === 4 ? (fracture ? 0x373a38 : 0x6a594d)
        : fracture ? cleft : stone;
      let returnColor = hue;
      if (!fracture && (row === 1 || row === 3) && noise(102 + row * 5 + col) < 0.45) {
        returnColor = SLATE[(slab + 2) % SLATE.length]!;
      }
      if (row === 4 && !fracture && noise(132 + col) < 0.36) returnColor = 0xaf7856;
      batch.quad(current[col]!, current[col + 1]!, upper[col + 1]!, upper[col]!, hue, flip, returnColor);
    }
  }
}

function footingRow(at: FacePoint, height: number, recess: number, edgeHeight = height): Point[] {
  const joints = [1 / 3, 2 / 3].flatMap(center => [center - 0.006, center + 0.006]);
  return [at(0, edgeHeight), ...joints.map(along => at(along, height, recess)), at(1, edgeHeight)];
}

function addFooting(
  walls: FaceBatch, at: FacePoint, flip: boolean, bottom: Point[], top: Point[], firstSlab: number,
): void {
  // Taper the cap at the two ends without subdividing the shared edge with the next cliff.
  const cap = footingRow(at, FOOTING_HEIGHT * 0.95, 0, FOOTING_HEIGHT);
  for (let i = 0; i < cap.length - 1; i += 1) {
    const joint = i % 2 === 1;
    const left = bottom[i]!;
    const right = bottom[i + 1]!;
    const upperLeft = cap[i]!;
    const upperRight = cap[i + 1]!;
    const color = FOOTING_CONCRETE[(firstSlab + Math.floor(i / 2)) % FOOTING_CONCRETE.length]!;
    if (joint) walls.quad(left, right, upperRight, upperLeft, 0x414e61, flip);
    else addAnchoredPanel(walls, left, right, upperRight, upperLeft, color, flip);
    walls.quad(upperLeft, upperRight, top[i + 1]!, top[i]!, joint ? 0x353f51 : 0x596579, flip);
  }
}

function addAnchoredPanel(
  walls: FaceBatch, a: Point, b: Point, c: Point, d: Point, color: number, flip: boolean,
): void {
  const point = (u: number, v: number): Point => {
    const coordinate = (i: 0 | 1 | 2) => THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(a[i], b[i], u), THREE.MathUtils.lerp(d[i], c[i], u), v,
    );
    return [coordinate(0), coordinate(1), coordinate(2)];
  };
  const rim = [point(0.13, 0.77), point(0.16, 0.77), point(0.16, 0.83), point(0.13, 0.83)] as const;
  const corners = [a, b, c, d] as const;
  for (let i = 0; i < corners.length; i += 1) {
    const next = (i + 1) % corners.length;
    walls.quad(corners[i]!, corners[next]!, rim[next]!, rim[i]!, color, flip);
  }
  walls.quad(...rim, 0x505c71, flip);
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
  if (!profile.cliffs.length && !profile.cutWalls.length) return;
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
    const lowCell = { x: cliff.cellX + Number(aHigh && east), z: cliff.cellZ + Number(aHigh && !east) };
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
      const roadside = bordersGroundedRoad(roadCells.get(gridCoordKey(lowCell))?.clips ?? [],
        point, lowCell, cellSize, east, profile);
      addRock(rock, soil, point, flip, x / cellSize, z / cellSize, roadside ? walls : undefined);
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

  function appendCut(cut: Cliff, start: number, end: number, roadHigh: boolean): void {
    const dx = cut.x2 - cut.x1;
    const dz = cut.z2 - cut.z1;
    const edgeLength = Math.hypot(dx, dz);
    const length = edgeLength * (end - start);
    if (length <= EPSILON) return;
    const lerp = THREE.MathUtils.lerp;
    const point: FacePoint = (along, height, recess = 0) => {
      const t = lerp(start, end, along);
      const deck = lerp(cut.a1, cut.a2, t);
      const bank = lerp(cut.b1, cut.b2, t);
      const low = roadHigh ? bank : deck;
      const high = roadHigh ? deck : bank;
      const depth = Math.min(recess * cellSize, length * Math.min(along, 1 - along) * 0.4,
        Math.max(0, high - low) * Math.min(height, 1 - height) * 0.48) * (roadHigh ? -1 : 1);
      return [
        lerp(cut.x1, cut.x2, t) + dz / edgeLength * depth,
        lerp(low, high, height),
        lerp(cut.z1, cut.z2, t) - dx / edgeLength * depth,
      ];
    };
    band(targeting, point, roadHigh, 0, 1, 0);
    if (roadHigh || paved.has(gridCoordKey({ x: cut.cellX, z: cut.cellZ }))) {
      addRetainingWall(walls, point, roadHigh, length, cellSize);
    } else {
      addRock(rock, soil, point, false, cut.x1 / cellSize, cut.z1 / cellSize, walls);
    }
  }
  for (const cut of profile.cutWalls) {
    const from = cut.a1 - cut.b1;
    const to = cut.a2 - cut.b2;
    if (from * to < 0) {
      const crossing = from / (from - to);
      appendCut(cut, 0, crossing, from > 0);
      appendCut(cut, crossing, 1, to > 0);
    } else {
      appendCut(cut, 0, 1, from + to > 0);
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
  const rockMaterial = withColorFill(material, 0.68);
  const concreteMaterial = withColorFill(material, 0.92);
  for (const [name, batch] of visual) {
    if (!batch.positions.length) continue;
    const mesh = cliffMesh(name, batch, batch === rock ? rockMaterial : batch === walls ? concreteMaterial : material);
    mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(batch.colors, 3));
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.raycast = () => {};
    group.add(mesh);
  }
}

function withColorFill(source: THREE.MeshStandardMaterial, intensity: number): THREE.MeshStandardMaterial {
  const material = source.clone();
  material.emissive.set(0xffffff);
  material.emissiveIntensity = intensity;
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= diffuseColor.rgb;',
    );
  };
  return material;
}

function supportsRoad(
  clips: readonly IndexedRoadPolygon[], at: FacePoint, highCell: GridCoord, cellSize: number,
): boolean {
  // A road must sit on the upper terrain and reach the adjoining shoulder. A separate
  // overhead deck cannot support the terrace.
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

function bordersGroundedRoad(
  clips: readonly IndexedRoadPolygon[], at: FacePoint, lowCell: GridCoord, cellSize: number, east: boolean, profile: HeightProfile,
): boolean {
  return clips.some(({ block, polygons }) => !isSuspendedRoad(block, cellSize, profile) &&
    [0.28, 0.72].every((t) => {
      const [edgeX, low, edgeZ] = at(t, 0);
      if (Math.abs(roadHeightOffset(block, cellSize, edgeX, edgeZ) - low) >= HEIGHT_STEP / 2) return false;
      // The outside of a curved road can leave more than half a tile of grass before the cut.
      return [0.55, 1, 1.45].some((inset) => {
        const x = east ? THREE.MathUtils.lerp(edgeX, lowCell.x * cellSize, inset) : edgeX;
        const z = east ? edgeZ : THREE.MathUtils.lerp(edgeZ, lowCell.z * cellSize, inset);
        return groundContainsPoint(polygons, { x: x / cellSize, z: z / cellSize }) &&
          Math.abs(roadHeightOffset(block, cellSize, x, z) - profile.terrainOffset(x, z)) < HEIGHT_STEP / 2;
      });
    }));
}
