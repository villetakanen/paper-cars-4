import type { Group } from 'three';
import { getCarRig } from './carRig.js';
import type { RaceCar } from './race.js';

// Conservative model-specific visual locks; these do not affect handling.
const LOCK = { sports: 9, family: 20, jeep: 11 } as const;

/** Animate from accepted world movement, not requested throttle or lateral slip. */
export function updateCarMotion(model: Group, previous: RaceCar, next: RaceCar): void {
  const rig = getCarRig(model);
  if (!rig) return;
  const delta = Math.atan2(Math.sin(next.heading - previous.heading), Math.cos(next.heading - previous.heading));
  const heading = previous.heading + delta / 2;
  const distance = (next.x - previous.x) * Math.sin(heading) - (next.z - previous.z) * Math.cos(heading);
  const steering = -Math.max(-1, Math.min(1, next.steeringLevel)) * LOCK[next.archetype] * Math.PI / 180;
  for (const wheel of rig.wheels) {
    wheel.spin.rotation.x -= distance / wheel.radius;
    if (wheel.steering) wheel.steering.rotation.y = steering;
  }
}

export function resetCarMotion(model: Group): void {
  const rig = getCarRig(model);
  if (!rig) return;
  for (const wheel of rig.wheels) {
    wheel.spin.rotation.x = 0;
    if (wheel.steering) wheel.steering.rotation.y = 0;
  }
}
