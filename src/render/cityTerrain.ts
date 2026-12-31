import * as THREE from 'three';
import { gridCoordKey, type CityDefinition, type GridCoord } from '../city/index.js';
import { GRAVEL_OUTLINES } from '../city/cityKitRoads.js';
import { cellOverlaps, getPlacedGroundPolygons, groundContainsPoint, placePolygons } from '../city/footprints.js';
import type { GroundPolygon } from '../city/catalog.js';
import { PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from '../city/profile.js';
import type { TerrainPaint } from '../city/terrain.js';
import { addTerrainCliffs } from './terrainCliffs.js';
import { createTerrainGrassNormals } from './terrainGrassNormals.js';
import { createTerrainMaterial, TERRAIN_COLORS } from './terrainMaterials.js';
import { indexRoads } from './terrainRoadIndex.js';

type SurfaceVertex = ReturnType<HeightProfile['terrainTriangles']>[number][number];
type Facet = readonly SurfaceVertex[];
type SurfaceBatch = {
  material: TerrainPaint | 'gravel';
  inactive: boolean;
  positions: number[];
  normals: number[];
  curbs: number[];
};

const CLIP_EPSILON = 1e-10;
const GRAVEL_COLOR = 0xb3ada1;
const UP = new THREE.Vector3(0, 1, 0);

/** Intersect with a convex grid polygon, optionally returning the outside pieces. */
export function clipFacet(
  facet: Facet, clip: GroundPolygon, cellSize: number, outside?: Facet[],
): Facet {
  let area = 0;
  for (const [i, [x, z]] of clip.entries()) {
    const [nx, nz] = clip[(i + 1) % clip.length]!;
    area += x * nz - z * nx;
  }
  const winding = Math.sign(area);
  if (!winding) return [];
  let remainder = facet;
  for (const [i, [x, z]] of clip.entries()) {
    const [nx, nz] = clip[(i + 1) % clip.length]!;
    const distance = (p: SurfaceVertex) => winding * ((nx - x) * (p.z / cellSize - z) - (nz - z) * (p.x / cellSize - x));
    const kept: SurfaceVertex[] = [];
    const removed: SurfaceVertex[] = [];
    for (const [j, a] of remainder.entries()) {
      const b = remainder[(j + 1) % remainder.length]!;
      const da = distance(a);
      const db = distance(b);
      if (da >= -CLIP_EPSILON) kept.push(a);
      if (outside && da <= CLIP_EPSILON) removed.push(a);
      if (Math.abs(da) <= CLIP_EPSILON || Math.abs(db) <= CLIP_EPSILON || (da > 0) === (db > 0)) continue;
      const t = da / (da - db);
      const point = {
        x: THREE.MathUtils.lerp(a.x, b.x, t),
        y: THREE.MathUtils.lerp(a.y, b.y, t),
        z: THREE.MathUtils.lerp(a.z, b.z, t),
      };
      kept.push(point);
      if (outside) removed.push(point);
    }
    if (kept.length < 3) return [];
    if (removed.length >= 3) outside?.push(removed);
    remainder = kept;
  }
  return remainder;
}

function subtractFootprint(
  facet: Facet, polygon: GroundPolygon, cellSize: number, shoulder?: (inside: Facet) => void,
): Facet[] {
  const outside: Facet[] = [];
  const inside = clipFacet(facet, polygon, cellSize, outside);
  if (!inside.length) return [facet];
  shoulder?.(inside);
  return outside;
}

function appendFacet(
  facet: Facet, batch: SurfaceBatch, lift: number, sampleNormal: (vertex: SurfaceVertex) => THREE.Vector3,
): void {
  const a = facet[0]!;
  for (let i = 1; i < facet.length - 1; i += 1) {
    const b = facet[i]!;
    const c = facet[i + 1]!;
    if ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) <= 0) continue;
    for (const p of [a, b, c]) {
      batch.positions.push(p.x, p.y + lift, p.z);
      const { x, y, z } = sampleNormal(p);
      batch.normals.push(x, y, z);
    }
  }
}

