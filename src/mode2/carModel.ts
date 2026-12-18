import type { Group } from 'three';
import { CAR_ARCHETYPES, type CarId } from './cars.js';
import { createFamilyCar } from './familyCar.js';
import { createJeepCar } from './jeepCar.js';
import { createSportsCar } from './sportsCar.js';

const builders = { sports: createSportsCar, family: createFamilyCar, jeep: createJeepCar };

export function createCarModel(color: number, archetype: CarId = 'family'): Group {
  const { width, length } = CAR_ARCHETYPES[archetype];
  return builders[archetype](color, width, length);
}
