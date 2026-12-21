import { describe, expect, it } from 'vitest';
import {
  BLOCK_ROTATIONS,
  GRID_CELL_SIZE,
  ROAD_BLOCK_CATALOG,
  STARTER_CITY,
  canPlaceMarkerAt,
  createStarterCity,
  getBlockAt,
  getBlockWorldTransform,
  getGridBounds,
  getMarkerAt,
  getPlacedBlockConnections,
  getRoadBlockPiece,
  gridCoordKey,
  hasMarkerPrerequisites,
  isOccupiedRoadCell,
  listCityMarkers,
  rotateLocalPointXZ,
  validateCityMarkerPrerequisites,
  validateRoadNetworkConnectivity,
  type CityDefinition,
  type RoadBlockPieceId,
} from './index.js';
import { getPlacedRoadOpenings } from './footprints.js';
import { planBlockPlacement } from './grid.js';
import { createHeightProfile, HEIGHT_STEP } from './profile.js';
import { CAR_IDS } from '../mode2/cars.js';
import { isCarPoseClear } from '../mode2/collision.js';
import type { CarChoices } from '../mode2/courseGeometry.js';
import { createRaceState, prepareRaceCourse, stepRace } from '../mode2/race.js';

interface NodeFsPromises {
  readFile(path: string, encoding?: string): Promise<Uint8Array | string>;
  stat(path: string): Promise<{ isFile(): boolean; size: number }>;
}

interface NodePathModule {
  dirname(path: string): string;
  resolve(...segments: string[]): string;
}

interface NodeUrlModule {
  fileURLToPath(url: string): string;
}

interface GlbJsonChunk {
  images?: ReadonlyArray<{ uri?: string; name?: string }>;
  buffers?: ReadonlyArray<{ uri?: string; byteLength: number }>;
  bufferViews?: ReadonlyArray<{
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
  }>;
  accessors?: ReadonlyArray<{
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
    min?: readonly number[];
    max?: readonly number[];
  }>;
  meshes?: ReadonlyArray<{
    primitives?: ReadonlyArray<{
      attributes: Readonly<Record<string, number>>;
    }>;
  }>;
  nodes?: ReadonlyArray<{
    mesh?: number;
    children?: readonly number[];
    translation?: readonly [number, number, number];
  }>;
  scenes?: ReadonlyArray<{
    nodes?: readonly number[];
  }>;
}

async function dynamicImport<T>(specifier: string): Promise<T> {
  return (await import(/* @vite-ignore */ specifier)) as T;
}

function decodeAsciiBytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function parseGlb(raw: Uint8Array): {
  version: number;
  json: GlbJsonChunk;
  bin: DataView;
} {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = view.getUint32(0, true);
  expect(magic).toBe(0x46546c67); // "glTF"
  const version = view.getUint32(4, true);
  const totalLength = view.getUint32(8, true);
  expect(totalLength).toBe(raw.byteLength);

  const jsonChunkLength = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  expect(jsonChunkType).toBe(0x4e4f534a); // "JSON"

  const jsonBytes = raw.subarray(20, 20 + jsonChunkLength);
  const json = JSON.parse(decodeAsciiBytes(jsonBytes)) as GlbJsonChunk;

  const binHeaderOffset = 20 + jsonChunkLength;
  const binChunkLength = view.getUint32(binHeaderOffset, true);
  const binChunkType = view.getUint32(binHeaderOffset + 4, true);
  expect(binChunkType).toBe(0x004e4942); // "BIN\0"

  const binStart = binHeaderOffset + 8;
  const bin = new DataView(raw.buffer, raw.byteOffset + binStart, binChunkLength);
  return { version, json, bin };
}

