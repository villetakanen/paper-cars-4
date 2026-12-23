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
  surfaces: Record<Exclude<Surface, 'rock'>, SurfaceTuning>;
}

export function surfaceTuning(tuning: RaceTuning, surface: Surface): SurfaceTuning {
  return tuning.surfaces[surface === 'rock' ? 'pavement' : surface];
}

export interface GroundDrivetrain {
  /** Fraction of drive torque sent to the rear axle. The front gets the balance. */
  readonly rearBias: number;
  readonly staticRearLoad: number;
  readonly loadTransfer: number;
  readonly powerOversteer: number;
  /** Peak rear-drive yaw rate (rad/s) while balancing an established slide. */
  readonly powerslideYaw?: number;
  /** Multiplier on the filtered rolling resistance from the surface. */
  readonly rollingResistance: number;
  /** Reference upshift points, expressed as fractions of the asphalt speed cap. */
  readonly shiftPoints: readonly [number, number, number, number, number];
}

export const GROUND_DRIVETRAINS: Partial<Record<CarId, GroundDrivetrain>> = {
  sports: { rearBias: 1, staticRearLoad: 0.48, loadTransfer: 0.16, powerOversteer: 0.22, rollingResistance: 1,
    shiftPoints: [0.26, 0.43, 0.60, 0.76, 0.90] },
  truck: { rearBias: 0.65, staticRearLoad: 0.52, loadTransfer: 0.11, powerOversteer: 0.07, powerslideYaw: 2.85, rollingResistance: 0.60,
    shiftPoints: [0.23, 0.39, 0.56, 0.73, 0.88] },
};

export const DEFAULT_TUNING: RaceTuning = {
  cars: {
    sports: { coast: 1.65, braking: 7.6, liftRotation: 0.34, slideOnset: 0.12, recovery: 0.2 },
    truck: { coast: 1.35, braking: 8.6, liftRotation: 0.27, slideOnset: 0.16, recovery: 0.095 },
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
