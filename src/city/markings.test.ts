import { describe, expect, it } from 'vitest';
import { createHeightProfile } from './profile.js';
import { selectCells } from '../stage/selection.js';
import {
  MARKING_CATALOG,
  MARKING_IDS,
  QUARTER_CIRCLE_RADIUS,
  QUARTER_CIRCLE_STROKE_WIDTH,
  eraseMarkingFromCity,
  getPlacedMarkingCells,
  getPlacedMarkingShapes,
  placeMarkingInCity,
  planMarkingPlacement,
  pruneUnsupportedRoadMarkings,
  type PlacedMarking,
} from './markings.js';
import { GRID_CELL_SIZE, gridCoordKey, type PlacedRoadBlock, type TerrainTile } from './index.js';
import { createRaceState, prepareRaceCourse, stepRace } from '../mode2/race.js';
import { STARTER_CITY } from './starterCity.js';

function flatPaintedArea(minX: number, maxX: number, minZ: number, maxZ: number, paint: TerrainTile['paint'] = 'asphalt'): TerrainTile[] {
  const tiles: TerrainTile[] = [];
  for (let x = minX; x <= maxX; x += 1) {
    for (let z = minZ; z <= maxZ; z += 1) {
      tiles.push({
        x,
        z,
        paint,
        corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 },
      });
    }
  }
  return tiles;
}

