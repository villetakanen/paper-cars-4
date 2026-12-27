import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import {
  BLOCK_ROTATIONS,
  DRIVABLE_ROAD_BLOCK_PIECES,
  ROAD_BLOCK_CATALOG,
  ROAD_SURFACE_Y,
  type PlacedRaceMarker,
  type PlacedRoadBlock,
} from '../city/index.js';
import { getPlacedRoadSurface, rotateLocalPointXZ } from '../city/footprints.js';
import { createHeightProfile, HEIGHT_STEP, roadHeightOffset } from '../city/profile.js';
import { worldUnits } from '../city/scale.js';
import { CAR_ARCHETYPES } from '../mode2/cars.js';
import { createCourseGeometry, supportsEveryStart } from '../mode2/courseGeometry.js';
import { getPiecePlacementTransform, placeCityPiece } from './pieceRendering.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { extractRoadSurface } from '../render/roadSurface.js';
import { createMarkerRoadQuery, createRaceMarker3D, isStartUnderBridge, type RaceMarker3DEntry } from './markers3d.js';

// Keep the real road mesh and transforms but omit external image loading in Node.
async function loadRoadGeometry(modelUrl: string): Promise<THREE.Group> {
  const specifier = 'node:fs/promises';
  const { readFile } = await import(/* @vite-ignore */ specifier) as {
    readFile(url: URL): Promise<Uint8Array>;
  };
  const raw = await readFile(new URL(`../../public${modelUrl}`, import.meta.url));
  const jsonLength = new DataView(raw.buffer, raw.byteOffset).getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(raw.subarray(20, 20 + jsonLength)));
  delete doc.images;
  delete doc.textures;
  delete doc.materials;
  for (const mesh of doc.meshes) {
    for (const primitive of mesh.primitives) delete primitive.material;
  }
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const paddedLength = Math.ceil(json.length / 4) * 4;
  const bin = raw.subarray(20 + jsonLength);
  const glb = new ArrayBuffer(20 + paddedLength + bin.length);
  const bytes = new Uint8Array(glb).fill(0x20);
  bytes.set(raw.subarray(0, 20));
  const header = new DataView(glb);
  header.setUint32(8, bytes.length, true);
  header.setUint32(12, paddedLength, true);
  bytes.set(json, 20);
  bytes.set(bin, 20 + paddedLength);
  return (await new GLTFLoader().parseAsync(glb, '')).scene;
}

const coord = { x: 2, z: -3 };
const cases: readonly [PlacedRaceMarker, string, string][] = [
  [{ ...coord, type: 'start-finish' }, 'start-finish-line', 'start-finish-roof-header'],
  [{ ...coord, type: 'route-checkpoint', order: 2 }, 'checkpoint-road-glyph', 'checkpoint-roof-glyph'],
  [{ ...coord, type: 'repair-slot' }, 'pit-road-box', 'pit-roof-box'],
];

function bounds(object: THREE.Object3D): THREE.Box3 {
  object.updateWorldMatrix(true, false);
  return new THREE.Box3().setFromObject(object, true);
}

function expectPaintOnSurface(mark: THREE.Object3D, road: THREE.Object3D, surface: number) {
  mark.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const sample = new THREE.Vector3();
  const hits: THREE.Intersection[] = [];
  mark.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const verts = child.geometry.getAttribute('position');
    const index = child.geometry.getIndex();
    // Adjacent triangles can share vertex indices, but each centroid is a separate probe.
    const visited = new Uint8Array(verts.count);
    const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
    const centroid = new THREE.Vector3();
    const probe = (point: THREE.Vector3) => {
      sample.copy(point).applyMatrix4(child.matrixWorld);
      const y = sample.y;
      // Probe just above the paint so covered asphalt isn't mistaken for roof.
      ray.set(sample.setY(y + 0.001), down);
      hits.length = 0;
      const height = ray.intersectObject(road, true, hits)[0]?.point.y;
      const lift = y - (height ?? NaN);
      if (height !== undefined && Math.abs(height - surface) < 0.0005 && lift > 0.001 && lift < 0.007) return;
      throw new Error(
        `${mark.name} over ${road.name} at ${sample.toArray()} hit height ${height} (expected ${surface} ± 0.0005) ` +
        `with paint lift ${lift} (expected between 0.001 and 0.007)`,
      );
    };
    for (let i = 0; i < (index?.count ?? verts.count); i += 3) {
      for (const [corner, point] of corners.entries()) {
        const vertex = index?.getX(i + corner) ?? i + corner;
        point.fromBufferAttribute(verts, vertex);
        if (visited[vertex]) continue;
        visited[vertex] = 1;
        probe(point);
      }
      probe(centroid.copy(corners[0]).add(corners[1]).add(corners[2]).divideScalar(3));
    }
  });
}

