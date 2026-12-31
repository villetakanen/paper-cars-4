import type { BlockRotation, GroundPoint, GroundPolygon } from './catalog.js';
import { isElevation } from './elevation.js';
import { getPlacedRoadSurface, groundContainsPoint, rotateLocalPointXZ } from './footprints.js';
import {
  getRoadBlocksCoveringPoint,
  gridCoordKey,
  isDrivableBlock,
  isIntegerGridCoord,
  isValidBlockRotation,
  normalizeGridCoord,
  sameGridCoord,
  type GridCoord,
  type PlacedRoadBlock,
} from './grid.js';
import type { TerrainTile } from './terrain.js';

export const MARKING_IDS = [
  'solid-line',
  'dashed-line',
  'arrow',
  'striped-zone',
  'quarter-circle',
] as const;

export type MarkingId = (typeof MARKING_IDS)[number];

/** Small vertical clearance (world units) so paint overlays sit cleanly above asphalt and pavement without z-fighting. */
export const MARKING_SURFACE_LIFT = 0.004;

export type MarkingSurface =
  | { readonly kind: 'terrain' }
  | { readonly kind: 'road'; readonly elevation: number };

export interface PlacedMarking extends GridCoord {
  readonly id: MarkingId;
  readonly rotation: BlockRotation;
  readonly surface: MarkingSurface;
}

export interface MarkingDimensions {
  readonly widthUnits: number;
  readonly lengthUnits: number;
  readonly strokeWidthUnits?: number;
  readonly radiusUnits?: number;
}

export interface MarkingDefinition {
  readonly id: MarkingId;
  readonly label: string;
  readonly selectionModel: 'single-cell' | '2×2';
  readonly color: number;
  /** Local anchor-relative grid polygons forming the painted ink at rotation 0. */
  readonly shapes: readonly GroundPolygon[];
  /** Local anchor-relative integer cells covered by the tool's fixed footprint at rotation 0. */
  readonly footprintCells: readonly GridCoord[];
  /** Human-readable fixed dimensions in grid units (1 unit = 16 m). */
  readonly dimensions: MarkingDimensions;
}

export const MARKING_TOOL_PREFIX = 'marking-' as const;
export type MarkingToolId = `${typeof MARKING_TOOL_PREFIX}${MarkingId}`;

export const MARKING_LABELS = {
  'solid-line': 'Solid line',
  'dashed-line': 'Dashed line',
  arrow: 'Arrow',
  'striped-zone': 'Striped zone',
  'quarter-circle': 'Quarter circle',
} as const satisfies Record<MarkingId, string>;

export const MARKING_COLORS = {
  ivory: 0xf3f1e8,
  amber: 0xf2b938,
} as const;

/** Centerline radius, inner radius, outer radius, and segment count for the 2×2 Quarter circle ring. */
export const QUARTER_CIRCLE_CENTER: GroundPoint = [-0.5, 1.5];
export const QUARTER_CIRCLE_RADIUS = 1.5;
export const QUARTER_CIRCLE_STROKE_WIDTH = 0.22;
export const QUARTER_CIRCLE_INNER_RADIUS = QUARTER_CIRCLE_RADIUS - QUARTER_CIRCLE_STROKE_WIDTH / 2;
export const QUARTER_CIRCLE_OUTER_RADIUS = QUARTER_CIRCLE_RADIUS + QUARTER_CIRCLE_STROKE_WIDTH / 2;
export const QUARTER_CIRCLE_SEGMENTS = 16;

const SINGLE_CELL: readonly GridCoord[] = Object.freeze([Object.freeze({ x: 0, z: 0 })]);
const TWO_BY_TWO_CELLS: readonly GridCoord[] = Object.freeze([
  Object.freeze({ x: 0, z: 0 }),
  Object.freeze({ x: 1, z: 0 }),
  Object.freeze({ x: 0, z: 1 }),
  Object.freeze({ x: 1, z: 1 }),
]);

