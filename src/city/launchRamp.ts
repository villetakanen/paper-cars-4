import type { BlockRotation } from './catalog.js';
import type { GridCoord } from './grid.js';

export const LAUNCH_RAMP_ID = 'road-launch-ramp';
export const LAUNCH_RAMP_ENTRY = -0.5;
// The two-tile footprint includes a short bevel beyond the top of the driving face.
export const LAUNCH_RAMP_END = 1.5;
const NATIVE_LIP = 3.92929;
export const LAUNCH_RAMP_LIP = LAUNCH_RAMP_ENTRY + NATIVE_LIP / 2;
export const LAUNCH_RAMP_HALF_WIDTH = 0.4;

// Road surface of Kenney's track-road-wide-straight-hill-beginning, sampled at
// its mesh seams, in native coordinates before the 1/2 placement scale.
const PROFILE = [
  [0, 0.1], [0.41994, 0.10462], [0.83924, 0.11967], [1.25701, 0.14735],
  [1.67235, 0.19048], [2.08441, 0.25286], [2.49056, 0.3394], [2.88652, 0.4564],
  [3.26617, 0.61191], [3.61842, 0.81439], [NATIVE_LIP, 1.07071],
] as const;

export function launchRampLocal(block: GridCoord & { readonly rotation: BlockRotation },
  cellSize: number, x: number, z: number) {
  const dx = x / cellSize - block.x;
  const dz = z / cellSize - block.z;
  switch (block.rotation) {
    case 0: return { across: dx, along: dz };
    case 90: return { across: dz, along: -dx };
    case 180: return { across: -dx, along: -dz };
    case 270: return { across: -dz, along: dx };
  }
}

export function launchRampRise(along: number, cellSize: number): number {
  const distance = Math.max(0, Math.min(NATIVE_LIP, (along - LAUNCH_RAMP_ENTRY) * 2));
  for (let i = 1; i < PROFILE.length; i++) {
    const [z1, y1] = PROFILE[i]!;
    if (distance > z1) continue;
    const [z0, y0] = PROFILE[i - 1]!;
    return (y0 + (y1 - y0) * (distance - z0) / (z1 - z0) - 0.1) * cellSize / 2;
  }
  return (PROFILE.at(-1)![1] - PROFILE[0][1]) * cellSize / 2;
}

export const LAUNCH_RAMP_LIP_ANGLE = Math.atan2(1.07071 - 0.81439, NATIVE_LIP - 3.61842);
