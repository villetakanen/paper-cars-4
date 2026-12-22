import type { BuildingBlockPieceId } from './catalog.js';
import { worldUnits } from './scale.js';
import type { GridCoord } from './grid.js';

/** Cell-relative rectangle at ground level, local to the unrotated placement pivot. */
export interface BuildingFootprint {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface BuildingDescriptor {
  readonly style: BuildingBlockPieceId;
  readonly footprint: BuildingFootprint;
  readonly wallHeight: number;
  readonly storeys: number;
  readonly roof: { readonly height: number; readonly overhang: number };
  readonly windowBays: number;
  readonly palette: { readonly walls: number; readonly accent: number };
}

type Range = readonly [min: number, max: number];
interface StyleProfile {
  readonly width: Range;
  readonly depth: Range;
  readonly storeys: Range;
  readonly height: number; // metres per level, or overall height for a utility structure
  readonly bays: Range;
}

// Keep the original four keys and their footprint ranges for saved lots.
const STYLES: Record<BuildingBlockPieceId, StyleProfile> = {
  'building-rowhouse': { width: [.58,.69], depth: [.69,.82], storeys: [3,4], height: 3.1, bays: [5,7] },
  'building-shopfront': { width: [.71,.86], depth: [.58,.72], storeys: [2,3], height: 3.2, bays: [5,7] },
  'building-cottage': { width: [.42,.47], depth: [.73,.83], storeys: [2,2], height: 3.1, bays: [3,5] },
  'building-corner-house': { width: [.74,.88], depth: [.64,.78], storeys: [2,3], height: 3.25, bays: [3,4] },
  'building-workshop': { width: [.87,.93], depth: [.48,.6], storeys: [1,1], height: 5.6, bays: [2,2] },
  'building-pump': { width: [.77,.88], depth: [.48,.63], storeys: [1,1], height: 8.5, bays: [3,4] },
  'building-signal': { width: [.26,.32], depth: [.31,.38], storeys: [1,1], height: 10.2, bays: [5,7] },
  'building-works': { width: [.84,.92], depth: [.54,.72], storeys: [1,1], height: 7.5, bays: [3,3] },
  'building-terminal': { width: [.85,.93], depth: [.51,.62], storeys: [1,1], height: 4.2, bays: [6,8] },
  'building-water': { width: [.35,.4], depth: [.35,.4], storeys: [1,1], height: 12, bays: [1,1] },
  'building-fire': { width: [.87,.93], depth: [.45,.6], storeys: [1,1], height: 12, bays: [3,3] },
};

function variationSource(key: string): () => number {
  // FNV-1a over UTF-16 code units, then an integer-only Mulberry32 stream.
  let state = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    state = Math.imul(state ^ key.charCodeAt(i), 0x01000193);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
  };
}

/** Stable from saved placement identity alone; placement applies scale and quarter-turn separately. */
export function generateBuildingDescriptor(
  cityId: string,
  { x, z }: GridCoord,
  style: BuildingBlockPieceId,
): BuildingDescriptor {
  const next = variationSource(JSON.stringify([cityId, x, z, style]));
  const span = ([min, max]: Range) => min + (max - min) * next();
  const integer = ([min, max]: Range) => min + Math.floor((max - min + 1) * next());
  const profile = STYLES[style];
  const halfWidth = span(profile.width) / 2;
  const halfDepth = span(profile.depth) / 2;
  const centerX = span([-0.03, 0.03]);
  const centerZ = span([-0.03, 0.03]);
  const storeys = integer(profile.storeys);
  const warm = [0xce4930, 0xd65b38, 0xbf4030];
  const cool = [0x468f83, 0x397d78, 0x559688];
  const accents = ['building-rowhouse', 'building-cottage', 'building-works', 'building-signal'].includes(style)
    ? cool : warm;
  return {
    style, storeys,
    footprint: {
      minX: centerX - halfWidth, maxX: centerX + halfWidth,
      minZ: centerZ - halfDepth, maxZ: centerZ + halfDepth,
    },
    wallHeight: worldUnits(storeys * profile.height),
    roof: { height: worldUnits(.22), overhang: worldUnits(.24) },
    windowBays: integer(profile.bays),
    palette: {
      walls: [0xfff0d5, 0xf3e7d4, 0xf2eee3][integer([0,2])]!,
      accent: accents[integer([0,2])]!,
    },
  };
}
