import { type CardinalDirection, type GroundPoint, type GroundPolygon } from '../city/catalog.js';
import { curveChevrons, curveLamps } from '../city/cityKitRoads.js';
import { LAUNCH_RAMP_ID } from '../city/launchRamp.js';
import { createBridgeSpans } from '../city/bridge.js';
import {
  getPlacedRoadOpenings, getPlacedRoadSurface, groundContainsPoint, groundPolygonsOverlap,
  includeGroundFootprints, intersectOpeningSegments,
} from '../city/footprints.js';
import {
  rotateLocalPointXZ, getGridBounds, getPlacedBlockConnections, oppositeCardinalDirection,
  sameGridCoord, type GridCoord, type PlacedRoadBlock,
} from '../city/grid.js';
import type { MarkerCoord } from '../city/markers.js';
import { HEIGHT_STEP, PAVEMENT_HEIGHT, roadHeightOffset, type HeightProfile } from '../city/profile.js';
import type { SceneryObject } from '../city/scenery.js';
import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';
import { carCorners, createCollisionField, isCarPoseClear, type CarPose, type Footprint } from './collision.js';

export type CarChoices = readonly [CarId] | readonly [CarId, CarId];
type StartPose = CarPose & { readonly y: number; readonly grounded: true };
type StartPoses = readonly [StartPose, StartPose?];

const DIRECTIONS: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];
const HEADINGS = [0, Math.PI / 2, Math.PI, -Math.PI / 2] as const;
const EPSILON = 1e-10;
// Use lane centres by default. Preserve the tighter historical slots for
// these pairs exactly. Actual colliders still decide slot clearance.
const LEGACY_SLOTS: Partial<Record<CarId, Partial<Record<CarId, number>>>> = {
  sports: { sports: 0.11, family: 0.11125, jeep: 0.11750000000000001 },
  family: { family: 0.1125, jeep: 0.11875000000000001 },
};

interface CellRoad {
  readonly block: PlacedRoadBlock;
  readonly polygons: readonly GroundPolygon[];
}

function rectangle(minX: number, maxX: number, minZ: number, maxZ: number): GroundPolygon {
  return [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]];
}

function signedArea(polygon: GroundPolygon): number {
  if (polygon.length < 3) return 0;
  const [x0, z0] = polygon[0]!;
  let area = 0;
  for (let i = 1; i + 1 < polygon.length; i += 1) {
    const [x, z] = polygon[i]!;
    const [nx, nz] = polygon[i + 1]!;
    area += (x - x0) * (nz - z0) - (z - z0) * (nx - x0);
  }
  return area / 2;
}

function clip(polygon: GroundPolygon, distance: (point: GroundPoint) => number): GroundPolygon {
  const result: GroundPoint[] = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const da = distance(a);
    const db = distance(b);
    if (da >= 0) result.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      result.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return result;
}

function inCell(polygon: GroundPolygon, { x, z }: GridCoord): GroundPolygon {
  return clip(clip(clip(clip(polygon, ([a]) => a - (x - 0.5)), ([a]) => x + 0.5 - a),
    ([, b]) => b - (z - 0.5)), ([, b]) => z + 0.5 - b);
}

/** Subtract the union of convex road faces, not just their bounds or their area sum. */
function isCovered(shape: GroundPolygon, road: readonly GroundPolygon[]): boolean {
  if (!shape.every(([x, z]) => groundContainsPoint(road, { x, z }))) return false;
  let uncovered = [shape];
  for (const face of road) {
    const area = signedArea(face);
    if (Math.abs(area) <= EPSILON) continue;
    const winding = Math.sign(area);
    const next: GroundPolygon[] = [];
    for (const polygon of uncovered) {
      if (!groundPolygonsOverlap([polygon], [face])) {
        next.push(polygon);
        continue;
      }
      let inside = polygon;
      for (let i = 0; i < face.length && inside.length > 0; i += 1) {
        const [ax, az] = face[i]!;
        const [bx, bz] = face[(i + 1) % face.length]!;
        const distance = ([x, z]: GroundPoint) => winding * ((bx - ax) * (z - az) - (bz - az) * (x - ax));
        const outside = clip(inside, (point) => -distance(point));
        if (Math.abs(signedArea(outside)) > EPSILON) next.push(outside);
        inside = clip(inside, distance);
      }
    }
    uncovered = next;
    if (uncovered.length === 0) return true;
  }
  return false;
}

