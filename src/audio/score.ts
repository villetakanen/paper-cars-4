/**
 * Headless composer for the race soundtrack, in the style of 1980s Japanese city pop:
 * a tight drum kit, syncopated funk bass, electric piano on major-seventh harmony,
 * clean guitar chops, brass stabs and a singing synth lead.
 * Every bar is a pure function of (seed, bar), so playback can start anywhere.
 */

export type Voice = 'kick' | 'snare' | 'hat' | 'openHat' | 'bass' | 'keys' | 'guitar' | 'brass' | 'lead' | 'bell';

export interface NoteEvent {
  readonly voice: Voice;
  /** Onset within the bar, in quarter-note beats: [0, BEATS_PER_BAR). */
  readonly beat: number;
  /** Sounding length in beats. */
  readonly beats: number;
  /** MIDI note number; drums use 0. */
  readonly midi: number;
  /** Loudness from 0 to 1. */
  readonly velocity: number;
  /** Semitones below (negative) the note where a scoop into it begins. */
  readonly bend?: number;
}

export const TEMPO_BPM = 116;
export const BEATS_PER_BAR = 4;
export const BARS_PER_SECTION = 8;
export const SECONDS_PER_BEAT = 60 / TEMPO_BPM;
/** Bars of drums and electric piano alone before the band and then the melody come in. */
export const INTRO_BARS = 2;
export const LEAD_ENTRY_BAR = 4;
/** Brass joins from the second section. */
export const BRASS_ENTRY_BAR = BARS_PER_SECTION;

type Quality = 'maj9' | 'm9' | 'm7' | 'dom9' | 'sus' | '7b9';
interface Chord {
  /** Semitones above the section's tonic. */
  readonly degree: number;
  readonly quality: Quality;
}

/** Upper-structure tones for piano, guitar and brass; the bass owns the root. */
const VOICINGS: Readonly<Record<Quality, readonly number[]>> = {
  maj9: [4, 7, 11, 14],
  m9: [3, 7, 10, 14],
  m7: [3, 7, 10],
  dom9: [4, 10, 14],
  sus: [5, 10, 14],
  '7b9': [4, 10, 13],
};

const chord = (degree: number, quality: Quality): Chord => ({ degree, quality });
/** Eight-bar major-key progressions built on the IV–V–iii–vi turn and ii–V cadences. */
const PROGRESSIONS: readonly (readonly Chord[])[] = [
  [chord(5, 'maj9'), chord(7, 'sus'), chord(4, 'm7'), chord(9, 'm9'),
    chord(2, 'm9'), chord(7, 'sus'), chord(0, 'maj9'), chord(0, 'dom9')],
  [chord(5, 'maj9'), chord(4, '7b9'), chord(9, 'm9'), chord(7, 'm9'),
    chord(5, 'maj9'), chord(4, 'm7'), chord(2, 'm9'), chord(7, 'sus')],
  [chord(0, 'maj9'), chord(9, 'm9'), chord(2, 'm9'), chord(7, 'sus'),
    chord(0, 'maj9'), chord(9, 'm9'), chord(5, 'maj9'), chord(7, 'sus')],
  [chord(2, 'm9'), chord(7, 'sus'), chord(4, 'm7'), chord(9, '7b9'),
    chord(2, 'm9'), chord(7, 'sus'), chord(0, 'maj9'), chord(0, 'maj9')],
];

/** Tonic pitch classes: D, E, F, G and A major. */
const TONICS = [2, 4, 5, 7, 9] as const;
const MAJOR_PENTATONIC = [0, 2, 4, 7, 9] as const;
/** Melody rhythms with the off-beat pushes of the style. */
const LEAD_RHYTHMS: readonly (readonly number[])[] = [
  [0, 0.75, 1.5, 2.5, 3.5], [0.5, 1, 1.75, 3], [0, 1.5, 2, 2.75, 3.5], [0, 2.5], [1, 1.5, 2.25, 3], [0, 1, 1.75, 2.5],
];
const KICKS: readonly (readonly number[])[] = [[0, 1.75, 2], [0, 0.75, 2, 2.5], [0, 2, 3.5], [0, 1.75, 2, 3.75]];
const CHOPS: readonly (readonly number[])[] = [[0.5, 1, 1.75, 2.5, 3, 3.75], [0.25, 0.75, 1.5, 2.25, 2.75, 3.5]];
/** Which two-bar melodic idea each bar of a section plays: A A' B A, ending on a held note. */
const MOTIFS = [0, 1, 0, 1, 2, 3, 0, -1] as const;
const LEAD_LOW = 67;
const LEAD_HIGH = 88;

