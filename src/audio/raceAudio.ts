import type { CarId } from '../mode2/cars.js';
import { ENGINE_VOICES, engineTone, type EngineCar, type EngineVoice } from './engineTone.js';
import { BEATS_PER_BAR, SECONDS_PER_BEAT, composeBar, type NoteEvent } from './score.js';

export type SoundStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface RaceAudio {
  /** Sound on/off toggle; the caller places it in the current screen. */
  readonly button: HTMLButtonElement;
  /** Starts one engine per car, replacing any that are running. */
  startEngines(cars: readonly CarId[]): void;
  /** Call once per frame while cars are staged or racing. */
  updateEngines(cars: readonly (EngineCar | undefined)[], throttles: readonly boolean[], staged: boolean): void;
  stopEngines(): void;
  dispose(): void;
}

const MUTED_KEY = 'paper-cars-4.sound-muted';
const MASTER_LEVEL = 0.6;
const BAR_SECONDS = BEATS_PER_BAR * SECONDS_PER_BEAT;
const SCHEDULE_AHEAD_SECONDS = 0.3;
const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

interface Engine {
  readonly voice: EngineVoice;
  readonly oscillators: readonly OscillatorNode[];
  readonly sub: OscillatorNode;
  readonly filter: BiquadFilterNode;
  readonly level: GainNode;
}

