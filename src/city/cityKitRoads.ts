import type { BoundingBox3D, GroundPoint, GroundPolygon, RoadOpening } from './catalog.js';

export interface FlatRoadData {
  readonly label: string;
  readonly roadShape: string;
  readonly bounds: BoundingBox3D;
  readonly geometry: {
    readonly footprint?: readonly GroundPolygon[];
    readonly roadSurface: { readonly y: number; readonly polygons: readonly GroundPolygon[] };
    readonly roadOpenings: readonly RoadOpening[];
  };
  readonly modelOffsetXZ?: GroundPoint;
}

export const CITY_ROADS_URL = '/assets/kenney/city-kit-roads';
const halfWidth = 0.4;
const tile = { min: [-0.5, 0, -0.5], max: [0.5, 0.02, 0.5] } as const;
const road = { bounds: tile };
const west: RoadOpening = { direction: 'west', from: [-0.5, -halfWidth], to: [-0.5, halfWidth] };
const east: RoadOpening = { direction: 'east', from: [0.5, -halfWidth], to: [0.5, halfWidth] };
const north: RoadOpening = { direction: 'north', from: [-halfWidth, -0.5], to: [halfWidth, -0.5] };
const south: RoadOpening = { direction: 'south', from: [-halfWidth, 0.5], to: [halfWidth, 0.5] };
// road-end.glb shortens the straight to three quarters of its length from the west mouth.
const endTip = 0.25;

function deck(roadOpenings: RoadOpening[], polygons: GroundPolygon[]) {
  return { roadOpenings, roadSurface: { y: 0.01, polygons } };
}
const through = [west.from, west.to, east.to, east.from];
const southArm = [south.from, south.to, [halfWidth, halfWidth], [-halfWidth, halfWidth]] as const;
const northArm = [north.from, [-halfWidth, -halfWidth], [halfWidth, -halfWidth], north.to] as const;

// Both GLBs have twelve straight chords. Round like extractRoadSurface so
// terrain clipping, tyre contact and the visible edge share every vertex.
function bend(size: 1 | 2, width = halfWidth) {
  const end = size - 0.5;
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  function point(i: number, radius: number): GroundPoint {
    const angle = i * Math.PI / 24;
    return [round(-0.5 + radius * Math.sin(angle)), round(end - radius * Math.cos(angle))];
  }
  const inner = (i: number) => point(i, end - width);
  const outer = (i: number) => point(i, end + width);
  return deck([west, { direction: 'south', from: inner(12), to: outer(12) }],
    Array.from({ length: 12 }, (_, i) => [inner(i), inner(i + 1), outer(i + 1), outer(i)]));
}

export const CITY_ROADS = {
  'road-straight': { ...road, label: 'Wide Straight Road', roadShape: 'straight', geometry: deck([west, east], [through]) },
  'road-end': { ...road, label: 'Wide Road End', roadShape: 'end',
    bounds: { min: tile.min, max: [endTip, tile.max[1], tile.max[2]] },
    geometry: deck([west], [[west.from, west.to, [endTip, halfWidth], [endTip, -halfWidth]]]) },
  'road-crossing': { ...road, label: 'Wide Crosswalk Road', roadShape: 'pedestrian', geometry: deck([west, east], [through]) },
  'road-bend': { ...road, label: 'Wide Road Corner', roadShape: 'corner', geometry: bend(1) },
  'road-curve': {
    ...road, label: 'Wide Sweeping Corner', roadShape: 'corner-large',
    bounds: { min: [-1, 0, -1], max: [1, 0.02, 1] }, modelOffsetXZ: [0.5, 0.5],
    geometry: { ...bend(2), footprint: [[[-0.5, -0.5], [-0.5, 1.5], [1.5, 1.5], [1.5, -0.5]]] },
  },
  'road-intersection': { ...road, label: 'Wide T-Junction', roadShape: 'junction',
    geometry: deck([west, east, south], [through, southArm]) },
  'road-crossroad': { ...road, label: 'Wide 4-Way Intersection', roadShape: 'crossing',
    geometry: deck([west, east, north, south], [through, northArm, southArm]) },
} as const satisfies Record<string, FlatRoadData>;

// Local silhouettes including the 40 cm gravel shoulder. The shoulder
// belongs to the verge and never widens the driving surface.
const edge = halfWidth + 0.025;
const strip: GroundPolygon = [[-0.5, -edge], [-0.5, edge], [0.5, edge], [0.5, -edge]];
const arm: GroundPolygon = [[-edge, edge], [-edge, 0.5], [edge, 0.5], [edge, edge]];
export const GRAVEL_OUTLINES: Readonly<Record<keyof typeof CITY_ROADS, readonly GroundPolygon[]>> = {
  'road-straight': [strip],
  'road-end': [[[-0.5, -edge], [-0.5, edge], [endTip + 0.025, edge], [endTip + 0.025, -edge]]],
  'road-crossing': [strip],
  'road-bend': bend(1, edge).roadSurface.polygons,
  'road-curve': bend(2, edge).roadSurface.polygons,
  'road-intersection': [strip, arm],
  'road-crossroad': [strip, arm, arm.map(([x, z]) => [x, -z])],
};

// Fixture positions in road-curve.glb space, before the anchor offset.
export const curveLamps = [[-0.94, -0.95, Math.PI], [0.95, 0.94, Math.PI / 2]] as const;
export const curveChevrons = [2, 4, 6, 8, 10].map(chord => {
  const angle = chord * Math.PI / 24;
  // The bank meets the asphalt directly at the apex.
  const radius = chord === 6 ? 1.89 : 1.94;
  return { angle, x: -1 + radius * Math.sin(angle), z: 1 - radius * Math.cos(angle) };
});