function sampleOffsets(): GroundPoint[] {
  const points: GroundPoint[] = [];
  // Quarter turns and the original cell centre are represented exactly. Search
  // the measured surface locally at 1/40 cell intervals, closest to centre first.
  for (let x = -19; x <= 19; x += 1) {
    for (let z = -19; z <= 19; z += 1) points.push([x / 40, z / 40]);
  }
  return points.sort(([ax, az], [bx, bz]) => (ax * ax + az * az) - (bx * bx + bz * bz));
}
const OFFSETS = sampleOffsets();

function* cellSamples(coord: GridCoord, polygons: readonly GroundPolygon[]): Generator<GroundPoint> {
  // Include face centroids so small off-centre patches don't depend solely on
  // their alignment to the search lattice.
  yield [coord.x, coord.z];
  for (const polygon of polygons) {
    yield polygon.reduce<GroundPoint>(([x, z], [px, pz]) =>
      [x + px / polygon.length, z + pz / polygon.length], [0, 0]);
  }
  for (const [x, z] of OFFSETS) if (x !== 0 || z !== 0) yield [coord.x + x, coord.z + z];
}

function roadHeadings(block: PlacedRoadBlock, polygons: readonly GroundPolygon[]): readonly number[] {
  const openings = getPlacedBlockConnections(block);
  const cardinal = HEADINGS.filter((_, index) => openings.includes(DIRECTIONS[index]!));
  const axisKey = (heading: number) => (Math.round(heading * 180 / Math.PI) + 360) % 180;
  const axes = new Set(cardinal.map(axisKey));
  const headings: number[] = [...cardinal];
  const edges = new Map<string, { from: GroundPoint; to: GroundPoint; count: number }>();
  for (const polygon of polygons) {
    for (let i = 0; i < polygon.length; i += 1) {
      const from = polygon[i]!;
      const to = polygon[(i + 1) % polygon.length]!;
      const key = [from.join(','), to.join(',')].sort().join(':');
      const edge = edges.get(key);
      if (edge) edge.count += 1;
      else edges.set(key, { from, to, count: 1 });
    }
  }
  // Curved channels need their local tangents, not a heading across internal triangulation seams.
  for (const { from, to, count } of edges.values()) {
    if (count !== 1) continue;
    const dx = to[0] - from[0];
    const dz = to[1] - from[1];
    const heading = Math.atan2(dx, -dz);
    const axis = axisKey(heading);
    if (axes.has(axis)) continue;
    axes.add(axis);
    headings.push(heading);
  }
  return headings;
}

function spawnPoses(x: number, z: number, heading: number, choices: CarChoices,
  height: (x: number, z: number) => number): StartPoses {
  const [first, second] = choices;
  const at = (archetype: CarId, lane: number): StartPose => {
    const px = x + Math.cos(heading) * lane;
    const pz = z + Math.sin(heading) * lane;
    return { archetype, heading, x: px, z: pz, y: height(px, pz), grounded: true };
  };
  if (second === undefined) return [at(first, 0)];
  const lane = LEGACY_SLOTS[first]?.[second] ?? LEGACY_SLOTS[second]?.[first] ?? 0.125;
  return [at(first, -lane), at(second, lane)];
}

function roadSurfaces(blocks: readonly PlacedRoadBlock[]): CellRoad[] {
  return blocks.flatMap((block) => {
    // Launch decks serve the jump, not starts, checkpoint paint or pit furniture.
    if (block.pieceId === LAUNCH_RAMP_ID) return [];
    const surface = getPlacedRoadSurface(block);
    return surface ? [{ block, polygons: surface.polygons }] : [];
  });
}

