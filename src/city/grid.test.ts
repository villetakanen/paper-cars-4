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

const curve = block('pavement-road-corner-large-open');
const road = block('pavement-road');
const gantry = block('overhead-lights');
const fourExitCircle = 'pavement-road-roundabout-assembled-grid';
const threeExitCircle = 'pavement-road-roundabout-assembled-grid-three';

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

  it('looks up occupied overhangs, not the bounding rectangle, and can build in the notch', () => {
    const overhang = { x: 1, z: 0 };
    const notch = { x: 0, z: 1 };
    expect(getBlockAt([curve], overhang)).toBeUndefined();
    expect(getGroundBlockAt([curve], overhang)).toBe(curve);
    expect(getGroundBlockAt([curve], notch)).toBeUndefined();
    expect(eraseBlockAt([curve], notch)).toBeUndefined();
    expect(eraseBlockAt([curve], overhang)).toEqual([]);
    expect(placeBlockAt([curve], 'building-cottage', overhang, 0, null)).toBeUndefined();
    expect(placeBlockAt([curve], 'building-cottage', notch, 90, null))
      .toEqual([curve, block('building-cottage', 0, 1, 90)]);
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
    expect(placeBlockAt(blocks, 'pavement-road-corner-large', origin, 0, curve))
      .toEqual([block('pavement-road-corner-large')]);
    expect(blocks).toEqual([curve, neighbor]);
  });

  it('infers a legacy one-cell replacement but does not infer for add-only requests', () => {
    const neighbor = block('building-rowhouse', 1, 0);
    const replacement = block('building-cottage', 0, 0, 90);
    const blocks = [road, neighbor];
    expect(planBlockPlacement(blocks, replacement.pieceId, origin, 90, null)).toBeNull();
    expect(planBlockPlacement(blocks, replacement.pieceId, origin, 90)).toBeNull();
    const updatedRoad = block('pavement-road-corner', 0, 0, 90);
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
    expect(planBlockPlacement([road, block('pavement-road', 0, 1)], gantry.pieceId, origin, 90, null)).toBeNull();
  });

  it('displaces an overlapping gantry but keeps it beside a road that clears its posts', () => {
    const besidePost = { x: 1, z: 0 };
    expect(getGroundBlockAt([gantry], besidePost)).toBeUndefined();
    expect(canPlaceRoadBlockAt([gantry], 'pavement-road', besidePost)).toBe(true);
    expect(placeRoadBlockAt([gantry], 'pavement-road', besidePost)).toEqual([block('pavement-road', 1, 0)]);
    expect(placeBlockAt([gantry], 'empty-road-small', besidePost, 90, null))
      .toEqual([gantry, block('empty-road-small', 1, 0, 90)]);
    expect(placeRoadBlockAt([gantry], road.pieceId, origin)).toEqual([gantry, road]);
    expect(getBlockAt([gantry, road], origin)).toBe(road);
  });

  it('rotates surface, ground and openings about the anchor without applying the GLB offset again', () => {
    const placed = block('pavement-road-corner-large', 5, -2, 90);
    expect(getPlacedGroundPolygons(placed)).toEqual([[
      [5.5, -2.5], [3.5, -2.5], [3.5, -0.5], [5.5, -0.5],
    ]]);
    const surface = getPlacedRoadSurface(placed)!;
    expect(surface.y).toBe(0.2);
    expect(surface.polygons[0]?.[0]).toEqual([5.25, -2.5]);
    expect(groundContainsPoint(surface.polygons, { x: 3.5, z: -1 })).toBe(true);
    expect(groundContainsPoint(surface.polygons, { x: 3.6, z: -2.4 })).toBe(false);
    expect(getPlacedRoadOpenings(placed)).toEqual([
      { direction: 'west', from: [3.5, -1.25], to: [3.5, -0.75] },
      { direction: 'north', from: [5.25, -2.5], to: [4.75, -2.5] },
    ]);
    expect(getPlacedRoadSurface(gantry)).toBeUndefined();
    expect(getBlockWorldTransform(placed)).toEqual({
      position: { x: 5, z: -2, y: 0 }, yawRadians: -Math.PI / 2, scale: 1,
    });
  });

  it.each([
    [0, block('pavement-road-end', -1, 0, 90), block('pavement-road-end', 1, 2, 0)],
    [90, block('pavement-road-end', 0, -1, 180), block('pavement-road-end', -2, 1, 90)],
    [180, block('pavement-road-end', 1, 0, 270), block('pavement-road-end', -1, -2, 180)],
    [270, block('pavement-road-end', 0, 1, 0), block('pavement-road-end', 2, -1, 270)],
  ] as const)('joins both ordinary approaches to the expanded corner at %d°', (rotation, a, b) => {
    const placed = placeBlockAt([a, b], 'pavement-road-corner-large', origin, rotation, null);
    expect(placed).toEqual([a, b, block('pavement-road-corner-large', 0, 0, rotation)]);
    expect(validateRoadNetworkConnectivity(placed!)).toEqual({
      valid: true, drivableCellCount: 3, componentCount: 1, disconnectedOpenings: [],
    });
  });

  it('does not count opposing directions as a join when their segments have different widths', () => {
    const narrow = block('pavement-road-small', 0, 1);
    const placed = placeBlockAt([road], narrow.pieceId, narrow, narrow.rotation, null);
    expect(placed).toEqual([road, narrow]);
    expect(validateRoadNetworkConnectivity(placed!)).toMatchObject({ valid: false, componentCount: 2 });
  });

  it('reserves the centered 9 × 9 square independently of the physical footprint in both placement orders', () => {
    const roundabout = { ...block(fourExitCircle, 5, -2, 270), elevation: 4 };
    const corner = { ...block('empty-road', 9, 2), elevation: 4 };
    const outside = { ...corner, x: 10 };
    const overlappingEdge = { ...block('pavement-road-corner-large', 10, 2, 180), elevation: 4 };
    const add = (blocks: readonly PlacedRoadBlock[], next: PlacedRoadBlock) =>
      placeBlockAt(blocks, next.pieceId, next, next.rotation, null, next);
    expect(getGroundBlockAt([roundabout], corner, 4)).toBeUndefined();
    expect(add([roundabout], corner)).toBeUndefined();
    expect(add([corner], roundabout)).toBeUndefined();
    expect(add([roundabout], outside)).toEqual([roundabout, outside]);
    expect(add([roundabout], overlappingEdge)).toBeUndefined();
    const lower = { ...block('empty-road', roundabout.x, roundabout.z), elevation: 0 };
    expect(add([roundabout], lower)).toEqual([roundabout, lower]);
    expect(add([lower], roundabout)).toEqual([lower, roundabout]);
    expect(add([roundabout], { ...lower, elevation: 1 })).toBeUndefined();
    const building = block('building-rowhouse', corner.x, corner.z);
    expect(add([roundabout], building)).toEqual([roundabout, building]);
  });

  it('allows radial approaches to extend beyond the reservation and checks the real exits on replacement', () => {
    const roundabout = block(fourExitCircle);
    const north = [-1, -2, -3, -4, -5].map(z => block('empty-road', 0, z, 90));
    const south = [1, 2, 3, 4, 5].map(z => block('empty-road', 0, z, 90));
    let layout: readonly PlacedRoadBlock[] = [roundabout];
    for (const approach of [...north, ...south]) {
      layout = placeBlockAt(layout, approach.pieceId, approach, approach.rotation, null)!;
      expect(layout.at(-1)).toEqual(approach);
    }
    expect(placeBlockAt([...north, ...south], fourExitCircle, origin, 0, null)).toEqual([...north, ...south, roundabout]);
    expect(placeBlockAt(layout, threeExitCircle, origin, 0, roundabout)).toBeUndefined();
    const replacement = block('empty-road');
    expect(placeBlockAt(layout, replacement.pieceId, origin, 0, roundabout)).toEqual([replacement, ...north, ...south]);

    const threeExits = block(threeExitCircle);
    expect(placeBlockAt(south, threeExitCircle, origin, 0, null)).toEqual([...south, threeExits]);
    expect(placeBlockAt([threeExits], north[2]!.pieceId, north[2]!, 90, null)).toBeUndefined();
    expect(placeBlockAt([threeExits], south[0]!.pieceId, south[0]!, 0, null)).toBeUndefined();
    expect(placeBlockAt([roundabout], 'empty-road-small', { x: 1, z: 0 }, 0, null)).toBeUndefined();
  });

  it('checks clearance between overlap vertices when a graded bend crosses a straight ramp', () => {
    const bend: PlacedRoadBlock = {
      ...block('pavement-road-corner-large'), elevation: 0, slope: { highElevation: 2, uphill: 'west' },
    };
    const ramp: PlacedRoadBlock = {
      ...block('empty-road', 1, 1, 90), elevation: 4, slope: { highElevation: 5, uphill: 'north' },
    };
    // At level 4, the required clearance holds at every polygon intersection vertex,
    // but angular grade brings the bend too close to the ramp between two vertices.
    expect(placeBlockAt([bend], ramp.pieceId, ramp, ramp.rotation, null, ramp)).toBeUndefined();
    expect(placeBlockAt([ramp], bend.pieceId, bend, bend.rotation, null, bend)).toBeUndefined();
    const raised = { ...ramp, elevation: 5, slope: { ...ramp.slope!, highElevation: 6 } };
    expect(placeBlockAt([bend], raised.pieceId, raised, raised.rotation, null, raised)).toEqual([bend, raised]);
  });
});
