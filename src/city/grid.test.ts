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

  it('replaces only the explicit target, rejects stale targets and checks every other footprint', () => {
    const neighbor = block('building-rowhouse', 0, 1);
    const blocks = Object.freeze([Object.freeze(curve), Object.freeze(neighbor)]);
    const overhang = { x: 1, z: 0 };
    const candidate = block('building-cottage', 1, 0, 270);
    const plan = planBlockPlacement(blocks, candidate.pieceId, overhang, candidate.rotation, { ...curve });
    expect(plan).toEqual({ candidate, target: curve });
    expect(plan?.target).toBe(curve);
    expect(placeBlockAt(blocks, candidate.pieceId, overhang, candidate.rotation, curve))
      .toEqual([candidate, neighbor]);
    expect(planBlockPlacement(blocks, candidate.pieceId, overhang, 0, { ...curve, rotation: 90 })).toBeNull();
    expect(planBlockPlacement(blocks, candidate.pieceId, overhang, 0)).toBeNull();
    expect(placeBlockAt(blocks, 'pavement-road-corner-large', origin, 0, curve)).toBeUndefined();
    expect(blocks).toEqual([curve, neighbor]);
  });

  it('infers a legacy one-cell replacement but does not infer for add-only requests', () => {
    const neighbor = block('building-rowhouse', 1, 0);
    const replacement = block('building-cottage', 0, 0, 90);
    const blocks = [road, neighbor];
    expect(planBlockPlacement(blocks, replacement.pieceId, origin, 90, null)).toBeNull();
    expect(planBlockPlacement(blocks, replacement.pieceId, origin, 90)).toEqual({ candidate: replacement, target: road });
    expect(placeBlockAt(blocks, replacement.pieceId, origin, 90)).toEqual([replacement, neighbor]);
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
      .toEqual([gantry, block('building-cottage')]);
    expect(placeBlockAt([gantry, road], 'building-cottage', origin, 0, gantry)).toBeUndefined();
    expect(placeBlockAt([gantry], 'building-cottage', origin, 0, gantry)).toEqual([block('building-cottage')]);
    expect(planBlockPlacement([road, block('building-cottage', 1, 0)], gantry.pieceId, origin, 0, null)).toBeNull();
    expect(planBlockPlacement([road, block('pavement-road', 0, 1)], gantry.pieceId, origin, 90, null)).toBeNull();
  });

  it('allows add-only roads in truly empty parts of a cell touched by a gantry post', () => {
    const besidePost = { x: 1, z: 0 };
    expect(getGroundBlockAt([gantry], besidePost)).toBeUndefined();
    expect(canPlaceRoadBlockAt([gantry], 'pavement-road', besidePost)).toBe(false);
    expect(canPlaceRoadBlockAt([gantry], 'empty-road-small', besidePost)).toBe(false);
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
});