function expectGroundedFeet(solid: THREE.Object3D, road: THREE.Object3D, surface: number) {
  const feet = solid.name === 'start-finish-gantry'
    ? solid.children.filter((child) => child.name === 'arch-foot')
    : [solid.children[0]!];
  expect(feet).toHaveLength(solid.name === 'start-finish-gantry' ? 2 : 1);
  for (const support of feet) {
    const geometry = (support as THREE.Mesh).geometry;
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    const heights = [];
    for (const a of [min.x, max.x]) for (const b of [min.z, max.z]) {
      const foot = support.localToWorld(new THREE.Vector3(a, min.y, b));
      const ray = new THREE.Raycaster(foot.clone().setY(surface + 0.09), new THREE.Vector3(0, -1, 0));
      heights.push(ray.intersectObject(road, true)[0]?.point.y ?? -0.004);
    }
    expect(bounds(support).min.y, `${road.name} ${solid.name} support`).toBeCloseTo(Math.min(...heights), 2);
  }
}

const ARCH_BAND_COLORS = [0xeff2f1, 0x00d69b, 0xeff2f1, 0x00d69b, 0xeff2f1, 0x00d69b, 0xeff2f1] as const;

function expectOutwardWinding(mesh: THREE.Mesh) {
  const pos = mesh.geometry.getAttribute('position');
  const norm = mesh.geometry.getAttribute('normal');
  const index = mesh.geometry.getIndex();
  expect(pos).toBeDefined();
  expect(norm).toBeDefined();
  expect(pos.count).toBe(norm.count);
  const triCount = (index?.count ?? pos.count) / 3;
  expect(triCount).toBeGreaterThan(0);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceNormal = new THREE.Vector3();
  const na = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const nc = new THREE.Vector3();
  const avgNormal = new THREE.Vector3();
  for (let i = 0; i < triCount; i++) {
    const i0 = index ? index.getX(i * 3) : i * 3;
    const i1 = index ? index.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = index ? index.getX(i * 3 + 2) : i * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    na.fromBufferAttribute(norm, i0);
    nb.fromBufferAttribute(norm, i1);
    nc.fromBufferAttribute(norm, i2);
    expect(na.length(), `${mesh.name} normal ${i0}`).toBeCloseTo(1, 4);
    expect(nb.length(), `${mesh.name} normal ${i1}`).toBeCloseTo(1, 4);
    expect(nc.length(), `${mesh.name} normal ${i2}`).toBeCloseTo(1, 4);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    faceNormal.crossVectors(ab, ac);
    expect(faceNormal.length(), `${mesh.name} tri ${i} non-degenerate`).toBeGreaterThan(1e-9);
    avgNormal.copy(na).add(nb).add(nc).normalize();
    expect(faceNormal.normalize().dot(avgNormal), `${mesh.name} tri ${i} winding`).toBeGreaterThan(0.9);
  }
}

function expectBothFacesVisible(band: THREE.Mesh, gantry: THREE.Object3D) {
  band.updateWorldMatrix(true, false);
  const pos = band.geometry.getAttribute('position');
  const norm = band.geometry.getAttribute('normal');
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(band.matrixWorld);
  for (const side of [1, -1] as const) {
    const centroid = new THREE.Vector3();
    let count = 0;
    for (let i = 0; i < pos.count; i++) {
      if (norm.getZ(i) * side > 0.9) {
        centroid.x += pos.getX(i);
        centroid.y += pos.getY(i);
        centroid.z += pos.getZ(i);
        count++;
      }
    }
    expect(count, `${band.name} side ${side} vertices`).toBeGreaterThan(0);
    centroid.divideScalar(count);
    expect(centroid.z * side, `${band.name} side ${side} outer face`).toBeGreaterThan(0);
    const target = centroid.clone().applyMatrix4(band.matrixWorld);
    const dir = new THREE.Vector3(0, 0, -side).transformDirection(gantry.matrixWorld).normalize();
    const origin = target.clone().addScaledVector(dir, -0.5);
    const hits = new THREE.Raycaster(origin, dir).intersectObject(band, false);
    expect(hits.length, `${band.name} side ${side} hit`).toBeGreaterThan(0);
    const hit = hits[0]!;
    expect(hit.distance, `${band.name} side ${side} near face distance`).toBeCloseTo(0.5, 3);
    expect(hit.face?.normal, `${band.name} side ${side} face normal`).toBeDefined();
    const worldNormal = hit.face!.normal.clone().applyMatrix3(normalMatrix).normalize();
    expect(worldNormal.dot(dir), `${band.name} side ${side} faces camera`).toBeLessThan(-0.9);
  }
}

