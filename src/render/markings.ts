import * as THREE from 'three';
import { ROAD_SURFACE_Y, type CityDefinition } from '../city/index.js';
import {
  MARKING_CATALOG,
  MARKING_SURFACE_LIFT,
  findRoadDecksCoveringPoint,
  getPlacedMarkingShapes,
  type PlacedMarking,
} from '../city/markings.js';
import { HEIGHT_STEP, PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from '../city/profile.js';
import { clipFacet } from './cityTerrain.js';
import { disposeObject3DResources } from './dispose.js';
import type { GraphicStyle } from './graphicStyle.js';

export interface CreateMarkingMeshOptions {
  readonly opacity?: number;
  readonly interactive?: boolean;
}

function sampleMarkingY(
  marking: PlacedMarking,
  wx: number,
  wz: number,
  city: Pick<CityDefinition, 'blocks' | 'cellSize'>,
  profile: HeightProfile,
): number {
  const lift = MARKING_SURFACE_LIFT * city.cellSize;
  if (marking.surface.kind === 'road') {
    const point = { x: wx / city.cellSize, z: wz / city.cellSize };
    const road = findRoadDecksCoveringPoint(city.blocks, point, marking.surface.elevation)[0];
    if (road) {
      return roadHeightOffset(road, city.cellSize, wx, wz) + ROAD_SURFACE_Y + lift;
    }
    return marking.surface.elevation * HEIGHT_STEP + ROAD_SURFACE_Y + lift;
  }
  const paint = profile.surfaceContours.materialAt(wx / city.cellSize, wz / city.cellSize);
  const surfaceLift = paint === 'pavement' ? PAVEMENT_HEIGHT : 0;
  return profile.terrainOffset(wx, wz) + surfaceLift + lift;
}

/**
 * Builds a single visual-only marking mesh aligned to its surface (terrain or chosen road deck).
 * Shared between Builder committed view, Builder preview, thumbnails, and Mode 2 / Free Drive.
 */
export function createMarkingMesh(
  marking: PlacedMarking,
  city: Pick<CityDefinition, 'blocks' | 'cellSize'>,
  profile: HeightProfile,
  style: GraphicStyle,
  options: CreateMarkingMeshOptions = {},
): THREE.Mesh {
  const def = MARKING_CATALOG[marking.id];
  const shapes = getPlacedMarkingShapes(marking);
  const positions: number[] = [];
  const { cellSize } = city;
  const lift = MARKING_SURFACE_LIFT * cellSize;

  const pushUpwardTriangle = (
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
  ): void => {
    const crossY = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
    if (Math.abs(crossY) <= 1e-12) return;
    // Ensure upward (+Y) triangle winding regardless of polygon source winding.
    if (crossY >= 0) {
      positions.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
    } else {
      positions.push(x0, y0, z0, x2, y2, z2, x1, y1, z1);
    }
  };

  if (marking.surface.kind === 'terrain') {
    for (const poly of shapes) {
      if (poly.length < 3) continue;
      let minGX = Infinity;
      let maxGX = -Infinity;
      let minGZ = Infinity;
      let maxGZ = -Infinity;
      for (const [gx, gz] of poly) {
        if (gx < minGX) minGX = gx;
        if (gx > maxGX) maxGX = gx;
        if (gz < minGZ) minGZ = gz;
        if (gz > maxGZ) maxGZ = gz;
      }
      const minCellX = Math.floor(minGX + 0.5 - 1e-7);
      const maxCellX = Math.floor(maxGX + 0.5 + 1e-7);
      const minCellZ = Math.floor(minGZ + 0.5 - 1e-7);
      const maxCellZ = Math.floor(maxGZ + 0.5 + 1e-7);
      const minWX = minGX * cellSize;
      const maxWX = maxGX * cellSize;
      const minWZ = minGZ * cellSize;
      const maxWZ = maxGZ * cellSize;

      for (let cx = minCellX; cx <= maxCellX; cx += 1) {
        for (let cz = minCellZ; cz <= maxCellZ; cz += 1) {
          const regions = profile.surfaceContours.regions(cx, cz);
          const triangles = profile.terrainTriangles(cx, cz);
          for (const triangle of triangles) {
            const [t0, t1, t2] = triangle;
            if (
              Math.max(t0.x, t1.x, t2.x) < minWX - 1e-7
              || Math.min(t0.x, t1.x, t2.x) > maxWX + 1e-7
              || Math.max(t0.z, t1.z, t2.z) < minWZ - 1e-7
              || Math.min(t0.z, t1.z, t2.z) > maxWZ + 1e-7
            ) {
              continue;
            }
            for (const { material, polygon: regionPoly } of regions) {
              const regionFacet = regions.length === 1
                ? triangle
                : clipFacet(triangle, regionPoly, cellSize);
              if (regionFacet.length < 3) continue;
              const clipped = clipFacet(regionFacet, poly, cellSize);
              if (clipped.length < 3) continue;
              const yOffset = (material === 'pavement' ? PAVEMENT_HEIGHT : 0) + lift;
              const a = clipped[0]!;
              for (let i = 1; i < clipped.length - 1; i += 1) {
                const b = clipped[i]!;
                const c = clipped[i + 1]!;
                pushUpwardTriangle(
                  a.x, a.y + yOffset, a.z,
                  b.x, b.y + yOffset, b.z,
                  c.x, c.y + yOffset, c.z,
                );
              }
            }
          }
        }
      }
    }
  } else {
    for (const poly of shapes) {
      if (poly.length < 3) continue;
      const p0 = poly[0]!;
      const x0 = p0[0] * cellSize;
      const z0 = p0[1] * cellSize;
      const y0 = sampleMarkingY(marking, x0, z0, city, profile);
      for (let i = 1; i < poly.length - 1; i += 1) {
        const p1 = poly[i]!;
        const p2 = poly[i + 1]!;
        const x1 = p1[0] * cellSize;
        const z1 = p1[1] * cellSize;
        const y1 = sampleMarkingY(marking, x1, z1, city, profile);
        const x2 = p2[0] * cellSize;
        const z2 = p2[1] * cellSize;
        const y2 = sampleMarkingY(marking, x2, z2, city, profile);
        pushUpwardTriangle(x0, y0, z0, x1, y1, z1, x2, y2, z2);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();

  const opacity = options.opacity ?? 1;
  const transparent = opacity < 1;
  const sourceMaterial = new THREE.MeshLambertMaterial({
    color: def.color,
    side: THREE.DoubleSide,
    transparent,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geometry, sourceMaterial);
  mesh.name = `marking-${marking.id}-${marking.x}-${marking.z}`;
  mesh.userData = {
    kind: 'city-marking',
    marking,
    noHull: true,
    noCreases: true,
  };
  style.style(mesh, 'ground');
  if (mesh.material !== sourceMaterial) sourceMaterial.dispose();
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.renderOrder = marking.surface.kind === 'road' ? 2 : 1;
  if (!options.interactive) {
    mesh.raycast = () => {};
  }
  return mesh;
}

export function createMarkingsGroup(
  city: Pick<CityDefinition, 'blocks' | 'cellSize' | 'markings'>,
  profile: HeightProfile,
  style: GraphicStyle,
  options: CreateMarkingMeshOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'city-markings';
  const markings = city.markings;
  if (!markings || markings.length === 0) return group;
  for (const marking of markings) {
    group.add(createMarkingMesh(marking, city, profile, style, options));
  }
  return group;
}

export function disposeMarkingsGroup(group: THREE.Group): void {
  disposeObject3DResources([group]);
}