function extractMeshVertices(
  glb: { json: GlbJsonChunk; bin: DataView },
  meshIndex: number,
  translation: readonly [number, number, number],
  out: Array<[number, number, number]>,
): void {
  const mesh = glb.json.meshes?.[meshIndex];
  if (!mesh) {
    return;
  }
  for (const primitive of mesh.primitives ?? []) {
    const positionAccessorIndex = primitive.attributes['POSITION'];
    if (positionAccessorIndex === undefined) {
      continue;
    }
    const accessor = glb.json.accessors?.[positionAccessorIndex];
    if (!accessor || accessor.bufferView === undefined) {
      continue;
    }
    const bufferView = glb.json.bufferViews?.[accessor.bufferView];
    if (!bufferView) {
      continue;
    }
    const baseOffset = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = bufferView.byteStride ?? 12;
    for (let i = 0; i < accessor.count; i += 1) {
      const offset = baseOffset + i * stride;
      out.push([
        glb.bin.getFloat32(offset, true) + translation[0],
        glb.bin.getFloat32(offset + 4, true) + translation[1],
        glb.bin.getFloat32(offset + 8, true) + translation[2],
      ]);
    }
  }
}

function extractGlbVertices(glb: { json: GlbJsonChunk; bin: DataView }): Array<[number, number, number]> {
  const vertices: Array<[number, number, number]> = [];
  const rootNodes = glb.json.scenes?.[0]?.nodes;
  const nodes = glb.json.nodes;
  if (rootNodes && nodes) {
    const visitNode = (
      nodeIndex: number,
      parentTranslation: readonly [number, number, number],
    ): void => {
      const node = nodes[nodeIndex];
      if (!node) {
        return;
      }
      const localT = node.translation ?? [0, 0, 0];
      const worldT: readonly [number, number, number] = [
        parentTranslation[0] + localT[0],
        parentTranslation[1] + localT[1],
        parentTranslation[2] + localT[2],
      ];
      if (node.mesh !== undefined) {
        extractMeshVertices(glb, node.mesh, worldT, vertices);
      }
      for (const childIndex of node.children ?? []) {
        visitNode(childIndex, worldT);
      }
    };
    for (const rootIndex of rootNodes) {
      visitNode(rootIndex, [0, 0, 0]);
    }
    return vertices;
  }

  for (let meshIndex = 0; meshIndex < (glb.json.meshes?.length ?? 0); meshIndex += 1) {
    extractMeshVertices(glb, meshIndex, [0, 0, 0], vertices);
  }
  return vertices;
}