function expectArchBands(gantry: THREE.Object3D) {
  gantry.updateWorldMatrix(true, true);
  expect(gantry.getObjectByName('header-face')).toBeUndefined();
  expect(gantry.getObjectByName('header-top')).toBeUndefined();
  const bands = gantry.children.filter((child): child is THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> =>
    child.name.startsWith('arch-band-') && child instanceof THREE.Mesh);
  expect(bands).toHaveLength(ARCH_BAND_COLORS.length);
  expect(bands.map((band) => band.name)).toEqual(ARCH_BAND_COLORS.map((_, i) => `arch-band-${i}`));
  expect(bands.map((band) => band.material.color.getHex())).toEqual([...ARCH_BAND_COLORS]);
  for (const band of bands) {
    expect(band.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(band.material.emissive.getHex(), `${band.name} emissive colour`).toBe(band.material.color.getHex());
    expect(band.material.emissiveIntensity, `${band.name} emissive floor`).toBeGreaterThanOrEqual(0.5);
    expect(band.material.emissiveIntensity, `${band.name} emissive cap`).toBeLessThanOrEqual(0.75);
    expect(band.material.side, `${band.name} front-face side`).toBe(THREE.FrontSide);
    expect(band.children.some((child) => child instanceof THREE.LineSegments), `${band.name} outline`).toBe(true);
    expectOutwardWinding(band);
    expectBothFacesVisible(band, gantry);
  }
  gantry.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
      expect(child.material.color.getHex()).not.toBe(0xbb4833);
      if (!child.name.startsWith('arch-band-')) {
        expect(child.material.emissive.getHex(), `${child.name} remains non-emissive`).toBe(0x000000);
      }
    }
  });
  return bands;
}

function expectMarkerGeometry(entry: RaceMarker3DEntry, road: THREE.Object3D, paintName: string, roofName: string) {
  const { object, marker, worldPosition } = entry;
  const marking = object.getObjectByName(paintName)!;
  expectPaintOnSurface(marking, road, worldPosition.y);
  const coverMark = object.getObjectByName(roofName);
  const gantry = object.getObjectByName('start-finish-gantry');
  const prop = object.getObjectByName('pit-service-prop');
  expect(coverMark).toBeUndefined();
  if (gantry ?? prop) expectGroundedFeet((gantry ?? prop)!, road, worldPosition.y);
  const box = bounds(marking);
  expect(box.min.x).toBeGreaterThanOrEqual(marker.x - 0.50001);
  expect(box.max.x).toBeLessThanOrEqual(marker.x + 0.50001);
  expect(box.min.z).toBeGreaterThanOrEqual(marker.z - 0.50001);
  expect(box.max.z).toBeLessThanOrEqual(marker.z + 0.50001);
  const solid = gantry ?? (marker.type === 'start-finish' ? coverMark : prop);
  const center = bounds(solid ?? coverMark ?? marking).getCenter(new THREE.Vector3());
  const pick = new THREE.Raycaster(center.setY(2), new THREE.Vector3(0, -1, 0));
  const hits = pick.intersectObject(object, true);
  if (solid) {
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.object.parent === solid && hit.object instanceof THREE.Mesh)).toBe(true);
  } else {
    expect(hits).toEqual([]);
  }
}

async function loadPositionedRoad(
  block: PlacedRoadBlock,
  cellSize: number,
): Promise<THREE.Group> {
  const piece = ROAD_BLOCK_CATALOG[block.pieceId];
  const road = await loadRoadGeometry(piece.modelUrl);
  extractRoadSurface(road, piece);
  road.name = `${piece.id}@${block.elevation ?? 0}`;
  placeCityPiece(road, block, cellSize, createHeightProfile({ blocks: [block], cellSize }));
  road.updateMatrixWorld(true);
  return road;
}