function readMuted(storage: SoundStorage | undefined): boolean {
  try {
    return (storage ?? window.localStorage).getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

/** A clean electric-guitar pluck (Karplus–Strong), rendered once per pitch. */
function pluck(context: BaseAudioContext, midi: number): AudioBuffer {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.floor(rate * 0.6), rate);
  const out = buffer.getChannelData(0);
  const period = Math.max(2, Math.round(rate / hertz(midi)));
  const line = new Float32Array(period);
  for (let i = 0; i < period; i++) line[i] = Math.random() * 2 - 1;
  for (let i = 0; i < out.length; i++) {
    const at = i % period;
    out[i] = line[at]!;
    line[at] = 0.994 * 0.5 * (line[at]! + line[(at + 1) % period]!);
  }
  return buffer;
}

export function createRaceAudio(storage?: SoundStorage): RaceAudio {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mode2__sound';
  let muted = readMuted(storage);
  const showMuted = () => {
    // Compact on screen so the Garage header keeps room for the city name.
    button.textContent = muted ? '♪ Off' : '♪ On';
    button.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    button.dataset.muted = String(muted);
  };
  showMuted();

  const Context = typeof AudioContext === 'undefined' ? undefined : AudioContext;
  let context: AudioContext | undefined;
  try {
    context = Context && new Context({ latencyHint: 'interactive' });
  } catch {
    context = undefined;
  }
  if (!context) {
    // No audio device or API: keep the race playable and hide the dead control.
    button.hidden = true;
    return { button, startEngines() {}, updateEngines() {}, stopEngines() {}, dispose() {} };
  }
  const audio = context;

  // Mix: music and engines meet at the master, behind a gentle limiter.
  const master = audio.createGain();
  master.gain.value = muted ? 0 : MASTER_LEVEL;
  const limiter = audio.createDynamicsCompressor();
  master.connect(limiter).connect(audio.destination);
  // The whole band passes a gentle cassette roll-off.
  const tape = audio.createBiquadFilter();
  tape.type = 'lowpass';
  tape.frequency.value = 9500;
  const music = audio.createGain();
  music.gain.value = 0.55;
  music.connect(tape).connect(master);
  const engineBus = audio.createGain();
  engineBus.gain.value = 0.5;
  engineBus.connect(master);
  // Dotted-eighth echo for the melody and bells.
  const echo = audio.createDelay(1);
  echo.delayTime.value = SECONDS_PER_BEAT * 0.75;
  const echoTone = audio.createBiquadFilter();
  echoTone.type = 'lowpass';
  echoTone.frequency.value = 3200;
  const echoFeedback = audio.createGain();
  echoFeedback.gain.value = 0.26;
  const echoLevel = audio.createGain();
  echoLevel.gain.value = 0.35;
  echo.connect(echoTone).connect(echoFeedback).connect(echo);
  echoTone.connect(echoLevel).connect(music);

  // Slight cassette wow: every pitched source drifts together, in cents.
  const wobble = audio.createGain();
  const drifts: OscillatorNode[] = [];
  for (const [rate, cents] of [[0.43, 2.5], [5.7, 0.6]] as const) {
    const drift = audio.createOscillator();
    drift.frequency.value = rate;
    const depth = audio.createGain();
    depth.gain.value = cents;
    drift.connect(depth).connect(wobble);
    drift.start();
    drifts.push(drift);
  }

  const noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const noiseData = noise.getChannelData(0);
  for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
  const plucks = new Map<number, AudioBuffer>();

  function tone(type: OscillatorType, frequency: number, start: number, stop: number, cents = 0): OscillatorNode {
    const oscillator = audio.createOscillator();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    oscillator.detune.value = cents;
    wobble.connect(oscillator.detune);
    oscillator.start(start);
    oscillator.stop(stop);
    return oscillator;
  }
  function filtered(type: BiquadFilterType, frequency: number, q = 0.7): BiquadFilterNode {
    const filter = audio.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    return filter;
  }
  /** A gain that rises to `peak`, holds until `start + hold`, then falls away over `release` seconds. */
  function shaped(start: number, peak: number, attack: number, hold: number, release: number): GainNode {
    const envelope = audio.createGain();
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(peak, start + attack);
    envelope.gain.setValueAtTime(peak, start + Math.max(attack, hold));
    envelope.gain.linearRampToValueAtTime(0, start + Math.max(attack, hold) + release);
    return envelope;
  }
  function burst(start: number, filter: BiquadFilterNode, envelope: GainNode, seconds: number): void {
    const source = audio.createBufferSource();
    source.buffer = noise;
    source.connect(filter).connect(envelope).connect(music);
    source.start(start, Math.random() * 0.7);
    source.stop(start + seconds);
  }
  /** Two-operator FM: electric piano at ratio 1, bell at an inharmonic ratio. */
  function fm(start: number, seconds: number, frequency: number, ratio: number, index: number, indexDecay: number): OscillatorNode {
    const stop = start + seconds;
    const carrier = tone('sine', frequency, start, stop);
    const modulator = tone('sine', frequency * ratio, start, stop);
    const depth = audio.createGain();
    depth.gain.setValueAtTime(frequency * index, start);
    depth.gain.exponentialRampToValueAtTime(frequency * index * 0.12, start + indexDecay);
    modulator.connect(depth).connect(carrier.frequency);
    return carrier;
  }

  function drum(event: NoteEvent, start: number): void {
    const level = event.velocity;
    if (event.voice === 'kick') {
      const stop = start + 0.3;
      const thump = audio.createOscillator();
      thump.frequency.setValueAtTime(150, start);
      thump.frequency.exponentialRampToValueAtTime(46, start + 0.09);
      thump.start(start);
      thump.stop(stop);
      const envelope = audio.createGain();
      envelope.gain.setValueAtTime(level * 0.9, start);
      envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.26);
      thump.connect(envelope).connect(music);
      return;
    }
    if (event.voice === 'snare') {
      // Body, then a noise tail that is held and cut short like a gated reverb.
      const body = tone('triangle', 196, start, start + 0.1);
      body.frequency.exponentialRampToValueAtTime(140, start + 0.08);
      body.connect(shaped(start, level * 0.4, 0.002, 0.02, 0.07)).connect(music);
      burst(start, filtered('bandpass', 2400, 0.6), shaped(start, level * 0.55, 0.002, 0.11, 0.05), 0.2);
      return;
    }
    const open = event.voice === 'openHat';
    burst(start, filtered('highpass', 7800), shaped(start, level * 0.16, 0.002, open ? 0.12 : 0.012, open ? 0.14 : 0.03), 0.3);
  }

  function melody(event: NoteEvent, start: number, seconds: number): void {
    const frequency = hertz(event.midi);
    if (event.voice === 'bell') {
      const envelope = audio.createGain();
      envelope.gain.setValueAtTime(event.velocity * 0.4, start);
      envelope.gain.exponentialRampToValueAtTime(0.001, start + seconds + 0.9);
      fm(start, seconds + 1, frequency, 3.5, 2.2, 0.35).connect(envelope);
      envelope.connect(music);
      envelope.connect(echo);
      return;
    }
    // Synth lead: two detuned saws and a square an octave down, with late vibrato.
    const stop = start + seconds + 0.2;
    const filter = filtered('lowpass', 1200, 2);
    filter.frequency.setValueAtTime(1200, start);
    filter.frequency.linearRampToValueAtTime(3600, start + 0.04);
    filter.frequency.setTargetAtTime(2200, start + 0.05, 0.2);
    const partials = [tone('sawtooth', frequency, start, stop, -7), tone('sawtooth', frequency, start, stop, 7),
      tone('square', frequency / 2, start, stop)];
    const vibrato = audio.createOscillator();
    vibrato.frequency.value = 5.6;
    const depth = audio.createGain();
    depth.gain.setValueAtTime(0, start + Math.min(0.25, seconds * 0.5));
    depth.gain.linearRampToValueAtTime(seconds > 0.6 ? 18 : 4, start + Math.min(0.6, seconds));
    vibrato.connect(depth);
    vibrato.start(start);
    vibrato.stop(stop);
    partials.forEach((partial, index) => {
      const level = audio.createGain();
      level.gain.value = index === 2 ? 0.12 : 0.2;
      partial.connect(level).connect(filter);
      depth.connect(partial.detune);
      if (event.bend) {
        const target = partial.frequency.value;
        partial.frequency.setValueAtTime(target * 2 ** (event.bend / 12), start);
        partial.frequency.exponentialRampToValueAtTime(target, start + Math.min(0.09, seconds * 0.4));
      }
    });
    const envelope = shaped(start, event.velocity * 0.5, 0.015, seconds, 0.09);
    filter.connect(envelope);
    envelope.connect(music);
    envelope.connect(echo);
  }

  function play(event: NoteEvent, barStart: number): void {
    const start = barStart + event.beat * SECONDS_PER_BEAT;
    const seconds = event.beats * SECONDS_PER_BEAT;
    const frequency = hertz(event.midi);
    switch (event.voice) {
      case 'kick': case 'snare': case 'hat': case 'openHat':
        return drum(event, start);
      case 'lead': case 'bell':
        return melody(event, start, seconds);
      case 'keys': {
        // FM electric piano: a bright tine at the attack that mellows as it rings.
        const envelope = audio.createGain();
        envelope.gain.setValueAtTime(0, start);
        envelope.gain.linearRampToValueAtTime(event.velocity * 0.2, start + 0.006);
        envelope.gain.setTargetAtTime(event.velocity * 0.09, start + 0.01, 0.35);
        envelope.gain.setTargetAtTime(0, start + seconds, 0.07);
        fm(start, seconds + 0.4, frequency, 1, 1.6, 0.25).connect(envelope).connect(music);
        return;
      }
      case 'guitar': {
        let buffer = plucks.get(event.midi);
        if (!buffer) plucks.set(event.midi, buffer = pluck(audio, event.midi));
        const source = audio.createBufferSource();
        source.buffer = buffer;
        // Older Safari has no detune on buffer sources; the guitar then simply stays steady.
        if (source.detune) wobble.connect(source.detune);
        const envelope = audio.createGain();
        envelope.gain.setValueAtTime(event.velocity * 0.3, start);
        envelope.gain.setTargetAtTime(0, start + seconds, 0.025);
        source.connect(filtered('highpass', 700)).connect(envelope).connect(music);
        source.start(start);
        source.stop(start + seconds + 0.2);
        return;
      }
      case 'brass': {
        const stop = start + seconds + 0.15;
        const filter = filtered('lowpass', 500, 1.5);
        filter.frequency.setValueAtTime(500, start);
        filter.frequency.linearRampToValueAtTime(3400, start + 0.05);
        filter.frequency.setTargetAtTime(1700, start + 0.06, 0.12);
        for (const cents of [-9, 9]) tone('sawtooth', frequency, start, stop, cents).connect(filter);
        filter.connect(shaped(start, event.velocity * 0.11, 0.025, seconds, 0.07)).connect(music);
        return;
      }
      case 'bass': {
        // Synth bass with a snap on the attack.
        const stop = start + seconds + 0.1;
        const filter = filtered('lowpass', 1900, 4);
        filter.frequency.setValueAtTime(1900, start);
        filter.frequency.exponentialRampToValueAtTime(320, start + 0.11);
        tone('sawtooth', frequency, start, stop).connect(filter);
        tone('square', frequency, start, stop, 5).connect(filter);
        filter.connect(shaped(start, event.velocity * 0.3, 0.004, seconds, 0.04)).connect(music);
      }
    }
  }

  // A new tune for every visit to the race.
  const seed = Math.floor(Math.random() * 2 ** 32);
  let bar = 0;
  let nextBarTime = -1;
  const scheduler = window.setInterval(() => {
    if (audio.state !== 'running') return;
    const now = audio.currentTime;
    // First bar, or the timer was starved: start cleanly instead of rushing to catch up.
    if (nextBarTime < now) nextBarTime = now + 0.08;
    while (nextBarTime < now + SCHEDULE_AHEAD_SECONDS) {
      for (const event of composeBar(seed, bar)) play(event, nextBarTime);
      bar++;
      nextBarTime += BAR_SECONDS;
    }
  }, 50);

  let engines: Engine[] = [];
  let enginesUpdatedAt = 0;
  function stopEngines(): void {
    const now = audio.currentTime;
    for (const engine of engines) {
      engine.level.gain.cancelScheduledValues(now);
      engine.level.gain.setTargetAtTime(0, now, 0.12);
      for (const oscillator of [...engine.oscillators, engine.sub]) oscillator.stop(now + 1);
    }
    engines = [];
  }
  function startEngines(cars: readonly CarId[]): void {
    stopEngines();
    engines = cars.map((id, player) => {
      const voice = ENGINE_VOICES[id];
      const filter = audio.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 2.5;
      filter.frequency.value = 300;
      const level = audio.createGain();
      level.gain.value = 0;
      const oscillators = [-voice.spread, voice.spread].map((cents) => {
        const oscillator = audio.createOscillator();
        oscillator.type = 'sawtooth';
        oscillator.frequency.value = voice.idleHz;
        oscillator.detune.value = cents;
        oscillator.connect(filter);
        oscillator.start();
        return oscillator;
      });
      const sub = audio.createOscillator();
      sub.type = 'square';
      sub.frequency.value = voice.idleHz / 2;
      const subLevel = audio.createGain();
      subLevel.gain.value = voice.sub;
      sub.connect(subLevel).connect(filter);
      sub.start();
      // Split-screen players hear their own car towards their side of the screen.
      const pan = audio.createStereoPanner();
      pan.pan.value = cars.length > 1 ? (player === 0 ? -0.4 : 0.4) : 0;
      filter.connect(level).connect(pan).connect(engineBus);
      return { voice, oscillators, sub, filter, level };
    });
  }
  function updateEngines(cars: readonly (EngineCar | undefined)[], throttles: readonly boolean[], staged: boolean): void {
    // Smooth here and set values directly: scheduling a ramp every frame would pile up automation events.
    const now = audio.currentTime;
    const elapsed = Math.min(0.1, now - enginesUpdatedAt);
    enginesUpdatedAt = now;
    if (elapsed <= 0) return;
    const pitchBlend = 1 - Math.exp(-elapsed / 0.05);
    const toneBlend = 1 - Math.exp(-elapsed / 0.08);
    engines.forEach((engine, player) => {
      const car = cars[player];
      if (!car) return;
      const { rpm, load } = engineTone(car, throttles[player] ?? false, staged);
      const target = engine.voice.idleHz + (engine.voice.redlineHz - engine.voice.idleHz) * rpm;
      const frequency = engine.sub.frequency.value * 2;
      const next = frequency + (target - frequency) * pitchBlend;
      for (const oscillator of engine.oscillators) oscillator.frequency.value = next;
      engine.sub.frequency.value = next / 2;
      const cutoff = (260 + 800 * rpm + 1500 * load) * engine.voice.brightness;
      engine.filter.frequency.value += (cutoff - engine.filter.frequency.value) * toneBlend;
      engine.level.gain.value += (0.1 + 0.12 * rpm + 0.2 * load - engine.level.gain.value) * toneBlend;
    });
  }

  function toggleMuted(): void {
    muted = !muted;
    showMuted();
    master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, audio.currentTime, 0.03);
    try {
      (storage ?? window.localStorage).setItem(MUTED_KEY, muted ? '1' : '0');
    } catch {
      // The choice still holds for this visit.
    }
  }
  // Browsers keep audio suspended until the page has seen a gesture.
  function unlock(): void {
    if (!document.hidden && audio.state === 'suspended') void audio.resume().catch(() => {});
  }
  function onKeyDown(event: KeyboardEvent): void {
    unlock();
    if (event.code !== 'KeyM' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return;
    toggleMuted();
  }
  function onVisibility(): void {
    if (document.hidden) void audio.suspend().catch(() => {});
    else unlock();
  }
  button.addEventListener('click', toggleMuted);
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('visibilitychange', onVisibility);
  unlock();

  return {
    button,
    startEngines,
    updateEngines,
    stopEngines,
    dispose() {
      window.clearInterval(scheduler);
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('visibilitychange', onVisibility);
      button.remove();
      engines = [];
      for (const drift of drifts) drift.stop();
      void audio.close().catch(() => {});
    },
  };
}
