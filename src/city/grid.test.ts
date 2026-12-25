import { describe, expect, it } from 'vitest';
import type { BlockRotation, GroundPolygon, RoadBlockPieceId } from './catalog.js';
import { groundContainsPoint, groundPolygonsOverlap } from './footprints.js';
import {
  canPlaceRoadBlockAt,
  eraseBlockAt,
  getBlockAt,
  getBlockWorldTransform,
  getGroundBlockAt,
  getPlacedGroundPolygons,
  getPlacedRoadOpenings,
  getPlacedRoadSurface,
  placeBlockAt,
  placeRoadBlockAt,
  planBlockPlacement,
  validateRoadNetworkConnectivity,
  type PlacedRoadBlock,
} from './grid.js';

const origin = { x: 0, z: 0 };
const block = (pieceId: RoadBlockPieceId, x = 0, z = 0, rotation: BlockRotation = 0): PlacedRoadBlock =>
  ({ pieceId, x, z, rotation });

const curve = block('road-curve');
const road = block('road-straight');
const gantry = block('overhead-lights');

describe('headless grid footprints', () => {
  it('distinguishes overlapping polygons from touching edges, corners and bounding boxes', () => {
    const triangle: GroundPolygon = [[0, 0], [1, 0], [0, 1]];
    const acrossDiagonal: GroundPolygon = [[1, 1], [1, 0], [0, 1]];
    const move = (polygon: GroundPolygon, dx: number, dz: number): GroundPolygon =>
      polygon.map(([x, z]) => [x + dx, z + dz]);
    expect(groundPolygonsOverlap([triangle], [acrossDiagonal])).toBe(false);
    expect(groundPolygonsOverlap([triangle], [move(acrossDiagonal, -0.00001, 0)])).toBe(true);
    expect(groundPolygonsOverlap([triangle], [move(triangle, 1, 0)])).toBe(false);
    expect(groundPolygonsOverlap([triangle], [triangle])).toBe(true);
  });

  it('selects the whole sweeping corner from any occupied cell and leaves adjacent cells free', () => {
    const overhang = { x: 1, z: 0 };
    const adjacent = { x: 0, z: 2 };
    expect(getBlockAt([curve], overhang)).toBeUndefined();
    expect(getGroundBlockAt([curve], overhang)).toBe(curve);
    expect(getGroundBlockAt([curve], adjacent)).toBeUndefined();
    expect(eraseBlockAt([curve], adjacent)).toBeUndefined();
    expect(eraseBlockAt([curve], overhang)).toEqual([]);
    expect(placeBlockAt([curve], 'building-cottage', overhang, 0, null)).toBeUndefined();
    expect(placeBlockAt([curve], 'building-cottage', adjacent, 90, null))
      .toEqual([curve, block('building-cottage', 0, 2, 90)]);
  });

  it('protects the targeted road from scenery and lets its replacement displace overlapping scenery', () => {
    const neighbor = block('building-rowhouse', 0, 1);
    const blocks = Object.freeze([Object.freeze(curve), Object.freeze(neighbor)]);
    const overhang = { x: 1, z: 0 };
    const candidate = block('building-cottage', 1, 0, 270);
    const plan = planBlockPlacement(blocks, candidate.pieceId, overhang, candidate.rotation, { ...curve });
    expect(plan).toBeNull();
    expect(placeBlockAt(blocks, candidate.pieceId, overhang, candidate.rotation, curve))
      .toBeUndefined();
    expect(planBlockPlacement(blocks, candidate.pieceId, overhang, 0, { ...curve, rotation: 90 })).toBeNull();
    expect(planBlockPlacement(blocks, candidate.pieceId, overhang, 0)).toBeNull();
    expect(placeBlockAt(blocks, 'road-curve', origin, 0, curve))
      .toEqual([block('road-curve')]);
    expect(blocks).toEqual([curve, neighbor]);
  });

  it('infers a legacy one-cell replacement but does not infer for add-only requests', () => {
    const neighbor = block('building-rowhouse', 1, 0);
    const replacement = block('building-cottage', 0, 0, 90);
    const blocks = [road, neighbor];
    expect(planBlockPlacement(blocks, replacement.pieceId, origin, 90, null)).toBeNull();
    expect(planBlockPlacement(blocks, replacement.pieceId, origin, 90)).toBeNull();
    const updatedRoad = block('road-bend', 0, 0, 90);
    expect(planBlockPlacement(blocks, updatedRoad.pieceId, origin, 90)).toEqual({ candidate: updatedRoad, target: road });
    expect(eraseBlockAt(blocks, origin)).toEqual([neighbor]);
    expect(getGroundBlockAt(blocks, { x: 0.5, z: 0 })).toBe(neighbor);
    expect(planBlockPlacement(blocks, road.pieceId, { x: 0.25, z: 0 }, 0)).toBeNull();
  });

  it('adds a gantry over a road, using only posts for overlap and point ownership', () => {
    expect(planBlockPlacement([road], gantry.pieceId, origin, 0)).toEqual({ candidate: gantry });
    expect(planBlockPlacement([road], gantry.pieceId, origin, 0, road)).toBeNull();
    expect(placeBlockAt([road], gantry.pieceId, origin, 0, null)).toEqual([road, gantry]);
    expect(getGroundBlockAt([gantry], origin)).toBeUndefined();
    expect(getGroundBlockAt([gantry, road], origin)).toBe(road);
    expect(getGroundBlockAt([road, gantry], { x: 0.55, z: 0 })).toBe(gantry);
    expect(eraseBlockAt([road, gantry], gantry)).toEqual([road]);
    expect(eraseBlockAt([road, gantry], origin)).toEqual([gantry]);
    expect(placeBlockAt([gantry, road], 'building-cottage', origin, 0, road))
      .toBeUndefined();
    expect(placeBlockAt([gantry, road], 'building-cottage', origin, 0, gantry)).toBeUndefined();
    expect(placeBlockAt([gantry], 'building-cottage', origin, 0, gantry)).toEqual([block('building-cottage')]);
    expect(planBlockPlacement([road, block('building-cottage', 1, 0)], gantry.pieceId, origin, 0, null)).toBeNull();
    expect(planBlockPlacement([road, block('road-straight', 0, 1)], gantry.pieceId, origin, 90, null)).toBeNull();
  });

  it('displaces an overlapping gantry but keeps it beside a road that clears its posts', () => {
    const besidePost = { x: 1, z: 0 };
    expect(getGroundBlockAt([gantry], besidePost)).toBeUndefined();
    expect(canPlaceRoadBlockAt([gantry], 'road-straight', besidePost)).toBe(true);
    expect(placeRoadBlockAt([gantry], 'road-straight', besidePost)).toEqual([block('road-straight', 1, 0)]);
    expect(placeBlockAt([gantry], 'road-straight', { x: 2, z: 0 }, 90, null))
      .toEqual([gantry, block('road-straight', 2, 0, 90)]);
    expect(placeRoadBlockAt([gantry], road.pieceId, origin)).toEqual([gantry, road]);
    expect(getBlockAt([gantry, road], origin)).toBe(road);
  });

  it('rotates surface, ground and openings about the anchor without applying the GLB offset again', () => {
    const placed = block('road-curve', 5, -2, 90);
    expect(getPlacedGroundPolygons(placed)).toEqual([[
      [5.5, -2.5], [3.5, -2.5], [3.5, -0.5], [5.5, -0.5],
    ]]);
    const surface = getPlacedRoadSurface(placed)!;
    expect(surface.y).toBe(0.01);
    expect(surface.polygons[0]?.[0]).toEqual([4.6, -2.5]);
    expect(groundContainsPoint(surface.polygons, { x: 3.5, z: -1 })).toBe(true);
    expect(groundContainsPoint(surface.polygons, { x: 3.6, z: -2.4 })).toBe(false);
    expect(getPlacedRoadOpenings(placed)).toEqual([
      { direction: 'north', from: [5.4, -2.5], to: [4.6, -2.5] },
      { direction: 'west', from: [3.5, -1.4], to: [3.5, expect.closeTo(-0.6)] },
    ]);
    expect(getPlacedRoadSurface(gantry)).toBeUndefined();
    expect(getBlockWorldTransform(placed)).toEqual({
      position: { x: 5, z: -2, y: 0 }, yawRadians: -Math.PI / 2, scale: 1,
    });
  });

  it.each([
    [0, block('road-end', -1, 0, 180), block('road-end', 1, 2, 90)],
    [90, block('road-end', 0, -1, 270), block('road-end', -2, 1, 180)],
    [180, block('road-end', 1, 0, 0), block('road-end', -1, -2, 270)],
    [270, block('road-end', 0, 1, 90), block('road-end', 2, -1, 0)],
  ] as const)('joins both ordinary approaches to the expanded corner at %d°', (rotation, a, b) => {
    const placed = placeBlockAt([a, b], 'road-curve', origin, rotation, null);
    expect(placed).toEqual([a, b, block('road-curve', 0, 0, rotation)]);
    expect(validateRoadNetworkConnectivity(placed!)).toEqual({
      valid: true, drivableCellCount: 3, componentCount: 1, disconnectedOpenings: [],
    });
  });

  it('checks clearance between overlap vertices when a graded bend crosses a straight ramp', () => {
    const bend: PlacedRoadBlock = {
      ...block('road-curve'), elevation: 0, slope: { highElevation: 2, uphill: 'west' },
    };
    const ramp: PlacedRoadBlock = {
      ...block('road-straight', 1, 1, 90), elevation: 4, slope: { highElevation: 5, uphill: 'north' },
    };
    // At level 4, the required clearance holds at every polygon intersection vertex,
    // but angular grade brings the bend too close to the ramp between two vertices.
    expect(placeBlockAt([bend], ramp.pieceId, ramp, ramp.rotation, null, ramp)).toBeUndefined();
    expect(placeBlockAt([ramp], bend.pieceId, bend, bend.rotation, null, bend)).toBeUndefined();
    const raised = { ...ramp, elevation: 5, slope: { ...ramp.slope!, highElevation: 6 } };
    expect(placeBlockAt([bend], raised.pieceId, raised, raised.rotation, null, raised)).toEqual([bend, raised]);
  });
});