function rect(x0: number, z0: number, x1: number, z1: number): GroundPolygon {
  return Object.freeze([
    Object.freeze([x0, z0] as const),
    Object.freeze([x0, z1] as const),
    Object.freeze([x1, z1] as const),
    Object.freeze([x1, z0] as const),
  ]);
}

function buildSolidLineShapes(): readonly GroundPolygon[] {
  // Subdivided east–west bar (1.0 × 0.14) matching road-straight length at rotation 0.
  const segments = 4;
  const halfW = 0.07;
  const polygons: GroundPolygon[] = [];
  for (let i = 0; i < segments; i += 1) {
    const x0 = -0.5 + i / segments;
    const x1 = -0.5 + (i + 1) / segments;
    polygons.push(rect(x0, -halfW, x1, halfW));
  }
  return Object.freeze(polygons);
}

function buildDashedLineShapes(): readonly GroundPolygon[] {
  // Two balanced dashes along east–west axis (each 0.36 × 0.12, gap 0.16, end margin 0.06).
  return Object.freeze([
    rect(-0.44, -0.06, -0.08, 0.06),
    rect(0.08, -0.06, 0.44, 0.06),
  ]);
}

function buildArrowShapes(): readonly GroundPolygon[] {
  // North-pointing arrow (-Z at rotation 0): fits strictly inside a 0.80-wide road in all 4 rotations.
  return Object.freeze([
    rect(-0.09, -0.02, 0.09, 0.36),
    Object.freeze([
      Object.freeze([-0.28, -0.02] as const),
      Object.freeze([0.28, -0.02] as const),
      Object.freeze([0, -0.36] as const),
    ]),
  ]);
}

/** Clips a convex polygon against half-plane a*x + b*z + c >= 0. */
function clipHalfPlane(poly: readonly GroundPoint[], a: number, b: number, c: number): GroundPoint[] {
  const out: GroundPoint[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i += 1) {
    const p1 = poly[i]!;
    const p2 = poly[(i + 1) % n]!;
    const d1 = a * p1[0] + b * p1[1] + c;
    const d2 = a * p2[0] + b * p2[1] + c;
    if (d1 >= -1e-9) out.push(p1);
    if ((d1 >= 0 && d2 < 0) || (d1 < 0 && d2 >= 0)) {
      const t = d1 / (d1 - d2);
      out.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]);
    }
  }
  return out;
}

function buildStripedZoneShapes(): readonly GroundPolygon[] {
  // Square 0.74 × 0.74 hazard zone with 45° diagonal rally stripes; fits inside 0.80-wide road in all 4 rotations.
  const half = 0.37;
  const square: GroundPoint[] = [
    [-half, -half],
    [-half, half],
    [half, half],
    [half, -half],
  ];
  const bands: readonly (readonly [number, number])[] = [
    [-0.72, -0.56],
    [-0.44, -0.28],
    [-0.16, 0.0],
    [0.12, 0.28],
    [0.40, 0.56],
  ];
  const polygons: GroundPolygon[] = [];
  for (const [lo, hi] of bands) {
    let poly = clipHalfPlane(square, 1, 1, -lo);
    poly = clipHalfPlane(poly, -1, -1, hi);
    if (poly.length >= 3) {
      polygons.push(Object.freeze(poly.map(([x, z]) => Object.freeze([x, z] as const))));
    }
  }
  // Thin border bars on the two sides perpendicular to the stripe direction so the box reads clearly at speed.
  const bar = 0.035;
  polygons.push(rect(-half, -half, half, -half + bar));
  polygons.push(rect(-half, half - bar, half, half));
  return Object.freeze(polygons);
}