describe('STARTER_CITY headless fixture & prerequisite validation', () => {
  it('connects each of the three ramps to the same elevated boulevard and nearby verge', () => {
    const profile = createHeightProfile(STARTER_CITY);
    for (const x of [-3, 0, 3]) {
      expect(profile.offset(x, -1.49)).toBe(0);
      expect(profile.offset(x, -2)).toBeCloseTo(HEIGHT_STEP / 2);
      expect(profile.offset(x, -2.51)).toBeCloseTo(HEIGHT_STEP);
      expect(profile.terrainOffset(x, -2)).toBeCloseTo(profile.offset(x, -2));
    }
    expect(profile.offset(-1, -3)).toBeCloseTo(HEIGHT_STEP);
  });

  it('puts a four-step cliff beside the perimeter with a separate gradual approach', () => {
    const profile = createHeightProfile(STARTER_CITY);
    expect(profile.cliffs).toContainEqual(expect.objectContaining({ x1: 3.5, z1: 1.5, x2: 3.5, z2: 2.5 }));
    expect(profile.sampleGround(3.49, 2)).toEqual({ surface: "pavement", y: 0.01 });
    expect(profile.offset(3.51, 2)).toBeCloseTo(4 * HEIGHT_STEP);
    expect(profile.offset(5, 4)).toBeLessThan(profile.offset(5, 3));
    expect(profile.offset(5, 3)).toBeLessThan(profile.offset(5, 2));
    for (const z of [2.5, 3.5]) {
      expect(profile.offset(5, z - 1e-6)).toBeCloseTo(profile.offset(5, z + 1e-6), 5);
    }
  });

  it('evaluates starter city data and rules without browser globals or Three.js', () => {
    expect(STARTER_CITY.id).toBe('starter-city');
    expect(STARTER_CITY.cellSize).toBe(GRID_CELL_SIZE);
    expect(hasMarkerPrerequisites(STARTER_CITY)).toBe(true);
    expect(validateCityMarkerPrerequisites(STARTER_CITY)).toEqual({
      valid: true,
      errors: [],
    });
  });

  it('builds a coherent 7x7 miniature city with rotated streets, intersections, and city blocks', () => {
    const bounds = getGridBounds(STARTER_CITY.blocks);
    expect(bounds).toEqual({
      minX: -3,
      maxX: 3,
      minZ: -3,
      maxZ: 3,
      width: 7,
      depth: 7,
    });
    for (const [index, { pieceId, x, z, rotation }] of STARTER_CITY.blocks.entries()) {
      expect(planBlockPlacement(STARTER_CITY.blocks.slice(0, index), pieceId, { x, z }, rotation, null),
        `${pieceId} at ${x},${z}`).not.toBeNull();
    }

    const usedRotations = new Set(STARTER_CITY.blocks.map((block) => block.rotation));
    expect([...usedRotations].sort((a, b) => a - b)).toEqual([...BLOCK_ROTATIONS]);

    const usedPieces = new Set(STARTER_CITY.blocks.map((block) => block.pieceId));
    const showcase: RoadBlockPieceId[] = [
      'dirt-path-corner-wide', 'dirt-path-straight', 'empty-road', 'grass-road-pedestrian',
      'pavement-road-parking-smooth', 'pavement-road-parkings-smooth',
      'tree-pine', 'tree-oak-fall', 'rocks-grey', 'overhead-lights', 'grand-stand-covered',
      'barrier-red', 'barrier-white', 'pylon',
    ];
    for (const id of showcase) expect(usedPieces.has(id), id).toBe(true);
    for (const id of usedPieces) {
      expect(id).not.toMatch(/roundabout|^tunnel-open$|^terrain-(grass|sand)-block$/);
      if (ROAD_BLOCK_CATALOG[id].category === 'building') {
        expect(ROAD_BLOCK_CATALOG[id].generatedBuildingStyle).toBeDefined();
      }
    }

    const connectivity = validateRoadNetworkConnectivity(STARTER_CITY.blocks);
    expect(connectivity).toEqual({
      valid: true,
      drivableCellCount: 33,
      componentCount: 1,
      disconnectedOpenings: [],
    });

    // Verify open-city multi-route topology: edges > nodes - 1 implies multiple drivable loops/shortcuts.
    let directedEdges = 0;
    for (const block of STARTER_CITY.blocks) {
      directedEdges += getPlacedBlockConnections(block).length;
    }
    const undirectedEdges = directedEdges / 2;
    const independentCycles = undirectedEdges - connectivity.drivableCellCount + 1;
    expect(independentCycles).toBeGreaterThanOrEqual(4);
  });

  it('uses all four generated building styles and places ordered markers on distinct roads', () => {
    const buildings = STARTER_CITY.blocks.filter(({ pieceId }) => getRoadBlockPiece(pieceId)?.generatedBuildingStyle);
    expect(new Set(buildings.map(({ pieceId }) => pieceId)).size).toBe(4);
    expect(STARTER_CITY.markers).toEqual({
      startFinish: { x: -1, z: 3 },
      routeCheckpoints: [{ x: 0, z: 1 }, { x: 3, z: -1 }, { x: -1, z: -3 }, { x: -3, z: 1 }],
      repairSlots: [{ x: 2, z: 3 }, { x: 0, z: -1 }],
    });

    const flatMarkers = listCityMarkers(STARTER_CITY.markers);
    const startFinishMarkers = flatMarkers.filter((marker) => marker.type === 'start-finish');
    const routeCheckpoints = flatMarkers.filter((marker) => marker.type === 'route-checkpoint');
    const repairSlots = flatMarkers.filter((marker) => marker.type === 'repair-slot');

    expect(startFinishMarkers).toHaveLength(1);
    expect(routeCheckpoints.map((checkpoint) => checkpoint.order)).toEqual([1, 2, 3, 4]);
    expect(repairSlots).toHaveLength(2);

    const distinctCells = new Set<string>();
    for (const marker of flatMarkers) {
      const key = gridCoordKey(marker);
      expect(distinctCells.has(key)).toBe(false);
      distinctCells.add(key);

      expect(isOccupiedRoadCell(STARTER_CITY.blocks, marker)).toBe(true);
      const underlyingBlock = getBlockAt(STARTER_CITY.blocks, marker);
      expect(underlyingBlock).toBeDefined();
      expect(getRoadBlockPiece(underlyingBlock!.pieceId)?.drivable).toBe(true);
      expect(getMarkerAt(STARTER_CITY.markers, marker)).toEqual(marker);
    }
  });

  it('preserves the starter grid for every car choice and lets both split lanes pull away together', () => {
    const course = prepareRaceCourse(STARTER_CITY);
    // The pre-resize grid offsets are a position contract, not car widths.
    const slots = [
      [0.11, 0.11125, 0.1175, 0.125],
      [0.11125, 0.1125, 0.11875, 0.125],
      [0.1175, 0.11875, 0.125, 0.125],
      [0.125, 0.125, 0.125, 0.125],
    ];
    const choices: CarChoices[] = CAR_IDS.flatMap((first): CarChoices[] => [
      [first], ...CAR_IDS.map((second) => [first, second] as const),
    ]);
    const throttle = { accelerate: true, brake: false, left: false, right: false };
    for (const cars of choices) {
      let state = createRaceState(course, cars);
      const [first, second] = state.cars;
      expect(first.x).toBe(-1);
      expect(first.heading).toBe(Math.PI / 2);
      expect(isCarPoseClear(course, first, second)).toBe(true);
      if (second) {
        expect(second.x).toBe(first.x);
        expect(second.heading).toBe(first.heading);
        const lane = slots[CAR_IDS.indexOf(first.archetype)]![CAR_IDS.indexOf(second.archetype)]!;
        expect(first.z).toBe(3 - lane);
        expect(second.z).toBe(3 + lane);
        expect(isCarPoseClear(course, second)).toBe(true);
      } else {
        expect(first.z).toBe(3);
      }
      state = stepRace(course, state, [], state.prestartRemainingSeconds);
      for (let frame = 0; frame < 5; frame += 1) {
        state = stepRace(course, state, [throttle, throttle], 0.1);
      }
      state.cars.forEach((car, index) => {
        if (!car) return;
        expect(car.x).toBeGreaterThan(-0.75);
        expect(car.z).toBeCloseTo([first, second][index]!.z, 6);
        expect(car.checkpointsCleared).toBe(0);
      });
    }
  });

  it.each([['Time Trial', ['family']], ['split-screen', ['family', 'jeep']]] as const)(
    'drives the ordered starter lap to a finish in %s', (_mode, cars) => {
      const course = prepareRaceCourse(STARTER_CITY);
      let state = createRaceState(course, cars);
      // Junction centres of the signed route; play P1's pedals and steering only.
      const turns = [[0, 3], [0, 0], [3, 0], [3, -3], [-3, -3], [-3, 3], [-1, 3]] as const;
      let turn = 0;
      for (let tick = 0; tick < 4800 && state.winner === null && state.finishSeconds === null; tick += 1) {
        const car = state.cars[0];
        let [x, z] = turns[turn]!;
        if (turn < turns.length - 1 && Math.hypot(x - car.x, z - car.z) < 0.4) {
          [x, z] = turns[++turn]!;
        }
        const target = Math.atan2(x - car.x, car.z - z);
        const error = Math.atan2(Math.sin(target - car.heading), Math.cos(target - car.heading));
        state = stepRace(course, state, [{
          accelerate: car.speed < 0.7, brake: false, left: error < -0.07, right: error > 0.07,
        }], 1 / 120);
      }
      expect(state.cars[0].checkpointsCleared, `at turn ${turn}: ${JSON.stringify(state.cars[0])}`)
        .toBe(course.checkpoints.length);
      if (cars.length === 1) {
        expect(state.finishSeconds).toBeGreaterThan(0);
      } else {
        expect(state.winner).toBe(0);
        expect(state.cars[1]?.checkpointsCleared).toBe(0);
      }
    },
  );

  it('returns an independent deep copy from createStarterCity() for clean-session initialization', () => {
    const copy = createStarterCity();
    expect(copy).toEqual(STARTER_CITY);
    expect(copy).not.toBe(STARTER_CITY);
    expect(copy.blocks).not.toBe(STARTER_CITY.blocks);
    expect(copy.blocks.find((block) => block.slope)?.slope)
      .not.toBe(STARTER_CITY.blocks.find((block) => block.slope)?.slope);
    expect(copy.terrain).not.toBe(STARTER_CITY.terrain);
    expect(copy.terrain?.[0]?.corners).not.toBe(STARTER_CITY.terrain?.[0]?.corners);
    expect(copy.markers).not.toBe(STARTER_CITY.markers);
    expect(copy.markers.routeCheckpoints).not.toBe(STARTER_CITY.markers.routeCheckpoints);

    (copy.markers.routeCheckpoints as Array<{ x: number; z: number }>).reverse();
    expect(STARTER_CITY.markers.routeCheckpoints[0]).toEqual({ x: 0, z: 1 });
  });

  it('rejects cities missing Start / Finish, a route checkpoint, or a Repair slot', () => {
    const withoutStartFinish: CityDefinition = {
      ...createStarterCity(),
      markers: {
        ...STARTER_CITY.markers,
        startFinish: null,
      },
    };
    expect(validateCityMarkerPrerequisites(withoutStartFinish).valid).toBe(false);
    expect(validateCityMarkerPrerequisites(withoutStartFinish).errors.map((e) => e.code)).toContain(
      'missing-start-finish',
    );

    const withoutRouteCheckpoints: CityDefinition = {
      ...createStarterCity(),
      markers: {
        ...STARTER_CITY.markers,
        routeCheckpoints: [],
      },
    };
    expect(validateCityMarkerPrerequisites(withoutRouteCheckpoints).valid).toBe(false);
    expect(
      validateCityMarkerPrerequisites(withoutRouteCheckpoints).errors.map((e) => e.code),
    ).toContain('missing-route-checkpoint');

    const withoutRepairSlots: CityDefinition = {
      ...createStarterCity(),
      markers: {
        ...STARTER_CITY.markers,
        repairSlots: [],
      },
    };
    expect(validateCityMarkerPrerequisites(withoutRepairSlots).valid).toBe(false);
    expect(validateCityMarkerPrerequisites(withoutRepairSlots).errors.map((e) => e.code)).toContain(
      'missing-repair-slot',
    );
  });

  it('rejects markers placed on empty cells, non-road scenery cells, or already-marked road cells', () => {
    const emptyCell = { x: 10, z: 10 };
    expect(canPlaceMarkerAt(STARTER_CITY.blocks, STARTER_CITY.markers, emptyCell)).toBe(false);

    const onEmptyCell: CityDefinition = {
      ...createStarterCity(),
      markers: {
        ...STARTER_CITY.markers,
        repairSlots: [...STARTER_CITY.markers.repairSlots, emptyCell],
      },
    };
    expect(validateCityMarkerPrerequisites(onEmptyCell).errors.map((e) => e.code)).toContain(
      'marker-on-empty-cell',
    );

    const sceneryCell = { x: 2, z: -2 };
    expect(getBlockAt(STARTER_CITY.blocks, sceneryCell)?.pieceId).toBe('tree-pine');
    expect(canPlaceMarkerAt(STARTER_CITY.blocks, STARTER_CITY.markers, sceneryCell)).toBe(false);

    const onSceneryCell: CityDefinition = {
      ...createStarterCity(),
      markers: {
        ...STARTER_CITY.markers,
        repairSlots: [...STARTER_CITY.markers.repairSlots, sceneryCell],
      },
    };
    expect(validateCityMarkerPrerequisites(onSceneryCell).errors.map((e) => e.code)).toContain(
      'marker-on-non-road-cell',
    );

    const existingStartFinish = STARTER_CITY.markers.startFinish!;
    expect(canPlaceMarkerAt(STARTER_CITY.blocks, STARTER_CITY.markers, existingStartFinish)).toBe(
      false,
    );

    const duplicateCell: CityDefinition = {
      ...createStarterCity(),
      markers: {
        ...STARTER_CITY.markers,
        repairSlots: [...STARTER_CITY.markers.repairSlots, existingStartFinish],
      },
    };
    expect(validateCityMarkerPrerequisites(duplicateCell).errors.map((e) => e.code)).toContain(
      'duplicate-marker-cell',
    );
  });
});

