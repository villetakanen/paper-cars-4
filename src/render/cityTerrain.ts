import * as THREE from 'three';
import { gridCoordKey, type CityDefinition } from '../city/index.js';
import { GRAVEL_OUTLINES } from '../city/cityKitRoads.js';
import { placePolygons } from '../city/footprints.js';
import type { GroundPolygon } from '../city/catalog.js';
import { PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from '../city/profile.js';
import { addTerrainCliffs } from './terrainCliffs.js';
import { createTerrainGrassNormals } from './terrainGrassNormals.js';
import { indexRoads } from './terrainRoadIndex.js';

type SurfaceVertex = ReturnType<HeightProfile['terrainTriangles']>[number][number];
const CLIP_EPSILON = 1e-10;
export const PAVEMENT_COLOR = 0xfcfcfd; // City Kit Roads pavement swatch

/** Split a terrain facet against each edge of a convex road polygon. */
function subtractRoad(
  facet: readonly SurfaceVertex[], clip: GroundPolygon, cellSize: number, inside?: number[],
): readonly (readonly SurfaceVertex[])[] {
  let area = 0;
  for (const [i, [x, z]] of clip.entries()) {
    const [nx, nz] = clip[(i + 1) % clip.length]!;
    area += x * nz - z * nx;
  }
  const winding = Math.sign(area);
  if (!winding) return [facet];
  const outside: SurfaceVertex[][] = [];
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
      (da >= 0 ? kept : removed).push(a);
      if (Math.abs(da) <= CLIP_EPSILON || Math.abs(db) <= CLIP_EPSILON || (da > 0) === (db > 0)) {
        if (Math.abs(da) <= CLIP_EPSILON) (da >= 0 ? removed : kept).push(a);
        continue;
      }
      const t = da / (da - db);
      const point = {
        x: THREE.MathUtils.lerp(a.x, b.x, t),
        y: THREE.MathUtils.lerp(a.y, b.y, t),
        z: THREE.MathUtils.lerp(a.z, b.z, t),
      };
      kept.push(point);
      removed.push(point);
    }
    if (removed.length >= 3) outside.push(removed);
    if (kept.length < 3) return [facet];
    remainder = kept;
  }
  if (inside) {
    for (let i = 1; i < remainder.length - 1; i++) {
      for (const p of [remainder[0]!, remainder[i]!, remainder[i + 1]!]) inside.push(p.x, p.y, p.z);
    }
  }
  return outside;
}

export function createCityTerrain(
  city: Pick<CityDefinition, 'blocks' | 'cellSize' | 'terrain'>,
  profile: HeightProfile,
  groundMaterial?: THREE.Material,
  pavementMaterial?: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'city-terrain';
  const turf: number[] = [];
  const gravel: number[] = [];
  const turfNormals: number[] = [];
  const pavement: number[] = [];
  const curbs: number[] = [];
  const grassNormals = profile.terrainCells.length ? createTerrainGrassNormals(profile, city.cellSize) : undefined;
  const normal = new THREE.Vector3();
  const lawns = new Set(city.blocks.filter(({ pieceId }) => pieceId === 'terrain-grass').map(gridCoordKey));
  const painted = (city.terrain ?? []).filter(({ paint }) => paint === 'pavement');
  const paved = new Set(painted.map(gridCoordKey));
  const roadCells = indexRoads(city.blocks);
  const cells = new Map([...profile.terrainCells, ...painted].map((cell) => [gridCoordKey(cell), cell]));
  for (const [key, { coord }] of roadCells) cells.set(key, coord);

  for (const [key, { x, z }] of cells) {
    const isPaved = paved.has(key);
    if (!isPaved && lawns.has(key)) continue;
    const lift = isPaved ? PAVEMENT_HEIGHT : 0;
    const top = isPaved ? pavement : turf;
    const cellNormals = isPaved ? undefined : grassNormals?.(x, z);
    const clips = roadCells.get(key)?.clips ?? [];
    const shoulders = isPaved ? [] : [...new Set(clips.map(c => c.block))].flatMap(block => {
      if (profile.cutRoads.has(block) || !Object.hasOwn(GRAVEL_OUTLINES, block.pieceId)) return [];
      const outlines = GRAVEL_OUTLINES[block.pieceId as keyof typeof GRAVEL_OUTLINES];
      return [{ block, polygons: placePolygons(outlines, block) }];
    });
    for (const triangle of profile.terrainTriangles(x, z)) {
      let facets: readonly (readonly SurfaceVertex[])[] = [triangle];
      for (const { block, polygon } of clips) {
        // A separate elevated deck keeps its underlying terrain; a cut takes the
        // entire drivable footprint, including any parts already level with the deck.
        if (!profile.cutRoads.has(block) &&
          triangle.every((p) => roadHeightOffset(block, city.cellSize, p.x, p.z) > p.y + lift + CLIP_EPSILON)) continue;
        facets = facets.flatMap((facet) => subtractRoad(facet, polygon, city.cellSize));
      }
      // Split the remaining grass facets at the shoulder, preserving their
      // exact slope. A suspended deck must leave the valley floor alone.
      for (const { block, polygons } of shoulders) {
        if (triangle.every(p => roadHeightOffset(block, city.cellSize, p.x, p.z) > p.y + CLIP_EPSILON)) continue;
        for (const polygon of polygons) {
          facets = facets.flatMap(facet => subtractRoad(facet, polygon, city.cellSize, gravel));
        }
      }
      const sampleNormal = facets.length ? cellNormals?.(triangle) : undefined;
      for (const facet of facets) {
        for (let i = 1; i < facet.length - 1; i += 1) {
          for (const p of [facet[0]!, facet[i]!, facet[i + 1]!]) {
            top.push(p.x, p.y + lift, p.z);
            if (sampleNormal) {
              sampleNormal(p, normal);
              turfNormals.push(normal.x, normal.y, normal.z);
            }
          }
        }
        if (!isPaved) continue;
        // The curb connects the raised paint to the local terrain plane.
        for (const [i, a] of facet.entries()) {
          const b = facet[(i + 1) % facet.length]!;
          curbs.push(
            a.x, a.y + lift, a.z, a.x, a.y, a.z, b.x, b.y + lift, b.z,
            a.x, a.y, a.z, b.x, b.y, b.z, b.x, b.y + lift, b.z,
          );
        }
      }
    }
  }

  function addMesh(
    name: string, positions: number[], material: THREE.Material, castShadow = true, normals?: number[],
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

  if (turf.length) {
    addMesh('terrain-grass-facets', turf, groundMaterial ?? new THREE.MeshLambertMaterial({ color: 0x4b7454 }),
      true, turfNormals);
  }
  if (gravel.length) {
    addMesh('terrain-gravel', gravel, new THREE.MeshLambertMaterial({ color: 0xb3ada1 }), false);
  }
  if (pavement.length) {
    const material = pavementMaterial ?? new THREE.MeshLambertMaterial({ color: PAVEMENT_COLOR });
    addMesh('terrain-pavement', pavement, material);
    addMesh('terrain-pavement-curbs', curbs, material, false);
  }
  addTerrainCliffs(group, city, profile, roadCells);
  return group;
}