function buildQuarterCircleShapes(): readonly GroundPolygon[] {
  // Exact 90° arc centered at (-0.5, 1.5), matching road-curve's 2×2 anchor & rotation convention.
  const [cx, cz] = QUARTER_CIRCLE_CENTER;
  const polygons: GroundPolygon[] = [];
  for (let i = 0; i < QUARTER_CIRCLE_SEGMENTS; i += 1) {
    const a0 = (i / QUARTER_CIRCLE_SEGMENTS) * (Math.PI / 2);
    const a1 = ((i + 1) / QUARTER_CIRCLE_SEGMENTS) * (Math.PI / 2);
    const p = (angle: number, radius: number): GroundPoint => Object.freeze([
      cx + radius * Math.sin(angle),
      cz - radius * Math.cos(angle),
    ] as const);
    polygons.push(Object.freeze([
      p(a0, QUARTER_CIRCLE_INNER_RADIUS),
      p(a1, QUARTER_CIRCLE_INNER_RADIUS),
      p(a1, QUARTER_CIRCLE_OUTER_RADIUS),
      p(a0, QUARTER_CIRCLE_OUTER_RADIUS),
    ]));
  }
  return Object.freeze(polygons);
}

export const MARKING_CATALOG: Readonly<Record<MarkingId, MarkingDefinition>> = Object.freeze({
  'solid-line': Object.freeze({
    id: 'solid-line',
    label: MARKING_LABELS['solid-line'],
    selectionModel: 'single-cell',
    color: MARKING_COLORS.ivory,
    shapes: buildSolidLineShapes(),
    footprintCells: SINGLE_CELL,
    dimensions: Object.freeze({ widthUnits: 1.0, lengthUnits: 0.14, strokeWidthUnits: 0.14 }),
  }),
  'dashed-line': Object.freeze({
    id: 'dashed-line',
    label: MARKING_LABELS['dashed-line'],
    selectionModel: 'single-cell',
    color: MARKING_COLORS.ivory,
    shapes: buildDashedLineShapes(),
    footprintCells: SINGLE_CELL,
    dimensions: Object.freeze({ widthUnits: 0.88, lengthUnits: 0.12, strokeWidthUnits: 0.12 }),
  }),
  arrow: Object.freeze({
    id: 'arrow',
    label: MARKING_LABELS.arrow,
    selectionModel: 'single-cell',
    color: MARKING_COLORS.ivory,
    shapes: buildArrowShapes(),
    footprintCells: SINGLE_CELL,
    dimensions: Object.freeze({ widthUnits: 0.56, lengthUnits: 0.72, strokeWidthUnits: 0.18 }),
  }),
  'striped-zone': Object.freeze({
    id: 'striped-zone',
    label: MARKING_LABELS['striped-zone'],
    selectionModel: 'single-cell',
    color: MARKING_COLORS.amber,
    shapes: buildStripedZoneShapes(),
    footprintCells: SINGLE_CELL,
    dimensions: Object.freeze({ widthUnits: 0.74, lengthUnits: 0.74, strokeWidthUnits: 0.11 }),
  }),
  'quarter-circle': Object.freeze({
    id: 'quarter-circle',
    label: MARKING_LABELS['quarter-circle'],
    selectionModel: '2×2',
    color: MARKING_COLORS.ivory,
    shapes: buildQuarterCircleShapes(),
    footprintCells: TWO_BY_TWO_CELLS,
    dimensions: Object.freeze({
      widthUnits: 2.0,
      lengthUnits: 2.0,
      strokeWidthUnits: QUARTER_CIRCLE_STROKE_WIDTH,
      radiusUnits: QUARTER_CIRCLE_RADIUS,
    }),
  }),
});

export function isMarkingId(value: unknown): value is MarkingId {
  return typeof value === 'string' && Object.hasOwn(MARKING_CATALOG, value);
}

export function getMarkingDefinition(id: MarkingId): MarkingDefinition {
  return MARKING_CATALOG[id];
}

