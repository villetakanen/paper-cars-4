import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { BLOCK_ROTATIONS, DRIVABLE_ROAD_BLOCK_PIECES, ROAD_BLOCK_CATALOG, ROAD_SURFACE_Y, type PlacedRaceMarker } from '../city/index.js';
import { getPlacedRoadSurface, rotateLocalPointXZ } from '../city/footprints.js';
import { createHeightProfile, HEIGHT_STEP, roadHeightOffset } from '../city/profile.js';
import { worldUnits } from '../city/scale.js';
import { createCourseGeometry, supportsEveryStart } from '../mode2/courseGeometry.js';
import { getPiecePlacementTransform, getPieceSeatedTopY } from './pieceRendering.js';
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
  const feet = solid.name === 'start-finish-gantry' ? [solid.children[1]!, solid.children[3]!] : [solid.children[0]!];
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

function expectMarkerGeometry(entry: RaceMarker3DEntry, road: THREE.Object3D, paintName: string, roofName: string, roofY: number | null) {
  const { object, marker, worldPosition } = entry;
  const marking = object.getObjectByName(paintName)!;
  expectPaintOnSurface(marking, road, worldPosition.y);
  const coverMark = object.getObjectByName(roofName);
  const gantry = object.getObjectByName('start-finish-gantry');
  const prop = object.getObjectByName('pit-service-prop');
  if (roofY !== null) {
    expect(bounds(coverMark!).min.y).toBeGreaterThanOrEqual(roofY);
    if (marker.type !== 'start-finish') expectPaintOnSurface(coverMark!, road, roofY);
  } else {
    expect(coverMark).toBeUndefined();
    if (gantry ?? prop) expectGroundedFeet((gantry ?? prop)!, road, worldPosition.y);
  }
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

describe('shared race marker geometry', () => {
  // Keep a covered road, a junction and a multi-cell curve in the edit loop.
  const sample = new Set(['tunnel-open', 'grass-road-junction', 'empty-road-corner-large']);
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
    const covered = piece.id === 'tunnel-open';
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
              expectMarkerGeometry(entry, road, paintName, roofName, covered ? getPieceSeatedTopY(piece) : null);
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

  it('keeps the start line perpendicular to the wide straight in both orientations', () => {
    const [marker] = cases[0]!;
    for (const rotation of [0, 90] as const) {
      const entry = createRaceMarker3D(marker, { ...coord, pieceId: 'road-straight', rotation }, 1.5);
      const size = bounds(entry.object.getObjectByName('start-finish-line')!).getSize(new THREE.Vector3());
      expect(size.x).toBeCloseTo(rotation === 0 ? 0.112 : 0.455);
      expect(size.z).toBeCloseTo(rotation === 0 ? 0.455 : 0.112);
      disposeObject3DResources([entry.object]);
    }
  });

  it('turns the painted start line and gantry across the road, preserving cell and clearance', () => {
    const [marker] = cases[0]!;
    for (const rotation of [0, 90] as const) {
      const entry = createRaceMarker3D(marker, { ...coord, pieceId: 'pavement-road', rotation }, 1.5);
      expect(entry.worldPosition).toEqual({ x: 3, z: -4.5, y: ROAD_SURFACE_Y });
      const lineSize = bounds(entry.object.getObjectByName('start-finish-line')!).getSize(new THREE.Vector3());
      expect(lineSize.x).toBeCloseTo(rotation === 0 ? 0.455 : 0.112);
      expect(lineSize.z).toBeCloseTo(rotation === 0 ? 0.112 : 0.455);
      const gantry = entry.object.getObjectByName('start-finish-gantry')!;
      expect(gantry.children.filter((child) => child.name === 'header-face')).toHaveLength(2);
      const clearance = rotation === 0 ? 'x' : 'z';
      for (const member of gantry.children.slice(0, 4)) {
        const box = bounds(member);
        const center = entry.worldPosition[clearance];
        expect(box.max[clearance] <= center - 0.25 || box.min[clearance] >= center + 0.25).toBe(true);
      }
      disposeObject3DResources([entry.object]);
    }
  });

  it('aligns a lower start and upper checkpoint to their decks at minimum clearance', () => {
    const lower = { ...coord, pieceId: 'pavement-road', rotation: 90, elevation: 3 } as const;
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
    const below = createRaceMarker3D(markedStart, lower, 1, isStartUnderBridge(markedStart, lower, 1, blocks));
    const above = createRaceMarker3D(markedCheckpoint, upper);
    try {
      expect(below.worldPosition.y).toBeCloseTo(3 * HEIGHT_STEP);
      expect(above.worldPosition.y).toBeCloseTo(7 * HEIGHT_STEP);
      expect(bounds(below.object).max.y).toBeLessThan(above.worldPosition.y - worldUnits(1.2));
      const line = below.object.getObjectByName('start-finish-line')!;
      expect(bounds(line).getSize(new THREE.Vector3()).z).toBeCloseTo(0.455);
    } finally {
      disposeObject3DResources([below.object, above.object]);
    }
  });

  it('keeps each checkpoint tint independent and disposes every attached resource exactly once', () => {
    const entries = cases.map(([marker]) => createRaceMarker3D(marker, { ...coord, pieceId: 'tunnel-open', rotation: 90 }));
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
    expect(accentUsers).toBe(2);
    const disposals = [...resources].map((resource) => vi.spyOn(resource, 'dispose'));
    disposeObject3DResources([...entries, otherCheckpoint].map(({ object }) => object));
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
  });
});
