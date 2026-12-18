import type { BuildingBlockPieceId } from './catalog.js';
import type { GridCoord } from './grid.js';

/** Cell-relative rectangle at ground level, local to the unrotated placement pivot. */
export interface BuildingFootprint {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export type BuildingRoofForm = 'gable' | 'hip' | 'parapet';
export type BuildingStreetDetail = 'recessed-entry' | 'awning' | 'lit-storefront';

export interface BuildingDescriptor {
  readonly style: BuildingBlockPieceId;
  /** Use these exact wall extents, including the offset from the tile center. */
  readonly footprint: BuildingFootprint;
  /** Base is Y=0; wallHeight excludes the roof. All lengths are fractions of cell size. */
  readonly wallHeight: number;
  readonly storeys: number;
  readonly roof: {
    readonly form: BuildingRoofForm;
    readonly height: number;
    readonly overhang: number;
  };
  /** Window bays and street-level details on the main façade, facing local -Z. */
  readonly windowBays: number;
  readonly streetDetail: BuildingStreetDetail;
  /** Packed 0xRRGGBB sRGB base colors; lighting and occlusion are view-specific. */
  readonly palette: {
    readonly walls: number;
    readonly trim: number;
    readonly accent: number;
    readonly roof: number;
  };
}

type Range = readonly [min: number, max: number];
interface StyleProfile {
  readonly width: Range;
  readonly depth: Range;
  readonly storeys: Range;
  readonly windowBays: Range;
  readonly roofs: readonly BuildingRoofForm[];
  readonly details: readonly BuildingStreetDetail[];
}

const STYLES: Readonly<Record<BuildingBlockPieceId, StyleProfile>> = {
  'building-rowhouse': {
    width: [0.58, 0.69], depth: [0.69, 0.82], storeys: [2, 3], windowBays: [2, 3],
    roofs: ['gable', 'parapet'], details: ['recessed-entry', 'awning'],
  },
  'building-shopfront': {
    width: [0.71, 0.86], depth: [0.58, 0.72], storeys: [2, 3], windowBays: [3, 4],
    roofs: ['parapet', 'hip'], details: ['awning', 'lit-storefront'],
  },
  'building-cottage': {
    width: [0.42, 0.47], depth: [0.73, 0.83], storeys: [1, 2], windowBays: [2, 2],
    roofs: ['gable', 'hip'], details: ['recessed-entry'],
  },
  'building-corner-house': {
    width: [0.74, 0.88], depth: [0.64, 0.78], storeys: [3, 4], windowBays: [3, 5],
    roofs: ['hip', 'parapet'], details: ['awning', 'lit-storefront'],
  },
};

const LEGACY_ACCENTS = [0xa34e50, 0x367373, 0x486573, 0x914f54] as const;
const DUSK_ACCENTS = [0xce543e, 0x469889, 0x39877f, 0xbb5140] as const;

/** Lift the existing deterministic accent choice without re-rolling the descriptor. */
export function calibrateBuildingAccent(accent: number): number {
  const slot = LEGACY_ACCENTS.findIndex(color => color === accent);
  return DUSK_ACCENTS[slot] ?? accent;
}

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
  const pick = <T>(values: readonly T[]): T => values[Math.floor(values.length * next())]!;
  const profile = STYLES[style];
  const halfWidth = span(profile.width) / 2;
  const halfDepth = span(profile.depth) / 2;
  const centerX = span([-0.03, 0.03]);
  const centerZ = span([-0.03, 0.03]);
  const storeys = integer(profile.storeys);
  const roofForm = pick(profile.roofs);

  return {
    style,
    footprint: {
      minX: centerX - halfWidth, maxX: centerX + halfWidth,
      minZ: centerZ - halfDepth, maxZ: centerZ + halfDepth,
    },
    storeys,
    wallHeight: storeys * span([0.31, 0.37]),
    roof: {
      form: roofForm,
      height: roofForm === 'parapet' ? span([0.05, 0.09]) : span([0.15, 0.24]),
      overhang: roofForm === 'parapet' ? span([0.01, 0.025]) : span([0.035, 0.075]),
    },
    windowBays: integer(profile.windowBays),
    streetDetail: pick(profile.details),
    palette: {
      walls: pick([0xe9e5db, 0xdddfe2, 0xe9dfd6, 0xe0e5e0]),
      trim: pick([0xf1ede4, 0xd4dce4, 0xf2e5d6]),
      accent: pick(LEGACY_ACCENTS),
      roof: pick([0x3f455c, 0x4a556a, 0x655660]),
    },
  };
}
