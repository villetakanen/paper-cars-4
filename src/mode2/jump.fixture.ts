import type { CityDefinition } from '../city/index.js';

// A northbound approach, two-tile ramp, one-tile gap, and a lower landing road.
export const JUMP_CITY: CityDefinition = {
  id: 'jump-fixture', name: 'Jump Test', cellSize: 1,
  blocks: [
    ...[-5, -4, -3, 1, 2, 3, 4, 5, 6].map(z => ({ x: 0, z, pieceId: 'road-straight', rotation: 90 } as const)),
    { x: 2, z: 0, pieceId: 'road-straight', rotation: 90 },
    { x: 0, z: 0, pieceId: 'road-launch-ramp', rotation: 180 },
  ],
  markers: { startFinish: { x: 0, z: 5 }, routeCheckpoints: [{ x: 0, z: -3 }], repairSlots: [{ x: 2, z: 0 }] },
};
