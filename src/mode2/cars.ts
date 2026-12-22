import { worldUnits } from '../city/scale.js';

export const CAR_IDS = ['sports', 'truck', 'rally', 'family', 'jeep'] as const;
export type CarId = typeof CAR_IDS[number];
export const DEFAULT_CAR = 'sports' satisfies CarId;

interface CarArchetype {
  readonly name: string;
  readonly description: string;
  /** Full body dimensions in world units, shared by collision and presentation. */
  readonly width: number;
  readonly length: number;
  readonly height: number;
  readonly topSpeed: number;
  readonly acceleration: number;
  /** Nominal yaw rate; geared profiles derive it from their lock and wheelbase. */
  readonly steering: number;
  readonly grip: number;
  /** Lateral damping at sustained full cornering load, without the handbrake. */
  readonly corneringGrip: number;
  readonly driftGrip: number;
  readonly mass: number;
  /** Physical axle spacing in world units, when modelled by the drivetrain. */
  readonly wheelbase?: number;
}

const SPORTS_WHEELBASE = worldUnits(2.40);
const TRUCK_WHEELBASE = worldUnits(3.41);

// Arcade bicycle model at the reference turn speed: yaw is proportional to tan(lock)/wheelbase.
function steeringRate(lock: number, wheelbase: number): number {
  return lock * SPORTS_WHEELBASE / wheelbase;
}

export const CAR_ARCHETYPES: Readonly<Record<CarId, CarArchetype>> = {
  sports: {
    name: 'Sports Car', description: 'Light, quick on asphalt, and prone to sliding under power. Rear-wheel drive.',
    width: worldUnits(1.625), length: worldUnits(4.20), height: worldUnits(1.335), wheelbase: SPORTS_WHEELBASE,
    topSpeed: 2.85, acceleration: 3.25, steering: steeringRate(2.65, SPORTS_WHEELBASE),
    grip: 7, corneringGrip: 4.7, driftGrip: 1.6, mass: 0.8,
  },
  truck: {
    name: 'Truck', description: 'Heavy rally-raid truck with rear-biased 4×4 traction for loose climbs and controlled slides.',
    width: worldUnits(2.19), length: worldUnits(5.59), height: worldUnits(2.32), wheelbase: TRUCK_WHEELBASE,
    topSpeed: 2.46, acceleration: 3.05, steering: steeringRate(3.05, TRUCK_WHEELBASE),
    grip: 9, corneringGrip: 5.4, driftGrip: 2.4, mass: 1.76,
  },
  family: {
    name: 'Family Car', description: 'Balanced speed and predictable grip.',
    width: worldUnits(1.70), length: worldUnits(4.40), height: worldUnits(1.43),
    topSpeed: 2.5, acceleration: 2.85, steering: 2.4,
    grip: 12, corneringGrip: 6.2, driftGrip: 3.2, mass: 1,
  },
  jeep: {
    name: 'Jeep', description: 'Sturdy and grippy through tight corners.',
    width: worldUnits(1.80), length: worldUnits(4.10), height: worldUnits(2.00),
    topSpeed: 2.25, acceleration: 2.5, steering: 2.8,
    grip: 19, corneringGrip: 8.5, driftGrip: 6, mass: 1.3,
  },
  rally: {
    name: 'Rally Car', description: 'Quick off the line with strong cornering grip.',
    width: worldUnits(1.70), length: worldUnits(3.90), height: worldUnits(1.45),
    topSpeed: 2.67, acceleration: 3.55, steering: 2.6,
    grip: 15, corneringGrip: 7.4, driftGrip: 4.7, mass: 1.1,
  },
};
