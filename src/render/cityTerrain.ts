import * as THREE from 'three';
import { gridCoordKey, isDrivableBlock, type CityDefinition, type GridCoord, type PlacedRoadBlock } from '../city/index.js';
import type { GroundPolygon } from '../city/catalog.js';
import { getPlacedRoadSurface } from '../city/footprints.js';
import { PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from '../city/profile.js';

type SurfaceVertex = ReturnType<HeightProfile['terrainTriangles']>[number][number];
const CLIP_EPSILON = 1e-10;
export const PAVEMENT_COLOR = 0xc3b9ab;

/** Split a terrain facet against each edge of a convex road polygon. */
function subtractRoad(
  facet: readonly SurfaceVertex[], clip: GroundPolygon, cellSize: number,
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
  return outside;
}

function indexRoads(blocks: readonly PlacedRoadBlock[]) {
  const index = new Map<string, { coord: GridCoord; clips: { block: PlacedRoadBlock; polygon: GroundPolygon }[] }>();
  for (const block of blocks) {
    for (const polygon of getPlacedRoadSurface(block)?.polygons ?? []) {
      const xs = polygon.map(([x]) => x + 0.5);
      const zs = polygon.map(([, z]) => z + 0.5);
      for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x += 1) {
        for (let z = Math.floor(Math.min(...zs)); z < Math.ceil(Math.max(...zs)); z += 1) {
          const key = gridCoordKey({ x, z });
          const entry = { block, polygon };
          const bucket = index.get(key);
          if (bucket) bucket.clips.push(entry);
          else index.set(key, { coord: { x, z }, clips: [entry] });
        }
      }
    }
  }
  return index;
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
  const pavement: number[] = [];
  const curbs: number[] = [];
  const soil: number[] = [];
  const rock: number[] = [];
  const masonry: number[] = [];
  const roads = new Set(city.blocks.filter(isDrivableBlock).map(gridCoordKey));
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
    for (const triangle of profile.terrainTriangles(x, z)) {
      let facets: readonly (readonly SurfaceVertex[])[] = [triangle];
      for (const { block, polygon } of roadCells.get(key)?.clips ?? []) {
        // A separate elevated deck keeps its underlying terrain.
        if (triangle.every((p) => roadHeightOffset(block, city.cellSize, p.x, p.z) > p.y + lift + CLIP_EPSILON)) continue;
        facets = facets.flatMap((facet) => subtractRoad(facet, polygon, city.cellSize));
      }
      for (const facet of facets) {
        for (let i = 1; i < facet.length - 1; i += 1) {
          for (const p of [facet[0]!, facet[i]!, facet[i + 1]!]) {
            top.push(p.x, p.y + lift, p.z);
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

  for (const { x1, z1, x2, z2, a1, a2, b1, b2, cellX, cellZ } of profile.cliffs) {
    const east = x1 === x2;
    const roadside = roads.has(gridCoordKey({ x: cellX, z: cellZ })) ||
      roads.has(gridCoordKey({ x: cellX + Number(east), z: cellZ + Number(!east) }));

    function appendFace(
      px: number, pz: number, qx: number, qz: number,
      pa: number, pb: number, qa: number, qb: number,
    ): void {
      const lowP = Math.min(pa, pb);
      const lowQ = Math.min(qa, qb);
      const highP = Math.max(pa, pb);
      const highQ = Math.max(qa, qb);
      const joinP = THREE.MathUtils.lerp(lowP, highP, 0.72);
      const joinQ = THREE.MathUtils.lerp(lowQ, highQ, 0.8);
      function strip(positions: number[], pLow: number, qLow: number, pHigh: number, qHigh: number): void {
        if (pLow < pHigh) positions.push(px, pHigh, pz, px, pLow, pz, qx, qHigh, qz);
        if (qLow < qHigh) positions.push(qx, qHigh, qz, px, pLow, pz, qx, qLow, qz);
      }
      if (roadside) strip(masonry, lowP, lowQ, highP, highQ);
      else {
        strip(rock, lowP, lowQ, joinP, joinQ);
        strip(soil, joinP, joinQ, highP, highQ);
      }
    }

    // An edge with changing high sides tapers to zero at the intersection.
    if ((a1 - b1) * (a2 - b2) < 0) {
      const t = (a1 - b1) / (a1 - b1 - a2 + b2);
      const mx = THREE.MathUtils.lerp(x1, x2, t);
      const mz = THREE.MathUtils.lerp(z1, z2, t);
      const my = THREE.MathUtils.lerp(a1, a2, t);
      appendFace(x1, z1, mx, mz, a1, b1, my, my);
      appendFace(mx, mz, x2, z2, my, my, a2, b2);
    } else {
      appendFace(x1, z1, x2, z2, a1, b1, a2, b2);
    }
  }

  function addMesh(name: string, positions: number[], material: THREE.Material, castShadow = true): void {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    group.add(mesh);
  }

  if (turf.length) {
    addMesh('terrain-grass-facets', turf, groundMaterial ?? new THREE.MeshLambertMaterial({ color: 0x4b7454 }));
  }
  if (pavement.length) {
    const material = pavementMaterial ?? new THREE.MeshLambertMaterial({ color: PAVEMENT_COLOR });
    addMesh('terrain-pavement', pavement, material);
    addMesh('terrain-pavement-curbs', curbs, material, false);
  }
  if (rock.length) addMesh('terrain-cliff-rock', rock, cliffMaterial(0x827667));
  if (soil.length) addMesh('terrain-cliff-soil', soil, cliffMaterial(0x8e6748));
  if (masonry.length) addMesh('terrain-retaining-walls', masonry, cliffMaterial(0x9b8e79));
  return group;
}

function cliffMaterial(color: number): THREE.Material {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.12,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
}