export function isValidMarkingSurface(value: unknown): value is MarkingSurface {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const surface = value as { kind?: unknown; elevation?: unknown };
  if (surface.kind === 'terrain') return surface.elevation === undefined;
  return surface.kind === 'road' && isElevation(surface.elevation);
}

export function copyNormalizedMarking(marking: PlacedMarking): PlacedMarking {
  const surface: MarkingSurface = marking.surface.kind === 'road'
    ? { kind: 'road', elevation: 0 + marking.surface.elevation }
    : { kind: 'terrain' };
  return {
    ...normalizeGridCoord(marking),
    id: marking.id,
    rotation: marking.rotation,
    surface,
  };
}

export function sameMarkingSurface(a: MarkingSurface, b: MarkingSurface): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === 'terrain' || (b.kind === 'road' && a.elevation === b.elevation);
}

export function sameMarking(a: PlacedMarking, b: PlacedMarking): boolean {
  return sameGridCoord(a, b)
    && a.id === b.id
    && a.rotation === b.rotation
    && sameMarkingSurface(a.surface, b.surface);
}

export function sameMarkings(
  a: readonly PlacedMarking[] = [],
  b: readonly PlacedMarking[] = [],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((marking, index) => sameMarking(marking, b[index]!));
}

export function getPlacedMarkingShapes(
  marking: Pick<PlacedMarking, 'id' | 'x' | 'z' | 'rotation'>,
): readonly GroundPolygon[] {
  const def = MARKING_CATALOG[marking.id];
  return def.shapes.map((polygon) => polygon.map(([lx, lz]) => {
    const rotated = rotateLocalPointXZ({ x: lx, z: lz }, marking.rotation);
    return [marking.x + rotated.x, marking.z + rotated.z] as const;
  }));
}

export function getPlacedMarkingCells(
  marking: Pick<PlacedMarking, 'id' | 'x' | 'z' | 'rotation'>,
): readonly GridCoord[] {
  const def = MARKING_CATALOG[marking.id];
  return def.footprintCells.map((offset) => {
    const rotated = rotateLocalPointXZ(offset, marking.rotation);
    return normalizeGridCoord({ x: marking.x + rotated.x, z: marking.z + rotated.z });
  });
}

function getRoadDeckPolygonsAtElevation(
  blocks: readonly PlacedRoadBlock[],
  elevation: number,
): readonly GroundPolygon[] {
  const polygons: GroundPolygon[] = [];
  for (const block of blocks) {
    if (!isDrivableBlock(block) || (block.elevation ?? 0) !== elevation) continue;
    const surface = getPlacedRoadSurface(block);
    if (surface) polygons.push(...surface.polygons);
  }
  return polygons;
}

/** Collects road blocks at a given elevation whose drivable surface covers a fractional grid point. */
export function findRoadDecksCoveringPoint(
  blocks: readonly PlacedRoadBlock[],
  point: GridCoord,
  elevation?: number,
): PlacedRoadBlock[] {
  return getRoadBlocksCoveringPoint(blocks, point, elevation);
}

function polygonSamplesInside(polygon: GroundPolygon, containers: readonly GroundPolygon[]): boolean {
  if (containers.length === 0) return false;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    cx += a[0];
    cz += a[1];
    if (!groundContainsPoint(containers, { x: a[0], z: a[1] })) return false;
    if (!groundContainsPoint(containers, { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2 })) return false;
  }
  return groundContainsPoint(containers, { x: cx / polygon.length, z: cz / polygon.length });
}

export function isMarkingSupportedOnRoadDeck(
  blocks: readonly PlacedRoadBlock[],
  marking: Pick<PlacedMarking, 'id' | 'x' | 'z' | 'rotation'>,
  elevation: number,
): boolean {
  const deckPolygons = getRoadDeckPolygonsAtElevation(blocks, elevation);
  if (deckPolygons.length === 0) return false;
  const shapes = getPlacedMarkingShapes(marking);
  return shapes.every((poly) => polygonSamplesInside(poly, deckPolygons));
}

