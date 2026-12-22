import type { CarId } from './cars.js';
import type { Surface } from './surfaces.js';

interface CarTuning {
  /** Forward coast drag, in inverse seconds. */
  coast: number;
  /** Deceleration under the opposite pedal, in world units per second squared. */
  braking: number;
  /** Extra steering response as a fraction of the normal response at high speed. */
  liftRotation: number;
  /** Cornering load time constants in seconds. */
  slideOnset: number;
  recovery: number;
}

interface SurfaceTuning {
  /** Multiplier on lateral damping. */
  grip: number;
  /** Additional longitudinal drag, in inverse seconds. */
  drag: number;
}

export interface RaceTuning {
  cars: Record<CarId, CarTuning>;
  surfaces: Record<Surface, SurfaceTuning>;
}

const sportsTuning = { coast: 1.65, braking: 7.6, liftRotation: 0.34, slideOnset: 0.12, recovery: 0.2 };

export const DEFAULT_TUNING: RaceTuning = {
  cars: {
    sports: { ...sportsTuning },
    truck: { ...sportsTuning },
    family: { coast: 1.8, braking: 7.0, liftRotation: 0.28, slideOnset: 0.19, recovery: 0.12 },
    jeep: { coast: 1.9, braking: 6.5, liftRotation: 0.24, slideOnset: 0.25, recovery: 0.075 },
    rally: { coast: 1.85, braking: 6.75, liftRotation: 0.26, slideOnset: 0.22, recovery: 0.095 },
  },
  surfaces: {
    road: { grip: 1, drag: 0 },
    pavement: { grip: 0.94, drag: 0.08 },
    grass: { grip: 0.68, drag: 0.92 },
    sand: { grip: 0.48, drag: 1.85 },
    dirt: { grip: 0.78, drag: 0.28 },
  },
};
