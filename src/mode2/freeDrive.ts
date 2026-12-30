import { cloneCityDefinition, validateCityMarkerPrerequisites, type CityDefinition } from '../city/index.js';
import { supportsEveryStart } from './courseGeometry.js';
import { mountDrivingSession, type Mode2Options } from './mountMode2.js';
import { prepareDrivingCourse, spawnCar, type RaceState } from './race.js';

export function createFreeDrive(source: CityDefinition) {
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
  const poses = supportsEveryStart(resolveStart) ? resolveStart(['rally']) : undefined;
  const pose = poses?.[0];
  if (!pose) {
    throw new Error(`Start / Finish at (${start.x}, ${start.z}) requires safe starting poses for every car choice.`);
  }
  const car = spawnCar(course, pose);
  const initial: RaceState = {
    cars: [car], winner: null, prestartRemainingSeconds: 0,
    elapsedSeconds: 0, finishSeconds: null, stepRemainderSeconds: 0,
  };
  return { course, initial };
}

export function mountFreeDrive(
  root: HTMLElement,
  city: CityDefinition,
  options: Pick<Mode2Options, 'onLeave' | 'assetBaseUrl' | 'storage'>,
) {
  const drive = createFreeDrive(city);
  return mountDrivingSession(root, { ...options, skipGarage: true }, drive);
}
