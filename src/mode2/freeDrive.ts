import { cloneCityDefinition, validateCityMarkerPrerequisites, type CityDefinition } from '../city/index.js';
import type { CarId } from './cars.js';
import { supportsEveryStart } from './courseGeometry.js';
import { mountDrivingSession, type Mode2Options } from './mountMode2.js';
import { prepareDrivingCourse, spawnCar, type RaceState } from './race.js';

function prepareFreeDrive(source: CityDefinition) {
  const snapshot = cloneCityDefinition(source);
  const start = snapshot.markers.startFinish;
  const validation = validateCityMarkerPrerequisites({
    ...snapshot,
    markers: { startFinish: start, routeCheckpoints: [], repairSlots: [] },
  });
  const error = validation.errors.find(
    ({ code }) => code !== 'missing-route-checkpoint' && code !== 'missing-repair-slot',
  );
  if (error || !start) {
    throw new Error(error?.message ?? 'City requires a Start / Finish checkpoint.');
  }
  // Race arches and checkpoint beams do not belong in the exploration view.
  const { course, startResolver } = prepareDrivingCourse({
    ...snapshot,
    markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
  });
  const resolveStart = startResolver(start);
  if (!supportsEveryStart(resolveStart)) {
    throw new Error(`Start / Finish at (${start.x}, ${start.z}) requires safe starting poses for every car choice.`);
  }
  function spawn(id: CarId): RaceState {
    // Every roster car has a valid solo pose on the prepared snapshot.
    const pose = resolveStart([id])![0];
    return {
      cars: [spawnCar(course, pose)], winner: null, prestartRemainingSeconds: 0,
      elapsedSeconds: 0, finishSeconds: null, stepRemainderSeconds: 0,
    };
  }
  return { course, spawn };
}

export function createFreeDrive(source: CityDefinition, car: CarId = 'rally') {
  const { course, spawn } = prepareFreeDrive(source);
  return { course, initial: spawn(car) };
}

export function mountFreeDrive(
  root: HTMLElement,
  city: CityDefinition,
  options: Pick<Mode2Options, 'onLeave' | 'assetBaseUrl' | 'storage'> & { readonly showGarage?: boolean },
) {
  return mountDrivingSession(root, { ...options, skipGarage: !options.showGarage }, prepareFreeDrive(city));
}
