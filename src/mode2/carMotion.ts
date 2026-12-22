import { MathUtils, type Group } from 'three';
import { hasSimulatedSuspension } from './carGrounding.js';
import { getCarRig } from './carRig.js';
import type { RaceCar } from './race.js';

// Conservative model-specific visual locks; these do not affect handling.
const LOCK = { sports: 9, truck: 12, family: 20, jeep: 11, rally: 11 } as const;

/** Animate from accepted motion and contact, independently of collision geometry. */
export function updateCarMotion(model: Group, previous: RaceCar, next: RaceCar, elapsedSeconds = 1 / 60): void {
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
  if (!next.grounded || hasSimulatedSuspension(next.archetype)) {
    // Never layer leftover grounded tilt onto the simulated flight or tumble pose.
    rig.pitch.rotation.x = rig.roll.rotation.z = 0;
  } else if (elapsedSeconds > 0) {
    const accelerationX = (next.velocityX - previous.velocityX) / elapsedSeconds;
    const accelerationZ = (next.velocityZ - previous.velocityZ) / elapsedSeconds;
    const longitudinalLoad = accelerationX * Math.sin(heading) - accelerationZ * Math.cos(heading);
    const lateralLoad = accelerationX * Math.cos(heading) + accelerationZ * Math.sin(heading);
    const alpha = 1 - Math.exp(-18 * elapsedSeconds);
    rig.pitch.rotation.x = MathUtils.lerp(rig.pitch.rotation.x,
      MathUtils.clamp(longitudinalLoad * 0.024, -0.10, 0.10), alpha);
    rig.roll.rotation.z = MathUtils.lerp(rig.roll.rotation.z,
      MathUtils.clamp(lateralLoad * 0.031, -0.15, 0.15), alpha);
  }
  if (elapsedSeconds <= 0) return;
  const squash = next.impact ** 2;
  rig.roll.scale.set(1 + 0.045 * squash, 1 - 0.18 * squash, 1 - 0.04 * squash);
}

export function resetCarMotion(model: Group): void {
  const rig = getCarRig(model);
  if (!rig) return;
  rig.pitch.rotation.x = 0;
  rig.roll.rotation.z = 0;
  rig.roll.scale.setScalar(1);
  for (const wheel of rig.wheels) {
    wheel.spin.rotation.x = 0;
    if (wheel.steering) wheel.steering.rotation.y = 0;
  }
}