function random(seed: number, a: number, b = 0): () => number {
  let state = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35) ^ Math.imul(b + 1, 0x27d4eb2f)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: readonly T[], next: () => number): T {
  return items[Math.floor(next() * items.length)]!;
}

/** The lowest note of a pitch class at or above `floor`. */
function above(pitchClass: number, floor: number): number {
  return floor + ((pitchClass - floor) % 12 + 12) % 12;
}

export interface Section {
  readonly tonic: number;
  readonly progression: readonly Chord[];
  /** The melody instrument: a synth lead or an FM bell. */
  readonly lead: 'lead' | 'bell';
  /** The melody lays out and the band carries the section alone. */
  readonly tacet: boolean;
  readonly kicks: readonly number[];
  readonly chops: readonly number[];
}

export function sectionAt(seed: number, bar: number): Section {
  const index = Math.floor(bar / BARS_PER_SECTION);
  const next = random(seed, index, 1);
  return {
    tonic: pick(TONICS, next),
    progression: pick(PROGRESSIONS, next),
    lead: next() < 0.65 ? 'lead' : 'bell',
    tacet: index > 0 && next() < 0.15,
    kicks: pick(KICKS, next),
    chops: pick(CHOPS, next),
  };
}

function chordAt(seed: number, bar: number): { chord: Chord; root: number; tones: (floor: number) => number[] } {
  const section = sectionAt(seed, bar);
  const current = section.progression[bar % BARS_PER_SECTION]!;
  const root = (section.tonic + current.degree) % 12;
  return {
    chord: current,
    root,
    tones: (floor) => VOICINGS[current.quality].map((interval) => above(root + interval, floor)).sort((a, b) => a - b),
  };
}

function leadBar(seed: number, bar: number, section: Section): NoteEvent[] {
  const notes: number[] = [];
  for (let midi = LEAD_LOW; midi <= LEAD_HIGH; midi++) {
    if ((MAJOR_PENTATONIC as readonly number[]).includes(((midi - section.tonic) % 12 + 12) % 12)) notes.push(midi);
  }
  const sectionIndex = Math.floor(bar / BARS_PER_SECTION);
  const motif = MOTIFS[bar % BARS_PER_SECTION]!;
  // Bars that share a motif share its notes, so the tune has a hook that comes back.
  const next = random(seed, sectionIndex * 8 + Math.max(0, motif), 2);
  let index = 2 + Math.floor(next() * (notes.length - 4));
  if (motif < 0) {
    return [{ voice: section.lead, beat: 0, beats: 2.5, midi: notes[index]!, velocity: 0.75, bend: -2 }];
  }
  const onsets = pick(LEAD_RHYTHMS, next);
  const events = onsets.map((beat, i): NoteEvent => {
    index = Math.max(0, Math.min(notes.length - 1, index + Math.floor(next() * 5) - 2));
    const beats = Math.min(2, ((onsets[i + 1] ?? BEATS_PER_BAR) - beat) * 0.95);
    const scoop = beats >= 1 && next() < 0.3;
    return { voice: section.lead, beat, beats, midi: notes[index]!, velocity: 0.6 + next() * 0.25,
      ...(scoop ? { bend: -2 } : {}) };
  });
  // The answering phrase (A') turns its last note somewhere new.
  if (bar % BARS_PER_SECTION === 3) {
    const last = events.at(-1)!;
    const turned = Math.max(0, Math.min(notes.length - 1, notes.indexOf(last.midi) + (random(seed, bar, 4)() < 0.5 ? -1 : 1)));
    events[events.length - 1] = { ...last, midi: notes[turned]! };
  }
  return events;
}

