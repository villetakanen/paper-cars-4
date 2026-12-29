import type { FixtureId } from '../../../src/city/fixtures/industrial.js';

export type DistrictState = {
  fixture: FixtureId;
  seed: number;
  view: 'builder' | 'chase';
  footprint: boolean;
};

export const defaults: DistrictState = {
  fixture: 'bare',
  seed: 42,
  view: 'builder',
  footprint: false,
};

export const fixtures: readonly { id: FixtureId; label: string; observe: string }[] = [
  { id: 'bare', label: 'No road', observe: 'Look for gravel and scattered materials on the unused lot.' },
  { id: 'bridge', label: 'Bridge', observe: 'The elevated road leaves the lot undeveloped because it provides no ground-level access.' },
  { id: 'street', label: 'Street', observe: 'Look for workshops facing the street and larger warehouses deeper in the district.' },
  { id: 'corner', label: 'Cross street', observe: 'Follow the workshop entrances along the second edge of the district.' },
  { id: 'road-first', label: 'Road first', observe: 'Compare this layout with Paint first at the same seed. Both edit orders produce the same district.' },
  { id: 'paint-first', label: 'Paint first', observe: 'Compare this layout with Road first at the same seed. Both edit orders produce the same district.' },
  { id: 'flat', label: 'Level lot', observe: 'Look for a multi-cell warehouse footprint after undoing the terrain raise.' },
  { id: 'raised', label: 'Raised lot', observe: 'Compare the warehouse footprints with Level lot to see where the terrain rise limits development.' },
  { id: 'wide', label: 'Wide district', observe: 'Look for varied workshop styles, two-cell frontage and deeper warehouses along the longer street.' },
];

export function readState(url: URL): DistrictState {
  const { searchParams } = url;
  const fixture = fixtures.find(({ id }) => id === searchParams.get('fixture'));
  const seedParam = searchParams.get('seed') ?? '';
  const seed = /^-?\d+$/.test(seedParam) ? Number(seedParam) : NaN;

  return {
    fixture: fixture?.id ?? defaults.fixture,
    seed: Number.isSafeInteger(seed) ? seed : defaults.seed,
    view: searchParams.get('view') === 'chase' ? 'chase' : defaults.view,
    footprint: searchParams.get('footprint') === '1',
  };
}

export function stateUrl(url: URL, state: DistrictState): URL {
  const result = new URL(url);
  result.searchParams.set('fixture', state.fixture);
  result.searchParams.set('seed', String(state.seed));
  result.searchParams.set('view', state.view);
  if (state.footprint) {
    result.searchParams.set('footprint', '1');
  } else {
    result.searchParams.delete('footprint');
  }
  return result;
}
