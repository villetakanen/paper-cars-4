import { CAR_ARCHETYPES, type CarId } from '../mode2/cars.js';
import { GROUND_DRIVETRAINS } from '../mode2/handling.js';
import type { RaceCar } from '../mode2/race.js';

export interface EngineTone {
  /** Engine speed from idle (ENGINE_IDLE) to the limiter (1). */
  readonly rpm: number;
  /** How hard the engine is working, from 0 (closed throttle) to 1. */
  readonly load: number;
}

export const ENGINE_IDLE = 0.12;
/** Cars without a modelled gearbox still sound as if they shift. */
const GENERIC_SHIFT_POINTS = [0.30, 0.52, 0.74] as const;

export type EngineCar = Pick<RaceCar, 'speed' | 'grounded' | 'gear' | 'archetype'>;

/**
 * What the engine should sound like for one car this frame.
 * `staged` covers the countdown, when the car is held but the driver may rev.
 */
export function engineTone(car: EngineCar, throttle: boolean, staged = false): EngineTone {
  if (staged) return throttle ? { rpm: 0.7, load: 0.6 } : { rpm: ENGINE_IDLE, load: 0 };
  const points: readonly number[] = GROUND_DRIVETRAINS[car.archetype]?.shiftPoints ?? GENERIC_SHIFT_POINTS;
  const ratio = Math.min(1.1, Math.abs(car.speed) / CAR_ARCHETYPES[car.archetype].topSpeed);
  const gear = car.speed < 0 ? 0
    : car.gear !== undefined ? car.gear - 1
      : points.filter((point) => ratio >= point).length;
  // Engine speed follows road speed within a gear, so each upshift drops the note.
  const gearTop = points[gear] ?? 1;
  const rpm = ENGINE_IDLE + (1 - ENGINE_IDLE) * Math.min(1, ratio / gearTop);
  if (!throttle) return { rpm, load: 0 };
  // Unloaded driven wheels let the engine flare while the car is in the air.
  return car.grounded ? { rpm, load: 1 } : { rpm: Math.min(1, rpm + 0.18), load: 0.5 };
}

export interface EngineVoice {
  /** Fundamental at idle and at the limiter, in hertz. */
  readonly idleHz: number;
  readonly redlineHz: number;
  /** Scales the filter opening: above 1 is raspier, below 1 is more muffled. */
  readonly brightness: number;
  /** Level of the octave-down rumble. */
  readonly sub: number;
  /** Detune between the two main oscillators, in cents. */
  readonly spread: number;
}

export const ENGINE_VOICES: Readonly<Record<CarId, EngineVoice>> = {
  sports: { idleHz: 62, redlineHz: 300, brightness: 1.2, sub: 0.2, spread: 12 },
  truck: { idleHz: 34, redlineHz: 140, brightness: 0.8, sub: 0.6, spread: 9 },
  rally: { idleHz: 55, redlineHz: 270, brightness: 1.4, sub: 0.25, spread: 26 },
  family: { idleHz: 50, redlineHz: 210, brightness: 0.7, sub: 0.3, spread: 7 },
  jeep: { idleHz: 42, redlineHz: 175, brightness: 0.9, sub: 0.5, spread: 14 },
};