function measureAsphaltEdges(
  road: THREE.Object3D,
  center: { x: number; y: number; z: number },
  spanAxis: 'x' | 'z',
  cellSize: number,
): readonly [number, number] {
  const halfCell = cellSize / 2;
  const down = new THREE.Vector3(0, -1, 0);
  const ray = new THREE.Raycaster();
  const sampleY = (pos: number): number | undefined => {
    const origin = new THREE.Vector3(
      spanAxis === 'x' ? pos : center.x,
      center.y + 0.05 * cellSize,
      spanAxis === 'z' ? pos : center.z,
    );
    ray.set(origin, down);
    return ray.intersectObject(road, true)[0]?.point.y;
  };
  const originPos = center[spanAxis];
  const centerHitY = sampleY(originPos);
  expect(centerHitY, `${road.name} center sits on asphalt`).toBeDefined();
  expect(Math.abs(centerHitY! - center.y), `${road.name} center surface height`).toBeLessThan(0.0005);
  const isAsphalt = (pos: number): boolean => {
    const hitY = sampleY(pos);
    return hitY !== undefined && Math.abs(hitY - center.y) < 0.0005;
  };
  const findEdge = (direction: -1 | 1): number => {
    let inside = originPos;
    let outside = originPos + direction * halfCell;
    if (isAsphalt(outside)) return outside;
    for (let i = 0; i < 24; i++) {
      const mid = (inside + outside) / 2;
      if (isAsphalt(mid)) inside = mid;
      else outside = mid;
    }
    return inside;
  };
  return [findEdge(-1), findEdge(1)];
}

function expectSquareCheckerGrid(
  line: THREE.Object3D,
  spanAxis: 'x' | 'z',
  depthAxis: 'x' | 'z',
  minEdge: number,
  maxEdge: number,
) {
  const asphaltWidth = maxEdge - minEdge;
  const lineBounds = bounds(line);
  expect(lineBounds.min[spanAxis]).toBeCloseTo(minEdge, 3);
  expect(lineBounds.max[spanAxis]).toBeCloseTo(maxEdge, 3);
  const lineSize = lineBounds.getSize(new THREE.Vector3());
  expect(lineSize[spanAxis]).toBeCloseTo(asphaltWidth, 3);
  expect(lineSize[depthAxis]).toBeCloseTo(asphaltWidth / 5, 3);

  line.updateWorldMatrix(true, true);
  const meshes = line.children.filter((child): child is THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> =>
    child instanceof THREE.Mesh);
  expect(meshes).toHaveLength(2);
  const checks: { minSpan: number; maxSpan: number; minDepth: number; maxDepth: number; color: number }[] = [];
  for (const mesh of meshes) {
    const pos = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.getIndex();
    expect(pos.count % 4).toBe(0);
    expect(index?.count).toBe((pos.count / 4) * 6);
    const color = mesh.material.color.getHex();
    const corner = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 4) {
      let minSpan = Infinity;
      let maxSpan = -Infinity;
      let minDepth = Infinity;
      let maxDepth = -Infinity;
      for (let v = 0; v < 4; v++) {
        corner.fromBufferAttribute(pos, i + v).applyMatrix4(mesh.matrixWorld);
        minSpan = Math.min(minSpan, corner[spanAxis]);
        maxSpan = Math.max(maxSpan, corner[spanAxis]);
        minDepth = Math.min(minDepth, corner[depthAxis]);
        maxDepth = Math.max(maxDepth, corner[depthAxis]);
      }
      checks.push({ minSpan, maxSpan, minDepth, maxDepth, color });
    }
  }
  expect(checks).toHaveLength(20);
  const expectedSide = asphaltWidth / 10;
  for (const check of checks) {
    expect(check.maxSpan - check.minSpan).toBeCloseTo(expectedSide, 3);
    expect(check.maxDepth - check.minDepth).toBeCloseTo(expectedSide, 3);
  }
  const cols = [...new Set(checks.map((c) => Math.round(((c.minSpan + c.maxSpan) / 2) * 1e4)))].sort((a, b) => a - b);
  const rows = [...new Set(checks.map((c) => Math.round(((c.minDepth + c.maxDepth) / 2) * 1e4)))].sort((a, b) => a - b);
  expect(cols).toHaveLength(10);
  expect(rows).toHaveLength(2);
  const grid = new Map<string, number>();
  for (const check of checks) {
    const col = cols.indexOf(Math.round(((check.minSpan + check.maxSpan) / 2) * 1e4));
    const row = rows.indexOf(Math.round(((check.minDepth + check.maxDepth) / 2) * 1e4));
    grid.set(`${row},${col}`, check.color);
  }
  expect(grid.size).toBe(20);
  const firstColor = grid.get('0,0')!;
  const otherColor = firstColor === 0xeff2f1 ? 0x242631 : 0xeff2f1;
  expect(new Set([firstColor, otherColor])).toEqual(new Set([0xeff2f1, 0x242631]));
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 10; col++) {
      expect(grid.get(`${row},${col}`)).toBe((row + col) % 2 === 0 ? firstColor : otherColor);
    }
  }
}

