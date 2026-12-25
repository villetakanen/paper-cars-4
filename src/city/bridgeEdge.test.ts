import { expect, test } from 'vitest';
import { isCarPoseClear } from '../mode2/collision.js';
import { createCourseGeometry } from '../mode2/courseGeometry.js';
import { createBridgeSpans } from './bridge.js';
import type { PlacedRoadBlock } from './grid.js';
import { createHeightProfile, HEIGHT_STEP } from './profile.js';
import { planSculpt } from './sculpt.js';
import { copyTerrainTile } from './terrain.js';

function plateauTile(x: number, z: number) {
  return copyTerrainTile({ x, z }, { northwest: 3, northeast: 3, southeast: 3, southwest: 3 });
}

test('a level deck on the side of a plateau protects its exposed edge and keeps its mouths open', () => {
  const block: PlacedRoadBlock = { pieceId: 'road-straight', x: 0, z: 0, rotation: 90, elevation: 3 };
  const blocks = [-1, 0, 1].map(z => ({ ...block, z }));
  const terrain = [0, 1].flatMap(x => [-2, -1, 0, 1, 2].map(z => plateauTile(x, z)));
  const profile = createHeightProfile({ blocks, cellSize: 1, terrain });
  const deckY = block.elevation! * HEIGHT_STEP;
  expect(deckY - profile.terrainOffset(0, 0)).toBeLessThan(HEIGHT_STEP);

  const span = createBridgeSpans(blocks, 1, profile).find(({ block }) => block === blocks[1])!;
  expect(span.slab.maxY).toBe(deckY);
  expect(span.guardrails).toHaveLength(1);
  const [westRail] = span.guardrails;
  expect(westRail?.minX).toBe(span.slab.minX);

  const field = createCourseGeometry(blocks, 1, 'plateau-edge', profile, terrain).field!;
  const pose = { archetype: 'sports', x: 0, y: deckY, z: 0, heading: 0 } as const;
  expect(isCarPoseClear(field, { ...pose, x: westRail!.maxX })).toBe(false);
  expect(isCarPoseClear(field, { ...pose, x: -westRail!.maxX })).toBe(true);
  for (const z of [-0.5, 0, 0.5]) {
    expect(isCarPoseClear(field, { ...pose, z })).toBe(true);
    expect(profile.sampleGround(0, z, deckY)).toEqual({ surface: 'road', y: deckY });
  }

  const city = {
    id: 'plateau-edge', name: 'Plateau Edge', blocks, cellSize: 1, terrain,
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  };
  const raised = planSculpt(city, { tool: 'elevate', cells: [{ x: 0, z: 0 }], height: 0 });
  expect(raised.reason).toBeUndefined();
  expect(raised.blocks[1]?.elevation).toBe(4);
});
