export const CAR_IDS = ['sports', 'family', 'jeep', 'rally'] as const;
export type CarId = typeof CAR_IDS[number];

interface CarArchetype {
  readonly name: string;
  readonly description: string;
  /** Full body dimensions in world units, shared by collision and presentation. */
  readonly width: number;
  readonly length: number;
  readonly topSpeed: number;
  readonly acceleration: number;
  readonly steering: number;
  readonly grip: number;
  /** Lateral damping at sustained full cornering load, without the handbrake. */
  readonly corneringGrip: number;
  readonly driftGrip: number;
  readonly mass: number;
}

export const CAR_ARCHETYPES: Readonly<Record<CarId, CarArchetype>> = {
  sports: {
    name: 'Sports Car', description: 'Fast and agile, with loose drifts.',
    width: 0.150, length: 0.380,
    topSpeed: 2.85, acceleration: 3.25, steering: 2.65,
    grip: 7, corneringGrip: 4.7, driftGrip: 1.6, mass: 0.8,
  },
  family: {
    name: 'Family Car', description: 'Balanced speed and predictable grip.',
    width: 0.150, length: 0.375,
    topSpeed: 2.5, acceleration: 2.85, steering: 2.4,
    grip: 12, corneringGrip: 6.2, driftGrip: 3.2, mass: 1,
  },
  jeep: {
    name: 'Jeep', description: 'Sturdy and grippy through tight corners.',
    width: 0.180, length: 0.380,
    topSpeed: 2.25, acceleration: 2.5, steering: 2.8,
    grip: 19, corneringGrip: 8.5, driftGrip: 6, mass: 1.3,
  },
  rally: {
    name: 'Rally Car', description: 'Quick off the line with strong cornering grip.',
    width: 0.195, length: 0.29,
    topSpeed: 2.67, acceleration: 3.55, steering: 2.6,
    grip: 15, corneringGrip: 7.4, driftGrip: 4.7, mass: 1.1,
  },
};