function occupiedCells(blocks: CityDefinition['blocks']): Map<string, GridCoord> {
  const cells = new Map<string, GridCoord>();
  for (const block of blocks) {
    for (const polygon of getPlacedGroundPolygons(block)) {
      const xs = polygon.map(([x]) => x + 0.5);
      const zs = polygon.map(([, z]) => z + 0.5);
      for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x += 1) {
        for (let z = Math.floor(Math.min(...zs)); z < Math.ceil(Math.max(...zs)); z += 1) {
          const cell = { x, z };
          const key = gridCoordKey(cell);
          if (!cells.has(key) && cellOverlaps([polygon], cell)) cells.set(key, cell);
        }
      }
    }
  }
  return cells;
}

export function createCityTerrain(
  city: Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>,
  profile: HeightProfile,
  groundMaterial?: THREE.Material,
  pavementMaterial?: THREE.Material,
  builder = false,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'city-terrain';
  const batches = new Map<string, SurfaceBatch>();
  const { blocks, cellSize, terrain = [] } = city;
  const { surfaceContours } = profile;
  const terrainNormals = profile.terrainCells.length ? createTerrainGrassNormals(profile, cellSize) : undefined;
  const normal = new THREE.Vector3();
  const lawns = new Set(blocks.filter(({ pieceId }) => pieceId === 'terrain-grass').map(gridCoordKey));
  const roadCells = indexRoads(blocks);
  const blocksByCell = builder ? occupiedCells(blocks) : new Map<string, GridCoord>();
  const tiles = new Set(terrain.map(gridCoordKey));
  const cells = new Map(profile.terrainCells.map(cell => [gridCoordKey(cell), cell]));
  for (const [key, coord] of blocksByCell) cells.set(key, coord);
  for (const [key, { coord }] of roadCells) cells.set(key, coord);
  for (const tile of terrain) {
    cells.set(gridCoordKey(tile), tile);
    if (!tile.paint || tile.paint === 'grass') continue;
    // A material can cross into the eight neighbouring cells, including flat unrecorded ground.
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const cell = { x: tile.x + dx, z: tile.z + dz };
        cells.set(gridCoordKey(cell), cell);
      }
    }
  }

  function getBatch(material: SurfaceBatch['material'], inactive: boolean): SurfaceBatch {
    const key = inactive ? `${material}-inactive` : material;
    let batch = batches.get(key);
    if (!batch) {
      batch = { material, inactive, positions: [], normals: [], curbs: [] };
      batches.set(key, batch);
    }
    return batch;
  }

  for (const [key, { x, z }] of cells) {
    const inactive = builder && !tiles.has(key) && !blocksByCell.has(key);
    const regions = surfaceContours.regions(x, z);
    const cellNormals = terrainNormals?.(x, z);
    const clips = roadCells.get(key)?.clips ?? [];
    const shoulders = [...new Set(clips.map(c => c.block))].flatMap(block => {
      if (profile.cutRoads.has(block) || !Object.hasOwn(GRAVEL_OUTLINES, block.pieceId)) return [];
      const outlines = GRAVEL_OUTLINES[block.pieceId as keyof typeof GRAVEL_OUTLINES];
      return [{ block, polygons: placePolygons(outlines, block) }];
    });

    for (const triangle of profile.terrainTriangles(x, z)) {
      const interpolateNormal = cellNormals?.(triangle);
      const sampleNormal = interpolateNormal ? (p: SurfaceVertex) => interpolateNormal(p, normal) : () => UP;
      for (const { material, polygon } of regions) {
        if (material === 'grass' && lawns.has(key)) continue;
        const region = regions.length === 1 ? triangle : clipFacet(triangle, polygon, cellSize);
        if (!region.length) continue;
        const lift = material === 'pavement' ? PAVEMENT_HEIGHT : 0;
        const batch = getBatch(material, inactive);
        let facets: Facet[] = [region];
        for (const { block, polygon } of clips) {
          // A separate elevated deck keeps its underlying terrain. A cut takes
          // the full driving footprint, including any parts already level with it.
          if (!profile.cutRoads.has(block) &&
            triangle.every(p => roadHeightOffset(block, cellSize, p.x, p.z) > p.y + lift + CLIP_EPSILON)) continue;
          facets = facets.flatMap(facet => subtractFootprint(facet, polygon, cellSize));
        }
        // Gravel remains part of the roadside dressing where the verge is grass.
        if (material === 'grass') {
          for (const { block, polygons } of shoulders) {
            if (triangle.every(p => roadHeightOffset(block, cellSize, p.x, p.z) > p.y + CLIP_EPSILON)) continue;
            for (const polygon of polygons) {
              facets = facets.flatMap(facet => subtractFootprint(facet, polygon, cellSize, inside =>
                appendFacet(inside, getBatch('gravel', inactive), 0, sampleNormal)));
            }
          }
        }
        for (const facet of facets) {
          appendFacet(facet, batch, lift, sampleNormal);
          if (lift) appendCurbs(facet, batch.curbs);
        }
      }
    }
  }

  function appendCurbs(facet: Facet, curbs: number[]): void {
    // Bridge only an exposed boundary. Interior tessellation and same-material
    // cell edges do not have a curb.
    for (const [i, a] of facet.entries()) {
      const b = facet[(i + 1) % facet.length]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length <= CLIP_EPSILON) continue;
      const step = cellSize * 1e-6 / length;
      const x = (a.x + b.x) / 2 - dz * step;
      const z = (a.z + b.z) / 2 + dx * step;
      const y = (a.y + b.y) / 2;
      const probe = { x: x / cellSize, z: z / cellSize };
      const key = gridCoordKey({ x: Math.floor(probe.x + 0.5), z: Math.floor(probe.z + 0.5) });
      if (surfaceContours.materialAt(probe.x, probe.z) === 'pavement' &&
          Math.abs(profile.terrainOffset(x, z) - y) < cellSize * 1e-5 &&
          !(roadCells.get(key)?.clips.some(({ block, polygon }) =>
            groundContainsPoint([polygon], probe) && (profile.cutRoads.has(block) ||
              roadHeightOffset(block, cellSize, x, z) <= y + PAVEMENT_HEIGHT + CLIP_EPSILON)))) continue;
      curbs.push(
        a.x, a.y + PAVEMENT_HEIGHT, a.z, a.x, a.y, a.z, b.x, b.y + PAVEMENT_HEIGHT, b.z,
        a.x, a.y, a.z, b.x, b.y, b.z, b.x, b.y + PAVEMENT_HEIGHT, b.z,
      );
    }
  }

  function addMesh(
    name: string, positions: number[], material: THREE.Material, castShadow: boolean, normals?: number[],
  ): void {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    if (normals?.length) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    else geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    group.add(mesh);
  }

  for (const { material: paint, inactive, positions, normals, curbs } of batches.values()) {
    if (!positions.length) continue;
    const name = paint === 'grass' ? 'terrain-grass-facets' : `terrain-${paint}`;
    const suffix = inactive ? '-inactive' : '';
    const source = paint === 'grass' ? groundMaterial : paint === 'gravel' ? undefined : pavementMaterial;
    const color = paint === 'gravel' ? GRAVEL_COLOR : TERRAIN_COLORS[paint];
    const nativePaint = paint === 'grass' || paint === 'pavement';
    const material = !inactive && nativePaint && source
      ? source : createTerrainMaterial(color, source, inactive, !nativePaint);
    addMesh(name + suffix, positions, material, paint !== 'gravel', normals);
    if (curbs.length) addMesh('terrain-pavement-curbs' + suffix, curbs, material, false);
  }
  addTerrainCliffs(group, city, profile, roadCells);
  return group;
}
