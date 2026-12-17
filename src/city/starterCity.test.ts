import { describe, expect, it } from 'vitest';
import {
  BLOCK_ROTATIONS,
  BUILDING_BLOCK_PIECES,
  DRIVABLE_ROAD_BLOCK_PIECES,
  GRID_CELL_SIZE,
  KENNEY_ROAD_BLOCK_KIT_PROVENANCE,
  NATURE_KIT_GROUND_OFFSET_Y,
  ROAD_BLOCK_ASSET_BASE_URL,
  ROAD_BLOCK_CATALOG,
  ROAD_BLOCK_CATEGORIES,
  ROAD_BLOCK_PIECES,
  ROAD_SURFACE_Y,
  SCENERY_BLOCK_PIECES,
  STARTER_CITY,
  canPlaceMarkerAt,
  createStarterCity,
  getBlockAt,
  getBlockWorldTransform,
  getGridBounds,
  getMarkerAt,
  getPlacedBlockConnections,
  getRoadBlockPiece,
  getRoadBlockPiecesByCategory,
  gridCoordKey,
  hasMarkerPrerequisites,
  isOccupiedRoadCell,
  listCityMarkers,
  rotateLocalPointXZ,
  stepGridCoord,
  validateCityMarkerPrerequisites,
  validateRoadNetworkConnectivity,
  type CardinalDirection,
  type CityDefinition,
} from './index.js';

interface NodeFsPromises {
  readFile(path: string, encoding?: string): Promise<Uint8Array | string>;
  readdir(path: string): Promise<string[]>;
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
    expect(STARTER_CITY.blocks).toHaveLength(49);

    const usedRotations = new Set(STARTER_CITY.blocks.map((block) => block.rotation));
    expect([...usedRotations].sort((a, b) => a - b)).toEqual([...BLOCK_ROTATIONS]);

    const usedPieces = new Set(STARTER_CITY.blocks.map((block) => block.pieceId));
    expect(usedPieces.has('pavement-road')).toBe(true);
    expect(usedPieces.has('pavement-road-corner')).toBe(true);
    expect(usedPieces.has('pavement-road-junction')).toBe(true);
    expect(usedPieces.has('pavement-road-crossing')).toBe(true);
    expect(usedPieces.has('grass-road')).toBe(true);
    expect(usedPieces.has('grass-road-transition')).toBe(true);
    expect(usedPieces.has('tunnel-open')).toBe(true);
    expect(usedPieces.has('terrain-sand-block')).toBe(false);
    expect(usedPieces.has('terrain-grass')).toBe(true);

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

