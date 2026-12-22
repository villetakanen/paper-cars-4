import type { Group } from 'three';
import { CAR_ARCHETYPES, DEFAULT_CAR, type CarId } from './cars.js';
import { createFamilyCar } from './familyCar.js';
import { createJeepCar } from './jeepCar.js';
import { createRallyCar } from './rallyCar.js';
import { createTruck } from './truck.js';
import { createSportsCar } from './sportsCar.js';
import { attachCarRig } from './carRig.js';

const builders = { sports: createSportsCar, truck: createTruck, family: createFamilyCar, jeep: createJeepCar, rally: createRallyCar };

export function createCarModel(color: number, archetype: CarId = DEFAULT_CAR): Group {
  const { width, length, height } = CAR_ARCHETYPES[archetype];
  const model = builders[archetype](color, width, length, height);
  attachCarRig(model);
  return model;
}