describe('Markings domain model', () => {
  it('defines all five fixed kit shapes with practical dimensions and selection models', () => {
    expect(MARKING_IDS).toEqual([
      'solid-line',
      'dashed-line',
      'arrow',
      'striped-zone',
      'quarter-circle',
    ]);
    for (const id of MARKING_IDS) {
      const def = MARKING_CATALOG[id];
      expect(def.shapes.length).toBeGreaterThan(0);
      expect(def.dimensions.widthUnits).toBeGreaterThan(0);
      expect(def.dimensions.lengthUnits).toBeGreaterThan(0);
    }
    expect(MARKING_CATALOG['solid-line'].selectionModel).toBe('single-cell');
    expect(MARKING_CATALOG['dashed-line'].selectionModel).toBe('single-cell');
    expect(MARKING_CATALOG.arrow.selectionModel).toBe('single-cell');
    expect(MARKING_CATALOG['striped-zone'].selectionModel).toBe('single-cell');
    expect(MARKING_CATALOG['quarter-circle'].selectionModel).toBe('2×2');
    expect(QUARTER_CIRCLE_RADIUS).toBe(1.5);
    expect(QUARTER_CIRCLE_STROKE_WIDTH).toBe(0.22);
  });

  it('turns fixed footprints around the same anchor matching Selection API', () => {
    const anchor = { x: 2, z: -1 };
    for (const rotation of [0, 90, 180, 270] as const) {
      const selected = selectCells('2×2', anchor, rotation);
      const cells = getPlacedMarkingCells({ id: 'quarter-circle', ...anchor, rotation });
      expect(new Set(cells.map(gridCoordKey))).toEqual(new Set(selected.cells.map(gridCoordKey)));
      expect(cells).toContainEqual(anchor);
    }
  });

  it('joins four Quarter circles at matching grid positions into one broad continuous ring', () => {
    const city = {
      blocks: [] as PlacedRoadBlock[],
      terrain: flatPaintedArea(-1, 2, -1, 2, 'asphalt'),
    };
    const placements: Array<{ x: number; z: number; rotation: 0 | 90 | 180 | 270 }> = [
      { x: 1, z: -1, rotation: 0 },   // NE quadrant
      { x: 2, z: 1, rotation: 90 },   // SE quadrant
      { x: 0, z: 2, rotation: 180 },  // SW quadrant
      { x: -1, z: 0, rotation: 270 }, // NW quadrant
    ];

    const coveredCells = new Set<string>();
    const startPoints: Array<readonly [number, number]> = [];
    const endPoints: Array<readonly [number, number]> = [];

    for (const placement of placements) {
      const proposal = planMarkingPlacement(city, 'quarter-circle', { x: placement.x, z: placement.z }, placement.rotation);
      expect(proposal.state).toBe('ready');
      if (proposal.state !== 'ready') continue;
      for (const cell of proposal.cells) {
        const key = gridCoordKey(cell);
        expect(coveredCells.has(key)).toBe(false);
        coveredCells.add(key);
      }
      const shapes = getPlacedMarkingShapes(proposal.marking);
      const firstSeg = shapes[0]!;
      const lastSeg = shapes.at(-1)!;
      // Inner/outer arc start midpoint and end midpoint.
      startPoints.push([(firstSeg[0]![0] + firstSeg[3]![0]) / 2, (firstSeg[0]![1] + firstSeg[3]![1]) / 2]);
      endPoints.push([(lastSeg[1]![0] + lastSeg[2]![0]) / 2, (lastSeg[1]![1] + lastSeg[2]![1]) / 2]);
    }

    // All 16 cells of the 4×4 pad are covered without overlap.
    expect(coveredCells.size).toBe(16);

    // Every quadrant's end meets the next quadrant's start seamlessly around (0.5, 0.5).
    for (let i = 0; i < 4; i += 1) {
      const end = endPoints[i]!;
      const nextStart = startPoints[(i + 1) % 4]!;
      expect(end[0]).toBeCloseTo(nextStart[0], 6);
      expect(end[1]).toBeCloseTo(nextStart[1], 6);
      expect(Math.hypot(end[0] - 0.5, end[1] - 0.5)).toBeCloseTo(QUARTER_CIRCLE_RADIUS, 6);
    }
  });

  it('enforces surface eligibility on painted terrain and blocks unpainted or cliff-stepped ground', () => {
    const city = {
      blocks: [] as PlacedRoadBlock[],
      terrain: [
        { x: 0, z: 0, paint: 'asphalt' as const, corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 } },
        { x: 1, z: 0, corners: { northwest: 0, northeast: 0, southeast: 0, southwest: 0 } }, // unpainted
        { x: 2, z: 0, paint: 'asphalt' as const, corners: { northwest: 0, northeast: 4, southeast: 4, southwest: 0 } }, // cliff
      ],
    };

    expect(planMarkingPlacement(city, 'solid-line', { x: 0, z: 0 }, 0).state).toBe('ready');
    expect(planMarkingPlacement(city, 'solid-line', { x: 1, z: 0 }, 0).state).toBe('blocked');
    expect(planMarkingPlacement(city, 'solid-line', { x: 5, z: 5 }, 0).state).toBe('blocked');
    expect(planMarkingPlacement(city, 'solid-line', { x: 2, z: 0 }, 0).state).toBe('blocked');
    expect(planMarkingPlacement(city, 'quarter-circle', { x: 0, z: 0 }, 0).state).toBe('blocked');
  });

  it('enforces road-deck containment and isolates stacked crossing decks', () => {
    const lowerEW: PlacedRoadBlock = { x: 0, z: 0, pieceId: 'road-straight', rotation: 0, elevation: 3 };
    const upperNS: PlacedRoadBlock = { x: 0, z: 0, pieceId: 'road-straight', rotation: 90, elevation: 7 };
    const curve: PlacedRoadBlock = { x: 4, z: 0, pieceId: 'road-curve', rotation: 0, elevation: 0 };
    const city = {
      blocks: [lowerEW, upperNS, curve],
      terrain: flatPaintedArea(0, 0, 0, 0, 'asphalt'),
    };

    // Ambiguous stacked crossing in auto mode is incomplete.
    expect(planMarkingPlacement(city, 'arrow', { x: 0, z: 0 }, 0).state).toBe('incomplete');

    // Step 3 east–west accepts east–west solid line, blocks north–south solid line.
    const onLower = planMarkingPlacement(city, 'solid-line', { x: 0, z: 0 }, 0, 3);
    expect(onLower.state).toBe('ready');
    if (onLower.state === 'ready') expect(onLower.marking.surface).toEqual({ kind: 'road', elevation: 3 });
    expect(planMarkingPlacement(city, 'solid-line', { x: 0, z: 0 }, 90, 3).state).toBe('blocked');

    // Step 7 north–south accepts north–south solid line, blocks east–west solid line.
    const onUpper = planMarkingPlacement(city, 'solid-line', { x: 0, z: 0 }, 90, 7);
    expect(onUpper.state).toBe('ready');
    if (onUpper.state === 'ready') expect(onUpper.marking.surface).toEqual({ kind: 'road', elevation: 7 });
    expect(planMarkingPlacement(city, 'solid-line', { x: 0, z: 0 }, 0, 7).state).toBe('blocked');

    // Arrow and striped zone fit inside a single road deck in all 4 rotations.
    for (const rotation of [0, 90, 180, 270] as const) {
      expect(planMarkingPlacement(city, 'arrow', { x: 0, z: 0 }, rotation, 3).state).toBe('ready');
      expect(planMarkingPlacement(city, 'striped-zone', { x: 0, z: 0 }, rotation, 7).state).toBe('ready');
    }

    // Quarter circle fits on matching road-curve and is blocked on a single straight.
    expect(planMarkingPlacement(city, 'quarter-circle', { x: 4, z: 0 }, 0, 0).state).toBe('ready');
    expect(planMarkingPlacement(city, 'quarter-circle', { x: 0, z: 0 }, 0, 3).state).toBe('blocked');
  });

  it('treats exact duplicates as unchanged and supports independent placement, erase, and road pruning', () => {
    const roadA: PlacedRoadBlock = { x: 0, z: 0, pieceId: 'road-straight', rotation: 0, elevation: 0 };
    const roadB: PlacedRoadBlock = { x: 1, z: 0, pieceId: 'road-straight', rotation: 0, elevation: 0 };
    const base: { blocks: PlacedRoadBlock[]; terrain: TerrainTile[]; markings?: readonly PlacedMarking[] } = {
      blocks: [roadA, roadB],
      terrain: flatPaintedArea(0, 2, 2, 2, 'asphalt'),
    };
    const m1: PlacedMarking = { id: 'solid-line', x: 0, z: 0, rotation: 0, surface: { kind: 'road', elevation: 0 } };
    const m2: PlacedMarking = { id: 'dashed-line', x: 1, z: 0, rotation: 0, surface: { kind: 'road', elevation: 0 } };
    const mTerrain: PlacedMarking = { id: 'arrow', x: 0, z: 2, rotation: 90, surface: { kind: 'terrain' } };

    let city = placeMarkingInCity(base, m1)!;
    expect(city.markings).toEqual([m1]);
    expect(planMarkingPlacement(city, 'solid-line', { x: 0, z: 0 }, 0, 0).state).toBe('unchanged');
    expect(placeMarkingInCity(city, m1)).toBeUndefined();

    city = placeMarkingInCity(city, m2)!;
    city = placeMarkingInCity(city, mTerrain)!;
    expect(city.markings).toEqual([m1, m2, mTerrain]);

    const afterErase = eraseMarkingFromCity(city, m1)!;
    expect(afterErase.markings).toEqual([m2, mTerrain]);
    expect(afterErase.blocks).toEqual([roadA, roadB]);

    // Pruning after removing roadB removes only m2 while keeping m1 (roadA) and mTerrain.
    expect(pruneUnsupportedRoadMarkings(city.markings, [roadA])).toEqual([m1, mTerrain]);
  });

  it('has zero effect on terrain material, height, collision, grip, or race progress', () => {
    const unmarked = STARTER_CITY;
    const terrain = [...(STARTER_CITY.terrain ?? []), ...flatPaintedArea(8, 10, 8, 10, 'asphalt')];
    const marked = {
      ...STARTER_CITY,
      terrain,
      markings: [
        { id: 'arrow' as const, x: -1, z: 3, rotation: 0 as const, surface: { kind: 'road' as const, elevation: 0 } },
        { id: 'striped-zone' as const, x: 9, z: 9, rotation: 90 as const, surface: { kind: 'terrain' as const } },
      ],
    };

    const pUnmarked = createHeightProfile(unmarked);
    const pMarked = createHeightProfile({ ...marked, terrain: unmarked.terrain });
    for (const [x, z] of [[-1, 3], [0, 1], [2, 3]] as const) {
      expect(pMarked.sampleGround(x * GRID_CELL_SIZE, z * GRID_CELL_SIZE, 0))
        .toEqual(pUnmarked.sampleGround(x * GRID_CELL_SIZE, z * GRID_CELL_SIZE, 0));
      expect(pMarked.surfaceContours.materialAt(x, z))
        .toBe(pUnmarked.surfaceContours.materialAt(x, z));
    }

    const courseA = prepareRaceCourse({ ...unmarked, terrain });
    const courseB = prepareRaceCourse(marked);
    let stateA = createRaceState(courseA, ['rally']);
    let stateB = createRaceState(courseB, ['rally']);
    const throttle = [{ accelerate: true, brake: false, left: false, right: false }];
    for (let i = 0; i < 60; i += 1) {
      stateA = stepRace(courseA, stateA, throttle, 1 / 60);
      stateB = stepRace(courseB, stateB, throttle, 1 / 60);
    }
    expect(stateB.cars[0]).toEqual(stateA.cars[0]);
    expect(stateB.elapsedSeconds).toBe(stateA.elapsedSeconds);
  });
});