  it('replaces the eight original starter building stand-ins and preserves ordered markers', () => {
    const buildings = STARTER_CITY.blocks.filter(({ pieceId }) => getRoadBlockPiece(pieceId)?.generatedBuildingStyle);
    expect(buildings.map(gridCoordKey)).toEqual(['-1,-1', '1,-1', '-2,1', '1,1', '2,1', '-2,2', '-1,2', '2,2']);
    expect(new Set(buildings.map(({ pieceId }) => pieceId)).size).toBe(4);
    expect(STARTER_CITY.markers).toEqual({
      startFinish: { x: -1, z: 3 },
      routeCheckpoints: [{ x: -3, z: 1 }, { x: -1, z: -3 }, { x: 3, z: -1 }, { x: 0, z: 1 }],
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

  it('returns an independent deep copy from createStarterCity() for clean-session initialization', () => {
    const copy = createStarterCity();
    expect(copy).toEqual(STARTER_CITY);
    expect(copy).not.toBe(STARTER_CITY);
    expect(copy.blocks).not.toBe(STARTER_CITY.blocks);
    expect(copy.markers).not.toBe(STARTER_CITY.markers);
    expect(copy.markers.routeCheckpoints).not.toBe(STARTER_CITY.markers.routeCheckpoints);

    (copy.markers.routeCheckpoints as Array<{ x: number; z: number }>).reverse();
    expect(STARTER_CITY.markers.routeCheckpoints[0]).toEqual({ x: -3, z: 1 });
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

    const sceneryCell = { x: -1, z: -2 }; // raised park terrace
    expect(getBlockAt(STARTER_CITY.blocks, sceneryCell)?.pieceId).toBe('terrain-grass-block');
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

describe('Vendored Kenney catalog GLB assets, bounds conventions & world-space orientation', () => {
  it('verifies vendored GLBs, textureUrl, groundOffsetY seating, and aligned road borders', async () => {
    const fs = await dynamicImport<NodeFsPromises>('node:fs/promises');
    const path = await dynamicImport<NodePathModule>('node:path');
    const url = await dynamicImport<NodeUrlModule>('node:url');

    const metaUrl = (import.meta as { readonly url: string }).url;
    const hereDir = path.dirname(url.fileURLToPath(metaUrl));
    const publicDir = path.resolve(hereDir, '../../public');
    const roadKitDir = path.resolve(publicDir, 'assets/kenney/road-block-kit');

    expect(ROAD_BLOCK_CATEGORIES).toEqual(['road', 'building', 'scenery']);
    expect(getRoadBlockPiecesByCategory('road')).toBe(DRIVABLE_ROAD_BLOCK_PIECES);
    expect(getRoadBlockPiecesByCategory('building')).toBe(BUILDING_BLOCK_PIECES);
    expect(getRoadBlockPiecesByCategory('scenery')).toBe(SCENERY_BLOCK_PIECES);
    expect(DRIVABLE_ROAD_BLOCK_PIECES).toHaveLength(12);
    expect(BUILDING_BLOCK_PIECES.map((piece) => piece.id)).toEqual([
      'building-rowhouse',
      'building-shopfront',
      'building-cottage',
      'building-corner-house',
    ]);
    expect(SCENERY_BLOCK_PIECES.map((piece) => piece.id)).toEqual([
      'terrain-grass',
      'terrain-grass-block',
      'terrain-sand-block',
      'tree-oak-fall',
      'tree-detailed-fall',
      'tree-default-fall',
      'tree-fat-fall',
      'tree-simple-fall',
      'tree-small-fall',
      'tree-tall-fall',
      'tree-cone-fall',
    ]);

    // 1. CC0 license & attribution file present.
    const licensePath = path.resolve(
      publicDir,
      KENNEY_ROAD_BLOCK_KIT_PROVENANCE.licenseFileUrl.slice(1),
    );
    const licenseText = (await fs.readFile(licensePath, 'utf8')) as string;
    expect(licenseText).toContain('Road Block Kit (2.0)');
    expect(licenseText).toContain('Kenney');
    expect(licenseText).toContain('CC0');

    // 2. Starter uses the Road Block Kit except for sand (still valid in saved cities).
    const roadKitPieces = ROAD_BLOCK_PIECES.filter((piece) =>
      piece.modelUrl.startsWith(`${ROAD_BLOCK_ASSET_BASE_URL}/`),
    );
    const usedIds = new Set(STARTER_CITY.blocks.map((block) => block.pieceId));
    expect(roadKitPieces.filter((piece) => !usedIds.has(piece.id)).map((piece) => piece.id)).toEqual(['terrain-sand-block']);

    const dirEntries = await fs.readdir(roadKitDir);
    const vendoredRoadGlbs = dirEntries.filter((entry) => entry.endsWith('.glb')).sort();
    const expectedRoadGlbs = roadKitPieces.map((piece) => `${piece.id}.glb`).sort();
    expect(vendoredRoadGlbs).toEqual(expectedRoadGlbs);

    // 3. Parse only the vendored catalog pieces; generated styles have no GLB.
    const verticesByPiece = new Map<string, Array<[number, number, number]>>();

    for (const piece of ROAD_BLOCK_PIECES.filter((entry) => !entry.generatedBuildingStyle)) {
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
        for (const image of images) {
          if (image.uri) {
            const resolvedTexture = path.resolve(path.dirname(glbPath), image.uri);
            const stat = await fs.stat(resolvedTexture);
            expect(stat.isFile()).toBe(true);
            expect(stat.size).toBeGreaterThan(0);
          }
        }
        expect(piece.groundOffsetY).toBeUndefined();
      } else {
        expect(images).toEqual([]);
        expect(piece.groundOffsetY).toBe(NATURE_KIT_GROUND_OFFSET_Y);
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

    // 4. Transform actual GLB asphalt vertices (y == ROAD_SURFACE_Y) of every placed road block in
    // STARTER_CITY into world space via getBlockWorldTransform + rotateLocalPointXZ, and verify
    // that connected neighbors physically meet at the shared cell boundary!
    const hasWorldRoadVerticesAtBorder = (
      block: (typeof STARTER_CITY.blocks)[number],
      direction: CardinalDirection,
    ): boolean => {
      const transform = getBlockWorldTransform(block, STARTER_CITY.cellSize);
      const localVerts = verticesByPiece.get(block.pieceId) ?? [];
      const borderX =
        direction === 'east'
          ? transform.position.x + 0.5
          : direction === 'west'
            ? transform.position.x - 0.5
            : null;
      const borderZ =
        direction === 'south'
          ? transform.position.z + 0.5
          : direction === 'north'
            ? transform.position.z - 0.5
            : null;

      let matchingAsphaltVertices = 0;
      for (const [lx, ly, lz] of localVerts) {
        if (Math.abs(ly - ROAD_SURFACE_Y) > 0.005) {
          continue;
        }
        const rotated = rotateLocalPointXZ({ x: lx, z: lz }, block.rotation);
        const wx = transform.position.x + rotated.x;
        const wz = transform.position.z + rotated.z;

        if (
          borderX !== null &&
          Math.abs(wx - borderX) < 0.005 &&
          Math.abs(wz - transform.position.z) <= 0.26
        ) {
          matchingAsphaltVertices += 1;
        }
        if (
          borderZ !== null &&
          Math.abs(wz - borderZ) < 0.005 &&
          Math.abs(wx - transform.position.x) <= 0.26
        ) {
          matchingAsphaltVertices += 1;
        }
      }
      return matchingAsphaltVertices >= 2;
    };

    for (const block of STARTER_CITY.blocks) {
      if (!ROAD_BLOCK_CATALOG[block.pieceId].drivable) {
        continue;
      }
      const openings = getPlacedBlockConnections(block);
      for (const direction of ['north', 'east', 'south', 'west'] as const) {
        const expectedOpen = openings.includes(direction);
        expect(hasWorldRoadVerticesAtBorder(block, direction)).toBe(expectedOpen);
        if (expectedOpen) {
          const neighborCoord = stepGridCoord(block, direction);
          const neighbor = getBlockAt(STARTER_CITY.blocks, neighborCoord)!;
          expect(neighbor).toBeDefined();
        }
      }
    }
  });
});
