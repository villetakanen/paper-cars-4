import { describe, expect, it } from 'vitest';
import { isCarPoseClear } from '../mode2/collision.js';
import { createCourseGeometry } from '../mode2/courseGeometry.js';
import { BLOCK_ROTATIONS, type BlockRotation } from './catalog.js';
import { HEIGHT_STEP, roadHeightOffset } from './elevation.js';
import { getPlacedRoadOpenings, rotateCardinalDirection, rotateLocalPointXZ } from './footprints.js';
import type { PlacedRoadBlock } from './grid.js';
import type { CityDefinition } from './markers.js';
import { createHeightProfile } from './profile.js';
import { planSculpt } from './sculpt.js';

const bend = { x: 0, z: 0, pieceId: 'empty-road-corner-large', rotation: 0 } as const;
const west = { x: -1, z: 0, pieceId: 'empty-road', rotation: 0 } as const;
const south = { x: 1, z: 2, pieceId: 'empty-road', rotation: 90 } as const;
const levelCity: CityDefinition = {
  id: 'bend', name: 'Bend', cellSize: 1, blocks: [west, bend, south],
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
};

function ends(block: PlacedRoadBlock) {
  return Object.fromEntries(getPlacedRoadOpenings(block).map(({ direction, from }) =>
    [direction, roadHeightOffset(block, 1, ...from) / HEIGHT_STEP]));
}

describe('Large bend grades', () => {
  it.each(BLOCK_ROTATIONS)('grades both bend shapes in either direction at %s°', rotation => {
    for (const pieceId of ['empty-road-corner-large', 'empty-road-corner-large-open', 'road-curve'] as const) {
      for (const higher of ['west', 'south'] as const) {
        const uphill = rotateCardinalDirection(higher, rotation);
        const block = { ...bend, x: -2, z: 3, pieceId, rotation, elevation: 4, slope: { uphill, highElevation: 7 } };
        const cellSize = 1.25;
        const profile = createHeightProfile({ blocks: [block], cellSize });
        for (const { direction, from, to } of getPlacedRoadOpenings(block)) {
          for (const [x, z] of [from, to]) {
            expect(roadHeightOffset(block, cellSize, x * cellSize, z * cellSize) / HEIGHT_STEP)
              .toBeCloseTo(direction === uphill ? 7 : 4, 8);
          }
        }
        for (const fraction of [0.2, 0.4, 0.6, 0.8]) {
          const angle = Math.PI / 2 * fraction;
          const expected = 4 + 3 * (higher === 'south' ? fraction : 1 - fraction);
          for (const radius of [1.32, 1.66]) {
            const point = rotateLocalPointXZ({
              x: -0.5 + radius * Math.sin(angle), z: 1.5 - radius * Math.cos(angle),
            }, rotation);
            expect(profile.sampleGround((block.x + point.x) * cellSize, (block.z + point.z) * cellSize))
              .toEqual({ surface: 'road', y: expect.closeTo(expected * HEIGHT_STEP, 8) });
          }
        }
      }
    }
  });

  it.each(BLOCK_ROTATIONS)('grades approaches through three notches and restores the level bend at %s°', rotation => {
    const blocks = levelCity.blocks.map(block => ({
      ...block, ...rotateLocalPointXZ(block, rotation), rotation: (block.rotation + rotation) % 360 as BlockRotation,
    }));
    let city: CityDefinition = { ...levelCity, blocks };
    const westExit = rotateCardinalDirection('west', rotation);
    const southExit = rotateCardinalDirection('south', rotation);
    for (const [tool, height] of [
      ['elevate', 1], ['elevate', 2], ['elevate', 3], ['elevate', 4],
      ['de-elevate', 3], ['de-elevate', 2], ['de-elevate', 1], ['de-elevate', 0],
    ] as const) {
      const plan = planSculpt(city, { tool, cells: [blocks[2]!], height: 0 });
      expect(plan.reason).toBeUndefined();
      expect(plan.blocks[0]).toBe(blocks[0]);
      expect(ends(plan.blocks[1]!)).toEqual({ [westExit]: 0, [southExit]: height <= 3 ? height : 0 });
      city = { ...city, ...plan };
    }
  });

  it('retains the opposite automatic exit and preserves a manually authored grade', () => {
    const city = { ...levelCity, blocks: [west, {
      ...bend, elevation: 0, slope: { uphill: 'south', highElevation: 1, automaticBaseElevation: 0 },
    }, { ...south, elevation: 1 }] } satisfies CityDefinition;
    const automatic = planSculpt(city, { tool: 'elevate', cells: [west], height: 0 });
    expect(automatic.reason).toBeUndefined();
    expect(ends(automatic.blocks[1]!)).toEqual({ west: 1, south: 1 });
    const manual = { ...bend, elevation: 0, slope: { uphill: 'south', highElevation: 1 } } as const;
    const besideManual = planSculpt({ ...city, blocks: [west, manual, city.blocks[2]!] },
      { tool: 'elevate', cells: [west], height: 0 });
    expect(besideManual.reason).toBeUndefined();
    expect(besideManual.blocks[1]).toBe(manual);
  });

  it('lowers a neighbouring exit while keeping the far end of the bend at its original height', () => {
    const terrain = [];
    for (let z = -2; z <= 3; z += 1) {
      for (let x = -2; x <= 3; x += 1) {
        terrain.push({ x, z, corners: { northwest: 1, northeast: 1, southeast: 1, southwest: 1 } });
      }
    }
    const city = { ...levelCity, terrain, blocks: levelCity.blocks.map(block => ({ ...block, elevation: 1 })) };
    const lowered = planSculpt(city, { tool: 'de-elevate', cells: [south], height: 0 });
    expect(lowered.reason).toBeUndefined();
    expect(ends(lowered.blocks[1]!)).toEqual({ west: 1, south: 0 });
    const profile = createHeightProfile({ ...city, ...lowered });
    expect(profile.cutRoads.has(lowered.blocks[1]!)).toBe(true);
    const { field } = createCourseGeometry(lowered.blocks, 1, city.id, profile, lowered.terrain);
    for (let i = 0; i <= 12; i += 1) {
      const angle = i * Math.PI / 24;
      const x = -0.5 + 1.5 * Math.sin(angle), z = 1.5 - 1.5 * Math.cos(angle);
      const { y } = profile.sampleGround(x, z);
      for (const heading of [Math.PI / 2 + angle, 3 * Math.PI / 2 + angle]) {
        expect(isCarPoseClear(field!, { x, y, z, heading, archetype: 'sports', grounded: true })).toBe(true);
      }
    }
  });
});
