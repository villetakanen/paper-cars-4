import { describe, expect, it } from 'vitest';
import { defaults, fixtures, readState, stateUrl } from '../../apps/studio/industrial/state.js';

const exampleUrl = 'https://example.test/studio/world/industrial/district/';

describe('industrial district URL state', () => {
  it('uses defaults for absent or invalid controls', () => {
    expect(readState(new URL(exampleUrl))).toEqual(defaults);
    expect(readState(new URL(`${exampleUrl}?fixture=unknown&seed=&view=ground&footprint=true`))).toEqual(defaults);
  });

  it.each(['1.5', 'Infinity', '0x10', '9007199254740992'])('uses the default seed for %s', seed => {
    expect(readState(new URL(`${exampleUrl}?seed=${seed}`)).seed).toBe(defaults.seed);
  });

  it.each(fixtures)('round-trips $label without mutating the source URL', ({ id }) => {
    const source = new URL(`${exampleUrl}?keep=1#district`);
    const state = { fixture: id, seed: -141, view: 'chase', footprint: true } as const;
    const encoded = stateUrl(source, state);

    expect(readState(encoded)).toEqual(state);
    expect(encoded.href).toBe(`${exampleUrl}?keep=1&fixture=${id}&seed=-141&view=chase&footprint=1#district`);
    expect(source.href).toBe(`${exampleUrl}?keep=1#district`);
  });

  it('clears the footprint flag and preserves a zero seed', () => {
    const source = new URL(`${exampleUrl}?footprint=1`);
    const state = { ...defaults, seed: 0 };
    const encoded = stateUrl(source, state);

    expect(encoded.searchParams.has('footprint')).toBe(false);
    expect(readState(encoded)).toEqual(state);
  });
});