export function isMarkingSupportedOnTerrain(
  city: { readonly blocks: readonly PlacedRoadBlock[]; readonly terrain?: readonly TerrainTile[] },
  marking: Pick<PlacedMarking, 'id' | 'x' | 'z' | 'rotation'>,
): { readonly ok: boolean; readonly reason?: string } {
  const cells = getPlacedMarkingCells(marking);
  const terrainByKey = new Map((city.terrain ?? []).map((tile) => [gridCoordKey(tile), tile]));
  for (const cell of cells) {
    const tile = terrainByKey.get(gridCoordKey(cell));
    if (!tile || tile.paint === undefined) {
      return { ok: false, reason: 'Paint the ground surface before placing a marking here.' };
    }
    const heights = [
      tile.corners.northwest,
      tile.corners.northeast,
      tile.corners.southeast,
      tile.corners.southwest,
    ];
    if (Math.max(...heights) - Math.min(...heights) >= 4) {
      return { ok: false, reason: 'Markings require continuous ground without a cliff step.' };
    }
  }
  for (let i = 0; i < cells.length; i += 1) {
    const a = terrainByKey.get(gridCoordKey(cells[i]!))!;
    for (let j = i + 1; j < cells.length; j += 1) {
      const b = terrainByKey.get(gridCoordKey(cells[j]!))!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      if (Math.abs(dx) + Math.abs(dz) !== 1) continue;
      const pairDiff = dx === 1
        ? [a.corners.northeast - b.corners.northwest, a.corners.southeast - b.corners.southwest]
        : dx === -1
          ? [a.corners.northwest - b.corners.northeast, a.corners.southwest - b.corners.southeast]
          : dz === 1
            ? [a.corners.southwest - b.corners.northwest, a.corners.southeast - b.corners.northeast]
            : [a.corners.northwest - b.corners.southwest, a.corners.northeast - b.corners.southeast];
      if (pairDiff.some((diff) => Math.abs(diff) >= 4)) {
        return { ok: false, reason: 'Markings require continuous ground without a cliff step.' };
      }
    }
  }
  return { ok: true };
}

export function hasMarkingSupport(
  city: { readonly blocks: readonly PlacedRoadBlock[]; readonly terrain?: readonly TerrainTile[] },
  marking: PlacedMarking,
): boolean {
  if (marking.surface.kind === 'road') {
    return isMarkingSupportedOnRoadDeck(city.blocks, marking, marking.surface.elevation);
  }
  return isMarkingSupportedOnTerrain(city, marking).ok;
}

export function pruneUnsupportedRoadMarkings(
  markings: readonly PlacedMarking[] | undefined,
  blocks: readonly PlacedRoadBlock[],
): readonly PlacedMarking[] | undefined {
  if (markings === undefined || markings.length === 0) return markings;
  const kept = markings.filter((marking) =>
    marking.surface.kind === 'terrain'
    || isMarkingSupportedOnRoadDeck(blocks, marking, marking.surface.elevation),
  );
  return kept.length === markings.length ? markings : kept;
}

export type MarkingPlacementProposal =
  | {
      readonly state: 'ready';
      readonly marking: PlacedMarking;
      readonly cells: readonly GridCoord[];
    }
  | {
      readonly state: 'blocked' | 'incomplete' | 'unchanged';
      readonly reason: string;
      readonly cells: readonly GridCoord[];
    };