function roadsOverlappingCell(roads: readonly CellRoad[], coord: GridCoord): readonly CellRoad[] {
  const cell = rectangle(coord.x - 0.5, coord.x + 0.5, coord.z - 0.5, coord.z + 0.5);
  return roads.filter(({ polygons }) => groundPolygonsOverlap([cell], polygons));
}

function selectMarkerRoads(roads: readonly CellRoad[], coord: MarkerCoord): readonly CellRoad[] {
  if (coord.elevation !== undefined) {
    return roads.filter(({ block }) => (block.elevation ?? 0) === coord.elevation);
  }
  const first = roads[0]?.block.elevation ?? 0;
  return roads.every(({ block }) => (block.elevation ?? 0) === first) ? roads : [];
}

/** Resolve the authored deck from road geometry without constructing collision data. */
export function findMarkerRoads(blocks: readonly PlacedRoadBlock[], coord: MarkerCoord): readonly CellRoad[] {
  return selectMarkerRoads(findRoadsInCell(blocks, coord), coord);
}

export function findRoadsInCell(blocks: readonly PlacedRoadBlock[], coord: GridCoord): readonly CellRoad[] {
  return roadsOverlappingCell(roadSurfaces(blocks), coord);
}

function atSameLevelOrJoined(a: PlacedRoadBlock, b: PlacedRoadBlock, cellSize: number): boolean {
  if (a === b || (!a.slope && !b.slope && (a.elevation ?? 0) === (b.elevation ?? 0))) return true;
  return getPlacedRoadOpenings(a).some((opening) => getPlacedRoadOpenings(b).some((other) => {
    if (oppositeCardinalDirection(opening.direction) !== other.direction) return false;
    const segment = intersectOpeningSegments(opening, other);
    return segment.length > 0 && segment.every(([x, z]) =>
      Math.abs(roadHeightOffset(a, cellSize, x * cellSize, z * cellSize)
        - roadHeightOffset(b, cellSize, x * cellSize, z * cellSize)) <= EPSILON);
  }));
}