/** All notes that start in one bar, ordered by voice rather than time. */
export function composeBar(seed: number, bar: number): NoteEvent[] {
  const section = sectionAt(seed, bar);
  const position = bar % BARS_PER_SECTION;
  const { root, tones } = chordAt(seed, bar);
  const upcoming = chordAt(seed, bar + 1);
  const next = random(seed, bar, 3);
  const events: NoteEvent[] = [];
  const fill = position === BARS_PER_SECTION - 1;

  // Drums: sixteenth hats, backbeat snare, a syncopated kick and a fill into each new section.
  for (let step = 0; step < 16; step++) {
    if (fill && step >= 12) continue;
    events.push({ voice: 'hat', beat: step / 4, beats: 0.1, midi: 0, velocity: [0.5, 0.2, 0.4, 0.25][step % 4]! });
  }
  if (bar % 2 === 1 && !fill) events.push({ voice: 'openHat', beat: 3.5, beats: 0.4, midi: 0, velocity: 0.4 });
  for (const beat of section.kicks) events.push({ voice: 'kick', beat, beats: 0.2, midi: 0, velocity: beat % 1 ? 0.7 : 0.95 });
  for (const beat of [1, 3]) events.push({ voice: 'snare', beat, beats: 0.2, midi: 0, velocity: 0.85 });
  if (fill) {
    for (const [i, beat] of [3.25, 3.5, 3.75].entries()) {
      events.push({ voice: 'snare', beat, beats: 0.15, midi: 0, velocity: 0.5 + i * 0.12 });
    }
  }

  // Electric piano: the chord on one, a push before three, and the next chord anticipated.
  const piano = tones(55);
  for (const midi of piano) {
    events.push({ voice: 'keys', beat: 0, beats: 1.5, midi, velocity: 0.6 },
      { voice: 'keys', beat: 1.75, beats: 1.5, midi, velocity: 0.5 });
  }
  for (const midi of upcoming.tones(55)) events.push({ voice: 'keys', beat: 3.5, beats: 0.45, midi, velocity: 0.55 });
  if (bar < INTRO_BARS) return events;

  // Bass: root, octave pops and a fifth, pushing into the next bar's root.
  const low = above(root, 31);
  const fifth = low + 7;
  const octave = low + 12;
  const line: readonly (readonly [number, number, number, number])[] = bar % 2 === 0
    ? [[0, 0.6, low, 0.9], [0.75, 0.2, low, 0.6], [1.5, 0.22, octave, 0.75], [2, 0.5, low, 0.85], [2.75, 0.2, fifth, 0.6]]
    : [[0, 0.9, low, 0.9], [1.5, 0.22, low, 0.65], [1.75, 0.2, octave, 0.75], [2.5, 0.4, low, 0.8], [3, 0.35, fifth, 0.7]];
  for (const [beat, beats, midi, velocity] of line) events.push({ voice: 'bass', beat, beats, midi, velocity });
  events.push({ voice: 'bass', beat: 3.5, beats: 0.4, midi: above(upcoming.root, 31), velocity: 0.75 });

  // Clean guitar: short muted chops on the top of the chord.
  const chop = tones(64).slice(-3);
  for (const beat of section.chops) {
    const velocity = 0.4 + next() * 0.25;
    for (const midi of chop) events.push({ voice: 'guitar', beat, beats: 0.14, midi, velocity });
  }

  if (bar >= BRASS_ENTRY_BAR) {
    const stab = (beat: number, beats: number, notes: readonly number[], velocity: number) => {
      for (const midi of notes.slice(-3)) events.push({ voice: 'brass', beat, beats, midi, velocity });
    };
    if (position === 0) {
      stab(0, 0.3, tones(65), 0.8);
      stab(0.75, 0.2, tones(65), 0.65);
    }
    if (position % 4 === 3) stab(3.5, 0.45, upcoming.tones(65), 0.8);
  }

  if (fill) {
    // A bell run up the chord through the turnaround.
    const run = [...tones(72), ...tones(84)];
    run.slice(0, 6).forEach((midi, i) => {
      events.push({ voice: 'bell', beat: 2 + i * 0.25, beats: 0.5, midi, velocity: 0.35 + i * 0.04 });
    });
  }
  if (bar >= LEAD_ENTRY_BAR && !section.tacet) events.push(...leadBar(seed, bar, section));
  return events;
}