export function planMarkingPlacement(
  city: {
    readonly blocks: readonly PlacedRoadBlock[];
    readonly terrain?: readonly TerrainTile[];
    readonly markings?: readonly PlacedMarking[];
  },
  id: MarkingId,
  coord: GridCoord,
  rotation: BlockRotation,
  explicitElevation?: number,
): MarkingPlacementProposal {
  const normalizedCoord = normalizeGridCoord(coord);
  const cells = isMarkingId(id) && isValidBlockRotation(rotation)
    ? getPlacedMarkingCells({ id, x: normalizedCoord.x, z: normalizedCoord.z, rotation })
    : [normalizedCoord];

  if (!isMarkingId(id) || !isIntegerGridCoord(coord) || !isValidBlockRotation(rotation)) {
    return { state: 'blocked', reason: 'Choose a valid grid cell and marking.', cells };
  }
  if (explicitElevation !== undefined && !isElevation(explicitElevation)) {
    return { state: 'blocked', reason: 'Choose a valid road height.', cells };
  }

  let surface: MarkingSurface;
  if (explicitElevation !== undefined) {
    const decks = findRoadDecksCoveringPoint(city.blocks, normalizedCoord, explicitElevation);
    if (decks.length === 0) {
      return { state: 'blocked', reason: 'Choose a road deck at the selected height.', cells };
    }
    if (!isMarkingSupportedOnRoadDeck(city.blocks, { id, ...normalizedCoord, rotation }, explicitElevation)) {
      return {
        state: 'blocked',
        reason: 'Marking footprint extends beyond this road deck. Rotate or choose painted ground.',
        cells,
      };
    }
    surface = { kind: 'road', elevation: explicitElevation };
  } else {
    const decks = findRoadDecksCoveringPoint(city.blocks, normalizedCoord);
    const elevations = [...new Set(decks.map((block) => block.elevation ?? 0))];
    if (elevations.length > 1) {
      return {
        state: 'incomplete',
        reason: 'This cell has multiple road decks. Choose a road height.',
        cells,
      };
    }
    if (elevations.length === 1) {
      const elevation = elevations[0]!;
      if (!isMarkingSupportedOnRoadDeck(city.blocks, { id, ...normalizedCoord, rotation }, elevation)) {
        return {
          state: 'blocked',
          reason: 'Marking footprint extends beyond this road deck. Rotate or choose painted ground.',
          cells,
        };
      }
      surface = { kind: 'road', elevation };
    } else {
      const terrainCheck = isMarkingSupportedOnTerrain(city, { id, ...normalizedCoord, rotation });
      if (!terrainCheck.ok) {
        return { state: 'blocked', reason: terrainCheck.reason!, cells };
      }
      surface = { kind: 'terrain' };
    }
  }

  const candidate = copyNormalizedMarking({ id, ...normalizedCoord, rotation, surface });
  if (city.markings?.some((existing) => sameMarking(existing, candidate))) {
    return { state: 'unchanged', reason: 'This marking is already placed here.', cells };
  }

  return { state: 'ready', marking: candidate, cells };
}

export function placeMarkingInCity<T extends {
  readonly blocks: readonly PlacedRoadBlock[];
  readonly terrain?: readonly TerrainTile[];
  readonly markings?: readonly PlacedMarking[];
}>(city: T, marking: PlacedMarking): T | undefined {
  if (!isMarkingId(marking.id) || !isIntegerGridCoord(marking) || !isValidBlockRotation(marking.rotation)) {
    return undefined;
  }
  if (!isValidMarkingSurface(marking.surface)) return undefined;
  const normalized = copyNormalizedMarking(marking);
  if (!hasMarkingSupport(city, normalized)) return undefined;
  if (city.markings?.some((existing) => sameMarking(existing, normalized))) return undefined;
  return {
    ...city,
    markings: [...(city.markings ?? []), normalized],
  };
}

export function eraseMarkingFromCity<T extends { readonly markings?: readonly PlacedMarking[] }>(
  city: T,
  target: PlacedMarking,
): T | undefined {
  const existing = city.markings;
  if (!existing || existing.length === 0) return undefined;
  const index = existing.findIndex((item) => sameMarking(item, target));
  if (index === -1) return undefined;
  const next = existing.filter((_, i) => i !== index);
  return {
    ...city,
    markings: next,
  };
}
