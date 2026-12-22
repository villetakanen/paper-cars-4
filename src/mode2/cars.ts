import { worldUnits } from '../city/scale.js';

export const CAR_IDS = ['sports', 'truck', 'family', 'jeep', 'rally'] as const;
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
  readonly steering: number;
  readonly grip: number;
  /** Lateral damping at sustained full cornering load, without the handbrake. */
  readonly corneringGrip: number;
  readonly driftGrip: number;
  readonly mass: number;
}

const sportsHandling = {
  topSpeed: 2.85, acceleration: 3.25, steering: 2.65,
  grip: 7, corneringGrip: 4.7, driftGrip: 1.6, mass: 0.8,
};

export const CAR_ARCHETYPES: Readonly<Record<CarId, CarArchetype>> = {
  sports: {
    name: 'Sports Car', description: 'Fast and agile, with loose drifts.',
    width: worldUnits(1.625), length: worldUnits(4.20), height: worldUnits(1.335),
    ...sportsHandling,
  },
  truck: {
    name: 'Truck', description: 'Off-road pickup with Sports Car handling.',
    width: worldUnits(2.19), length: worldUnits(5.59), height: worldUnits(2.32),
    ...sportsHandling,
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
