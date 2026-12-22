import { describe, expect, test } from 'vitest';
import {
  BARS_PER_SECTION, BEATS_PER_BAR, BRASS_ENTRY_BAR, INTRO_BARS, LEAD_ENTRY_BAR, composeBar, sectionAt,
  type NoteEvent, type Voice,
} from './score.js';

const SEED = 1982;
const DRUMS: readonly Voice[] = ['kick', 'snare', 'hat', 'openHat'];
const voices = (bar: number, seed = SEED) => new Set(composeBar(seed, bar).map((event) => event.voice));
const of = (voice: Voice, bar: number, seed = SEED) => composeBar(seed, bar).filter((event) => event.voice === voice);
/** The first bar of a section whose melody is played by the synth lead. */
function leadSection(seed: number): number {
  for (let bar = BARS_PER_SECTION; ; bar += BARS_PER_SECTION) {
    const section = sectionAt(seed, bar);
    if (section.lead === 'lead' && !section.tacet) return bar;
  }
}

describe('race soundtrack score', () => {
  test('the same seed and bar always produce the same notes', () => {
    for (const bar of [0, 5, 37]) expect(composeBar(SEED, bar)).toEqual(composeBar(SEED, bar));
  });

  test('different seeds produce different tunes', () => {
    const tune = (seed: number) => JSON.stringify(Array.from({ length: 16 }, (_, bar) => composeBar(seed, bar)));
    expect(tune(1)).not.toBe(tune(2));
  });

  test('every note starts inside its bar with a usable pitch and level', () => {
    const ranges: Partial<Record<Voice, readonly [number, number]>> = {
      bass: [31, 55], keys: [55, 67], guitar: [64, 76], brass: [65, 77], lead: [67, 89], bell: [67, 96],
    };
    for (let bar = 0; bar < 96; bar++) {
      for (const event of composeBar(SEED, bar)) {
        expect(event.beat).toBeGreaterThanOrEqual(0);
        expect(event.beat).toBeLessThan(BEATS_PER_BAR);
        expect(event.beats).toBeGreaterThan(0);
        expect(event.velocity).toBeGreaterThan(0);
        expect(event.velocity).toBeLessThanOrEqual(1);
        const range = ranges[event.voice];
        if (range) {
          expect(event.midi).toBeGreaterThanOrEqual(range[0]);
          expect(event.midi).toBeLessThan(range[1]);
        } else {
          expect(DRUMS).toContain(event.voice);
        }
      }
    }
  });

  test('the band enters in stages: drums and piano, then bass and guitar, then melody, then brass', () => {
    expect([...voices(0)].every((voice) => DRUMS.includes(voice) || voice === 'keys')).toBe(true);
    expect(voices(INTRO_BARS).has('bass')).toBe(true);
    expect(voices(INTRO_BARS).has('guitar')).toBe(true);
    const melody = (event: NoteEvent) => event.voice === 'lead' || event.voice === 'bell';
    expect(composeBar(SEED, LEAD_ENTRY_BAR - 1).some(melody)).toBe(false);
    expect(composeBar(SEED, LEAD_ENTRY_BAR).some(melody)).toBe(true);
    expect(Array.from({ length: BRASS_ENTRY_BAR }, (_, bar) => voices(bar).has('brass'))).not.toContain(true);
    expect(voices(BRASS_ENTRY_BAR).has('brass')).toBe(true);
  });

  test('the drums keep a backbeat and fill into each new section', () => {
    for (let bar = 0; bar < 32; bar++) {
      expect(of('kick', bar)[0]!.beat).toBe(0);
      const snares = of('snare', bar).map((event) => event.beat);
      expect(snares).toEqual(expect.arrayContaining([1, 3]));
      expect(snares.length > 2).toBe(bar % BARS_PER_SECTION === BARS_PER_SECTION - 1);
    }
  });

  test('the bass states the chord root on the downbeat and pushes into the next bar', () => {
    for (let bar = INTRO_BARS; bar < 40; bar++) {
      const bass = of('bass', bar);
      expect(bass[0]!.beat).toBe(0);
      expect(bass.at(-1)!.beat).toBe(3.5);
      expect(bass.at(-1)!.midi % 12).toBe(of('bass', bar + 1)[0]!.midi % 12);
    }
  });

  test('the melody stays in the major pentatonic of the section key', () => {
    for (let bar = LEAD_ENTRY_BAR; bar < 160; bar++) {
      const { tonic } = sectionAt(SEED, bar);
      for (const event of of('lead', bar)) {
        expect([0, 2, 4, 7, 9]).toContain(((event.midi - tonic) % 12 + 12) % 12);
      }
    }
  });

  test('a section repeats its opening phrase as a hook and ends on a held note', () => {
    const start = leadSection(SEED);
    const phrase = (bar: number) => of('lead', start + bar).map(({ beat, midi }) => `${beat}:${midi}`).join();
    expect(phrase(0)).not.toBe('');
    expect(phrase(2)).toBe(phrase(0));
    expect(phrase(6)).toBe(phrase(0));
    const ending = of('lead', start + BARS_PER_SECTION - 1);
    expect(ending).toHaveLength(1);
    expect(ending[0]!.beats).toBeGreaterThanOrEqual(2);
  });

  test('sections change key, progression, groove or melody instrument over a long race', () => {
    const sections = new Set(Array.from({ length: 24 }, (_, index) => {
      const { tonic, lead, progression, kicks } = sectionAt(SEED, index * BARS_PER_SECTION);
      return `${tonic}:${lead}:${kicks.join()}:${progression.map((chord) => chord.degree).join()}`;
    }));
    expect(sections.size).toBeGreaterThan(8);
  });
});