describe('Starter city asset alignment', () => {
  it('verifies used GLBs, texture dependencies, seating, and transformed road mouths', async () => {
    const fs = await dynamicImport<NodeFsPromises>('node:fs/promises');
    const path = await dynamicImport<NodePathModule>('node:path');
    const url = await dynamicImport<NodeUrlModule>('node:url');

    const metaUrl = (import.meta as { readonly url: string }).url;
    const hereDir = path.dirname(url.fileURLToPath(metaUrl));
    const publicDir = path.resolve(hereDir, '../../public');
    const usedIds = new Set(STARTER_CITY.blocks.map((block) => block.pieceId));
    const verticesByPiece = new Map<string, Array<[number, number, number]>>();

    for (const id of usedIds) {
      const piece = ROAD_BLOCK_CATALOG[id];
      if (piece.generatedBuildingStyle) continue;
      const glbPath = path.resolve(publicDir, piece.modelUrl.slice(1));
      const rawBytes = (await fs.readFile(glbPath)) as Uint8Array;
      const glb = parseGlb(rawBytes);
      expect(glb.version).toBe(2);

      const images = glb.json.images ?? [];
      if (piece.textureUrl !== null) {
        expect(images.length).toBeGreaterThan(0);
        const catalogTexturePath = path.resolve(publicDir, piece.textureUrl.slice(1));
        const catalogTextureStat = await fs.stat(catalogTexturePath);
        expect(catalogTextureStat.isFile()).toBe(true);
        expect(catalogTextureStat.size).toBeGreaterThan(0);
      }
      for (const image of images) {
        if (image.uri && !image.uri.startsWith('data:')) {
          const stat = await fs.stat(path.resolve(path.dirname(glbPath), image.uri));
          expect(stat.isFile()).toBe(true);
          expect(stat.size).toBeGreaterThan(0);
        }
      }

      const vertices = extractGlbVertices(glb);
      expect(vertices.length).toBeGreaterThan(0);
      verticesByPiece.set(piece.id, vertices);

      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      for (const [vx, vy, vz] of vertices) {
        if (vx < minX) minX = vx;
        if (vy < minY) minY = vy;
        if (vz < minZ) minZ = vz;
        if (vx > maxX) maxX = vx;
        if (vy > maxY) maxY = vy;
        if (vz > maxZ) maxZ = vz;
      }

      expect(minX).toBeCloseTo(piece.bounds.min[0], 3);
      expect(minY).toBeCloseTo(piece.bounds.min[1], 3);
      expect(minZ).toBeCloseTo(piece.bounds.min[2], 3);
      expect(maxX).toBeCloseTo(piece.bounds.max[0], 3);
      expect(maxY).toBeCloseTo(piece.bounds.max[1], 3);
      expect(maxZ).toBeCloseTo(piece.bounds.max[2], 3);
      // Applying groundOffsetY seats every catalog model's base flush on Y = 0.
      expect(minY + (piece.groundOffsetY ?? 0)).toBeCloseTo(0, 3);
    }

    // Confirm that both ends of each declared road mouth exist on the seated GLB,
    // using the appropriate surface height for asphalt or dirt.
    for (const block of STARTER_CITY.blocks) {
      const { roadSurface, modelOffsetXZ } = ROAD_BLOCK_CATALOG[block.pieceId];
      if (!roadSurface) continue;
      const { position } = getBlockWorldTransform(block, STARTER_CITY.cellSize);
      const [dx, dz] = modelOffsetXZ ?? [0, 0];
      const vertices = verticesByPiece.get(block.pieceId)!
        .filter(([, y]) => Math.abs(y - roadSurface.y) < 0.005)
        .map(([x, , z]) => rotateLocalPointXZ({ x: x + dx, z: z + dz }, block.rotation));
      for (const { direction, from, to } of getPlacedRoadOpenings(block)) {
        for (const [x, z] of [from, to]) {
          expect(vertices.some((v) =>
            Math.hypot(position.x + v.x - x * GRID_CELL_SIZE, position.z + v.z - z * GRID_CELL_SIZE) < 0.005),
          `${block.pieceId} at ${gridCoordKey(block)}: ${direction} endpoint ${x},${z}`).toBe(true);
        }
      }
    }
  });
});