function expectFullWidthSquareCheckers(
  entry: RaceMarker3DEntry,
  road: THREE.Object3D,
  spanAxis: 'x' | 'z',
  depthAxis: 'x' | 'z',
  cellSize: number,
) {
  const line = entry.object.getObjectByName('start-finish-line')!;
  expectPaintOnSurface(line, road, entry.worldPosition.y);
  const [minEdge, maxEdge] = measureAsphaltEdges(road, entry.worldPosition, spanAxis, cellSize);
  expectSquareCheckerGrid(line, spanAxis, depthAxis, minEdge, maxEdge);
}

describe('shared race marker geometry', () => {
  // Keep a crosswalk, a junction and a multi-cell curve in the edit loop.
  const sample = new Set(['road-crossing', 'road-intersection', 'road-curve']);
  for (const piece of DRIVABLE_ROAD_BLOCK_PIECES) {
    const tags = sample.has(piece.id) ? ['geometry'] : ['geometry', 'exhaustive'];
    it(`grounds eligible markers on ${piece.id} in every quarter turn`, { tags, timeout: 20_000 }, async () => {
      await checkRoad(piece);
    });
  }

  async function checkRoad(piece: (typeof DRIVABLE_ROAD_BLOCK_PIECES)[number]) {
    const road = await loadRoadGeometry(piece.modelUrl);
    extractRoadSurface(road, piece);
    road.name = piece.id;
    try {
      for (const rotation of BLOCK_ROTATIONS) {
        const block = { ...coord, pieceId: piece.id, rotation };
        const { position, yawRadians, scale } = getPiecePlacementTransform(piece.id, block, rotation);
        road.position.set(position.x, position.y, position.z);
        road.rotation.y = yawRadians;
        road.scale.setScalar(scale);
        road.updateMatrixWorld(true);
        const surface = getPlacedRoadSurface(block)!;
        const geometry = createCourseGeometry([block], 1, 'markers-test');
        const roadAt = createMarkerRoadQuery([block]);
        const points = surface.polygons.flat();
        const minX = Math.floor(Math.min(...points.map(([x]) => x)) + 0.5);
        const maxX = Math.ceil(Math.max(...points.map(([x]) => x)) - 0.5);
        const minZ = Math.floor(Math.min(...points.map(([, z]) => z)) + 0.5);
        const maxZ = Math.ceil(Math.max(...points.map(([, z]) => z)) - 0.5);
        for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) {
          const cell = { x, z };
          if (!geometry.roadsInCell(cell).length) continue;
          for (const [prototype, paintName, roofName] of cases) {
            if (prototype.type === 'start-finish' && !supportsEveryStart(geometry.startResolver(cell))) continue;
            if (prototype.type === 'route-checkpoint' && !geometry.isCheckpointCell(cell)) continue;
            const marker = { ...prototype, ...cell };
            expect(roadAt(marker)).toEqual(block);
            const entry = createRaceMarker3D(marker, roadAt(marker));
            try {
              entry.seatStructures([road]);
              expect(entry.worldPosition).toEqual({ x, z, y: ROAD_SURFACE_Y });
              expect(entry.deckAnchor).toMatchObject({ y: ROAD_SURFACE_Y });
              expect(entry.deckAnchor.x).toBeCloseTo(entry.object.position.x);
              expect(entry.deckAnchor.z).toBeCloseTo(entry.object.position.z);
              expectMarkerGeometry(entry, road, paintName, roofName);
            } finally {
              disposeObject3DResources([entry.object]);
            }
          }
        }
      }
    } finally {
      disposeObject3DResources([road]);
    }
  }

  it('joins the straight at full width and ends both visual and driving surfaces before the next tile', { tags: ['geometry'] }, async () => {
    const piece = ROAD_BLOCK_CATALOG['road-end'];
    const straight = ROAD_BLOCK_CATALOG['road-straight'];
    expect(piece.roadOpenings).toEqual(straight.roadOpenings!.filter(opening => opening.direction === 'west'));
    expect(piece.textureUrl).toBe(straight.textureUrl);
    expect(piece.modelUrl).not.toBe(straight.modelUrl);
    const road = await loadRoadGeometry(piece.modelUrl);
    const down = new THREE.Vector3(0, -1, 0);
    try {
      extractRoadSurface(road, piece);
      for (const rotation of BLOCK_ROTATIONS) {
        const block = { ...coord, pieceId: piece.id, rotation };
        const profile = createHeightProfile({ blocks: [block], cellSize: 1 });
        road.position.set(coord.x, 0, coord.z);
        road.rotation.y = -rotation * Math.PI / 180;
        road.updateMatrixWorld(true);
        for (const [x, z, isRoad] of [
          [-0.499, -0.399, true], [-0.499, 0.399, true], [0.24, 0, true], [0.26, 0, false],
        ] as const) {
          const local = rotateLocalPointXZ({ x, z }, rotation);
          const worldX = coord.x + local.x, worldZ = coord.z + local.z;
          const ray = new THREE.Raycaster(new THREE.Vector3(worldX, 2, worldZ), down);
          expect(ray.intersectObject(road, true).length > 0).toBe(isRoad);
          expect(profile.sampleGround(worldX, worldZ).surface === 'road').toBe(isRoad);
        }
      }
    } finally {
      disposeObject3DResources([road]);
    }
  });

  it('matches the launch ramp support to the visible asphalt in all rotations', { tags: ['geometry'] }, async () => {
    const piece = DRIVABLE_ROAD_BLOCK_PIECES.find(({ id }) => id === 'road-launch-ramp')!;
    const road = await loadRoadGeometry(piece.modelUrl);
    const down = new THREE.Vector3(0, -1, 0);
    try {
      for (const rotation of BLOCK_ROTATIONS) {
        const block = { ...coord, pieceId: piece.id, rotation };
        const { position, yawRadians, scale } = getPiecePlacementTransform(piece.id, block, rotation);
        road.position.set(position.x, position.y, position.z);
        road.rotation.y = yawRadians;
        road.scale.setScalar(scale);
        road.updateMatrixWorld(true);
        for (const a of [-0.4, 0, 0.6, 1.15, 1.45]) {
          const x = coord.x - Math.sin(Math.PI * rotation / 180) * a;
          const z = coord.z + Math.cos(Math.PI * rotation / 180) * a;
          const ray = new THREE.Raycaster(new THREE.Vector3(x, 2, z), down);
          expect(ray.intersectObject(road, true)[0]?.point.y).toBeCloseTo(roadHeightOffset(block, 1, x, z), 3);
        }
      }
    } finally {
      disposeObject3DResources([road]);
    }
  });

  it('turns the painted start line and semicircular white-and-jade arch across the road, preserving proportions and clearance', async () => {
    const [marker] = cases[0]!;
    for (const rotation of [0, 90] as const) {
      const block = { ...coord, pieceId: 'road-straight', rotation } as const;
      const road = await loadPositionedRoad(block, 1);
      const entry = createRaceMarker3D(marker, block, 1);
      try {
        expect(entry.worldPosition).toEqual({ x: coord.x, z: coord.z, y: ROAD_SURFACE_Y });
        const spanAxis = rotation === 0 ? 'z' : 'x';
        const depthAxis = rotation === 0 ? 'x' : 'z';
        expectFullWidthSquareCheckers(entry, road, spanAxis, depthAxis, 1);
        const gantry = entry.object.getObjectByName('start-finish-gantry')!;
        const bands = expectArchBands(gantry);
        const bandBounds = new THREE.Box3();
        for (const band of bands) bandBounds.union(bounds(band));
        const bandSize = bandBounds.getSize(new THREE.Vector3());
        const bandCenter = bandBounds.getCenter(new THREE.Vector3());
        expect(bandCenter.x).toBeCloseTo(entry.worldPosition.x, 3);
        expect(bandCenter.z).toBeCloseTo(entry.worldPosition.z, 3);
        expect(bandBounds.min.y).toBeCloseTo(entry.worldPosition.y, 3);
        // Preserves the semicircular white-and-jade arch proportions.
        expect(bandSize[spanAxis]).toBeCloseTo(2 * 2.76469 * 0.22, 3);
        expect(bandSize.y).toBeCloseTo(2.76469 * 0.22, 3);
        expect(bandSize[depthAxis]).toBeCloseTo(2 * 0.61875 * 0.22, 3);
        expect(bandSize.y / (bandSize[spanAxis] / 2)).toBeCloseTo(1, 3);
        const feet = gantry.children.filter((child) => child.name === 'arch-foot');
        expect(feet).toHaveLength(2);
        const risers = gantry.children.filter((child) => child.name === 'arch-leg-riser');
        expect(risers).toHaveLength(2);
        for (const member of [...feet, ...risers]) {
          const box = bounds(member);
          const center = entry.worldPosition[spanAxis];
          expect(box.max[spanAxis] <= center - 0.25 || box.min[spanAxis] >= center + 0.25).toBe(true);
        }
      } finally {
        disposeObject3DResources([entry.object, road]);
      }
    }
    // Scaling cell size still turns the arch and full-width checkered line across the cell-scaled road frame.
    // Production placeCityPiece keeps model scale at 1, so check only XZ geometry here rather than raycasting an unscaled mesh.
    const scaledBlock = { ...coord, pieceId: 'road-straight', rotation: 90 } as const;
    const scaled = createRaceMarker3D(marker, scaledBlock, 1.5);
    try {
      expect(scaled.worldPosition).toEqual({ x: 3, z: -4.5, y: ROAD_SURFACE_Y });
      const scaledSurface = getPlacedRoadSurface(scaledBlock)!.polygons.flat();
      const scaledMinX = Math.min(...scaledSurface.map(([x]) => x * 1.5));
      const scaledMaxX = Math.max(...scaledSurface.map(([x]) => x * 1.5));
      expectSquareCheckerGrid(scaled.object.getObjectByName('start-finish-line')!, 'x', 'z', scaledMinX, scaledMaxX);
      const gantry = scaled.object.getObjectByName('start-finish-gantry')!;
      const bands = expectArchBands(gantry);
      const bandBounds = new THREE.Box3();
      for (const band of bands) bandBounds.union(bounds(band));
      const size = bandBounds.getSize(new THREE.Vector3());
      const center = bandBounds.getCenter(new THREE.Vector3());
      expect(center.x).toBeCloseTo(scaled.worldPosition.x, 3);
      expect(center.z).toBeCloseTo(scaled.worldPosition.z, 3);
      expect(bandBounds.min.y).toBeCloseTo(scaled.worldPosition.y, 3);
      expect(size.y / (size.x / 2)).toBeCloseTo(1, 3);
      for (const foot of gantry.children.filter((child) => child.name === 'arch-foot')) {
        const box = bounds(foot);
        expect(box.max.x <= scaled.worldPosition.x - 0.25 || box.min.x >= scaled.worldPosition.x + 0.25).toBe(true);
      }
    } finally {
      disposeObject3DResources([scaled.object]);
    }
  });

  it('shears the arch and checkered line along a graded road while retaining bands and grounded feet', () => {
    const [marker] = cases[0]!;
    const sloped = {
      ...coord, pieceId: 'road-straight', rotation: 90, elevation: 0,
      slope: { uphill: 'north', highElevation: 1 },
    } as const;
    const entry = createRaceMarker3D(marker, sloped, 1);
    try {
      expect(entry.object.matrixAutoUpdate).toBe(false);
      const line = entry.object.getObjectByName('start-finish-line')!;
      const lineBox = bounds(line);
      expect(lineBox.max.y - lineBox.min.y).toBeGreaterThan(0.005);
      const gantry = entry.object.getObjectByName('start-finish-gantry')!;
      expectArchBands(gantry);
      expect(gantry.children.filter((child) => child.name === 'arch-foot')).toHaveLength(2);
      const crown = entry.object.getObjectByName('arch-band-3')!;
      const crownCenter = bounds(crown).getCenter(new THREE.Vector3());
      const lineCenter = lineBox.getCenter(new THREE.Vector3());
      expect(crownCenter.y).toBeGreaterThan(lineCenter.y + 0.45);
    } finally {
      disposeObject3DResources([entry.object]);
    }
  });

  it('conforms Start/Finish checker vertices above a graded road-curve mesh', { tags: ['geometry'] }, async () => {
    const block: PlacedRoadBlock = {
      x: 0,
      z: 0,
      pieceId: 'road-curve',
      rotation: 0,
      elevation: 0,
      slope: { uphill: 'west', highElevation: 3 },
    };
    const marker: PlacedRaceMarker = { x: 0, z: 0, type: 'start-finish' };
    const road = await loadPositionedRoad(block, 1);
    const entry = createRaceMarker3D(marker, block, 1);
    try {
      const line = entry.object.getObjectByName('start-finish-line')!;
      line.updateWorldMatrix(true, true);
      const ray = new THREE.Raycaster();
      const down = new THREE.Vector3(0, -1, 0);
      const sample = new THREE.Vector3();
      const hits: THREE.Intersection[] = [];
      let vertexCount = 0;
      line.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const verts = child.geometry.getAttribute('position');
        for (let i = 0; i < verts.count; i++) {
          vertexCount++;
          sample.fromBufferAttribute(verts, i).applyMatrix4(child.matrixWorld);
          const vertexY = sample.y;
          const expectedY = ROAD_SURFACE_Y + roadHeightOffset(block, 1, sample.x, sample.z);
          ray.set(sample.setY(Math.max(vertexY, expectedY) + 0.05), down);
          hits.length = 0;
          const hit = ray.intersectObject(road, true, hits)[0];
          expect(hit, `checker vertex ${vertexCount} at (${sample.x}, ${sample.z}) hits asphalt`).toBeDefined();
          expect(hit!.point.y, `checker vertex ${vertexCount} hits intended asphalt height`).toBeCloseTo(expectedY, 3);
          const lift = vertexY - hit!.point.y;
          expect(lift, `checker vertex ${vertexCount} has positive clearance`).toBeGreaterThan(0.001);
          expect(lift, `checker vertex ${vertexCount} stays close to asphalt`).toBeLessThan(0.007);
        }
      });
      expect(vertexCount).toBe(80);
    } finally {
      disposeObject3DResources([entry.object, road]);
    }
  });

  it('aligns a lower start and upper checkpoint to their decks at minimum clearance', async () => {
    const lower = { ...coord, pieceId: 'road-straight', rotation: 180, elevation: 3 } as const;
    const upper = { ...lower, rotation: 0, elevation: 7 } as const;
    const blocks = [upper, lower];
    const roadAt = createMarkerRoadQuery(blocks);
    const [start] = cases[0]!;
    const [checkpoint] = cases[1]!;
    expect(roadAt(start)).toBeUndefined();
    const markedStart = { ...start, elevation: 3 };
    const markedCheckpoint = { ...checkpoint, elevation: 7 };
    expect(roadAt(markedStart)).toBe(lower);
    expect(roadAt(markedCheckpoint)).toBe(upper);
    const lowerRoad = await loadPositionedRoad(lower, 1);
    const below = createRaceMarker3D(markedStart, lower, 1, isStartUnderBridge(markedStart, lower, 1, blocks));
    const above = createRaceMarker3D(markedCheckpoint, upper);
    try {
      expect(below.worldPosition.y).toBeCloseTo(3 * HEIGHT_STEP);
      expect(below.deckAnchor).toEqual({ x: coord.x, y: 3 * HEIGHT_STEP, z: coord.z });
      expect(above.worldPosition.y).toBeCloseTo(7 * HEIGHT_STEP);
      expect(above.deckAnchor).toEqual({ x: coord.x, y: 7 * HEIGHT_STEP, z: coord.z });
      expect(bounds(below.object).max.y).toBeLessThan(above.worldPosition.y - worldUnits(1.2));
      const gantry = below.object.getObjectByName('start-finish-gantry')!;
      expectArchBands(gantry);
      expect(gantry.children.filter((child) => child.name === 'arch-foot')).toHaveLength(2);
      const crownHits = new THREE.Raycaster(
        new THREE.Vector3(coord.x, below.worldPosition.y + 0.01, coord.z),
        new THREE.Vector3(0, 1, 0),
      ).intersectObject(gantry, true);
      expect(crownHits[0]?.distance).toBeGreaterThan(CAR_ARCHETYPES.truck.height);
      expectFullWidthSquareCheckers(below, lowerRoad, 'z', 'x', 1);
    } finally {
      disposeObject3DResources([below.object, above.object, lowerRoad]);
    }
  });

  it('keeps each checkpoint tint independent and disposes every attached resource exactly once', () => {
    const entries = cases.map(([marker]) => createRaceMarker3D(marker, { ...coord, pieceId: 'road-crossing', rotation: 90 }));
    const checkpoint = entries[1]!;
    const otherCheckpoint = createRaceMarker3D({ ...coord, type: 'route-checkpoint', order: 3 }, undefined);
    expect(checkpoint.checkpointAccent).not.toBeNull();
    expect(checkpoint.checkpointAccent).not.toBe(otherCheckpoint.checkpointAccent);
    const resources = new Set<THREE.Material | THREE.BufferGeometry>();
    let accentUsers = 0;
    for (const { object } of [...entries, otherCheckpoint]) {
      object.traverse((child) => {
        if (!(child instanceof THREE.Mesh || child instanceof THREE.LineSegments)) return;
        resources.add(child.geometry);
        for (const material of [child.material].flat()) {
          resources.add(material);
          if (material === checkpoint.checkpointAccent?.material) accentUsers++;
        }
      });
    }
    expect(accentUsers).toBe(1);
    const disposals = [...resources].map((resource) => vi.spyOn(resource, 'dispose'));
    disposeObject3DResources([...entries, otherCheckpoint].map(({ object }) => object));
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
  });
});