/** Shared, renderer-free surface and contact query for marker placement, edits, and race launch. */
export function createCourseGeometry(
  blocks: readonly PlacedRoadBlock[], cellSize: number, cityId: string,
  profile?: HeightProfile, terrain: readonly GridCoord[] = [],
  scenery?: { readonly cells: readonly GridCoord[]; readonly objects: readonly SceneryObject[] },
) {
  const road = roadSurfaces(blocks);
  const bounds = includeGroundFootprints(getGridBounds([...blocks, ...terrain, ...(scenery?.cells ?? [])]), blocks);
  const spans = profile ? createBridgeSpans(blocks, cellSize, profile) : [];
  // The inside rail follows the twelve GLB chords. Use the same oriented
  // wall contacts as the rock face, plus the small footprints of the posts.
  const walls = profile ? [...profile.cliffs, ...profile.cutWalls] : [];
  const structures = spans.flatMap(({ slab, shapedDeck, guardrails, pillars }) => [
    ...(shapedDeck?.faces ?? [slab]).map(face => ({ ...face, deck: true })),
    ...guardrails, ...pillars,
  ]);
  for (const block of profile?.cutRoads ?? []) {
    if (block.pieceId !== 'road-curve') continue;
    const world = (x: number, z: number) => {
      const p = rotateLocalPointXZ({ x: x + 0.5, z: z + 0.5 }, block.rotation);
      return [(p.x + block.x) * cellSize, (p.z + block.z) * cellSize] as const;
    };
    const rail = Array.from({ length: 13 }, (_, i) =>
      world(-1 + 1.04 * Math.sin(i * Math.PI / 24), 1 - 1.04 * Math.cos(i * Math.PI / 24)));
    for (let i = 1; i < rail.length; i++) {
      const [x1, z1] = rail[i - 1]!;
      const [x2, z2] = rail[i]!;
      const a1 = roadHeightOffset(block, cellSize, x1, z1);
      const a2 = roadHeightOffset(block, cellSize, x2, z2);
      walls.push({ x1, z1, x2, z2, a1, a2, b1: a1 + 0.08, b2: a2 + 0.08,
        cellX: block.x, cellZ: block.z, roadCut: true });
    }
    function post(x: number, z: number, half: number, height: number) {
      const [cx, cz] = world(x, z);
      const y = roadHeightOffset(block, cellSize, cx, cz);
      structures.push({ minX: cx - half, maxX: cx + half, minZ: cz - half, maxZ: cz + half,
        minY: y, maxY: y + height });
    }
    for (const [x, z] of curveLamps) post(x, z, 0.021, 0.55);
    for (const { x, z } of curveChevrons) post(x, z, 0.0045, 0.16);
  }
  const field = bounds && {
    ...createCollisionField(blocks, bounds, cellSize, cityId, walls, structures,
      profile?.sampleGround, scenery?.objects),
    levelRoadCovers({ minX, maxX, minZ, maxZ }: Footprint, y: number) {
      const levelFaces = road.flatMap(({ block, polygons }) =>
        !block.slope && (block.elevation ?? 0) * HEIGHT_STEP === y ? polygons : []);
      return isCovered(rectangle(minX / cellSize, maxX / cellSize, minZ / cellSize, maxZ / cellSize), levelFaces);
    },
  };

  function roadsInCell(coord: GridCoord): readonly CellRoad[] {
    return roadsOverlappingCell(road, coord);
  }

  function markerRoads(coord: MarkerCoord): readonly CellRoad[] {
    return selectMarkerRoads(roadsInCell(coord), coord);
  }

  function startResolver(coord: MarkerCoord): (choices: CarChoices) => StartPoses | undefined {
    const supporting = markerRoads(coord);
    if (!field || supporting.length === 0) return () => undefined;
    // Include neighbouring road surfaces if a car's body overhangs its start cell.
    const reach = 0.5 + Math.max(...CAR_IDS.map((id) => Math.hypot(CAR_ARCHETYPES[id].width,
      CAR_ARCHETYPES[id].length) / (2 * cellSize)));
    const region = rectangle(coord.x - reach, coord.x + reach, coord.z - reach, coord.z + reach);
    const nearby = road.filter(({ polygons }) => groundPolygonsOverlap([region], polygons));
    const safe = (poses: StartPoses, surface: readonly GroundPolygon[], selected: CellRoad) => poses.every((pose) => {
      if (!pose) return true;
      const x = pose.x / cellSize;
      const z = pose.z / cellSize;
      return x >= coord.x - 0.5 && x < coord.x + 0.5 && z >= coord.z - 0.5 && z < coord.z + 0.5
        && groundContainsPoint(selected.polygons, { x, z })
        && (!profile || Math.abs(profile.sampleGround(pose.x, pose.z, pose.y).y - pose.y) <= EPSILON)
        && isCarPoseClear(field, pose, pose === poses[0] ? poses[1] : undefined)
        && isCovered(carCorners(pose).map(([a, b]) => [a / cellSize, b / cellSize]), surface);
    });

    const candidates = supporting.map((selected) => {
      const { block, polygons } = selected;
      return {
        selected,
        surface: nearby.flatMap((other) => atSameLevelOrJoined(block, other.block, cellSize) ? other.polygons : []),
        height: (x: number, z: number) => roadHeightOffset(block, cellSize, x, z),
        headings: roadHeadings(block, polygons),
        samples: polygons.map((face) => inCell(face, coord)).filter((face) => Math.abs(signedArea(face)) > EPSILON),
      };
    });
    return (choices) => {
      const anchored = candidates.find(({ selected }) => sameGridCoord(selected.block, coord));
      const legacy = anchored && HEADINGS.find((_, index) =>
        getPlacedBlockConnections(anchored.selected.block).includes(DIRECTIONS[index]!));
      if (anchored && legacy !== undefined) {
        const poses = spawnPoses(coord.x * cellSize, coord.z * cellSize, legacy, choices, anchored.height);
        if (safe(poses, anchored.surface, anchored.selected)) return poses;
      }
      for (const { selected, surface, height, headings, samples } of candidates) {
        for (const [x, z] of cellSamples(coord, samples)) {
          if (!groundContainsPoint(selected.polygons, { x, z })) continue;
          for (const heading of headings) {
            const poses = spawnPoses(x * cellSize, z * cellSize, heading, choices, height);
            if (safe(poses, surface, selected)) return poses;
          }
        }
      }
      return undefined;
    };
  }

  function isCheckpointCell(coord: MarkerCoord): boolean {
    if (!field) return false;
    const selected = markerRoads(coord).map(({ block, polygons }) => ({
      block, polygons, headings: [...roadHeadings(block, polygons), 0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4],
    }));
    const surface = selected.flatMap(({ polygons }) => polygons);
    if (surface.length === 0) return false;
    const { width } = CAR_ARCHETYPES.sports;
    const halfWidth = width / (2 * cellSize);
    const samples = surface.map((face) => inCell(face, coord)).filter((face) => Math.abs(signedArea(face)) > EPSILON);
    const clearance: GroundPolygon = Array.from({ length: 8 }, (_, index) => {
      const angle = index * Math.PI / 4;
      return [halfWidth * Math.cos(angle), halfWidth * Math.sin(angle)];
    });
    for (const [x, z] of cellSamples(coord, samples)) {
      // Require a usable patch inside the cell, not a grazing road edge. Only
      // the centre needs to be on road; the rest of the car may be over lawn.
      if (Math.abs(x - coord.x) + halfWidth > 0.5 + EPSILON
        || Math.abs(z - coord.z) + halfWidth > 0.5 + EPSILON
        || !isCovered(clearance.map(([dx, dz]) => [x + dx, z + dz]), surface)) continue;
      // Test local usable ground, not the route to get there. In particular an
      // unrelated obstacle between checkpoints cannot become a connectivity gate.
      for (const { block, polygons, headings } of selected) {
        if (!groundContainsPoint(polygons, { x, z })) continue;
        const px = x * cellSize;
        const pz = z * cellSize;
        const y = roadHeightOffset(block, cellSize, px, pz);
        if (headings.some((heading) =>
          isCarPoseClear(field, { archetype: 'sports', x: px, z: pz, heading, y, grounded: true }))) return true;
      }
    }
    return false;
  }

  function markerContact(coord: MarkerCoord): (car: { x: number; z: number; y: number }) => boolean {
    const selected = markerRoads(coord);
    const explicit = coord.elevation !== undefined;
    const tolerance = explicit ? EPSILON : PAVEMENT_HEIGHT + EPSILON;
    return ({ x, z, y }) => selected.some(({ block, polygons }) => {
      return Math.abs(y - roadHeightOffset(block, cellSize, x, z)) <= tolerance
        && (!explicit || groundContainsPoint(polygons, { x: x / cellSize, z: z / cellSize }));
    });
  }

  return { bounds, field, roadsInCell, markerRoads, startResolver, isCheckpointCell, markerContact };
}

export function supportsEveryStart(resolve: ReturnType<ReturnType<typeof createCourseGeometry>['startResolver']>) {
  // The widest pairing is often the limiting case; check it first, but still
  // verify all ordered choices.
  const widest = CAR_IDS.reduce((a, b) => CAR_ARCHETYPES[a].width >= CAR_ARCHETYPES[b].width ? a : b);
  if (!resolve([widest, widest])) return false;
  return CAR_IDS.every((first) => resolve([first]) && CAR_IDS.every((second) =>
    (first === widest && second === widest) || resolve([first, second])));
}
