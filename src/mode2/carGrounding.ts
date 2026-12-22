import { MathUtils, Vector3, type Group, type Mesh } from 'three';
import { getCarRig } from './carRig.js';
import { CAR_ARCHETYPES } from './cars.js';
import type { RaceCar } from './race.js';
import type { HeightOffset } from './surfaces.js';

// Visual strut limits in world units. Bump is constrained by the model's wheel arch;
// the Truck has substantially more extension below its static ride height.
const TRAVEL = {
  sports: { bump: 0.006, droop: 0.010 },
  truck: { bump: 0.010, droop: 0.022 },
} as const;

type GroundingCar = Pick<RaceCar, 'x' | 'y' | 'z' | 'heading' | 'archetype' | 'grounded' | 'pitch' | 'roll' | 'compression'>;

export function hasSimulatedSuspension(archetype: RaceCar['archetype']): archetype is keyof typeof TRAVEL {
  return archetype === 'sports' || archetype === 'truck';
}

/** Place the visible chassis, tyres and shadow using the same profile as the simulation. */
export function createCarGrounding(model: Group, shadow: Mesh, offset: HeightOffset) {
  const wheels = (getCarRig(model)?.wheels ?? []).map(({ steering, spin, tire, radius }) => {
    const pivot = steering ?? spin;
    const bounds = tire.geometry.boundingBox!;
    return {
      pivot, steering, radius, rest: pivot.position.clone(), halfWidth: (bounds.max.x - bounds.min.x) / 2,
      normal: new Vector3(), sampleX: 0, sampleZ: 0, height: 0, contactY: 0, strokeY: 1,
    };
  });
  const meanZ = wheels.reduce((total, { rest }) => total + rest.z, 0) / wheels.length;
  const wheelbaseMoment = wheels.reduce((total, { rest }) => total + (rest.z - meanZ) ** 2, 0);
  const trackMoment = wheels.reduce((total, { rest }) => total + rest.x ** 2, 0);
  const liveAxles = model.getObjectByName('live-axles');
  const axleRestY = liveAxles?.position.y ?? 0;
  const shadowVertices = shadow.geometry.getAttribute('position');
  const rotated = new Vector3();
  const axis = new Vector3();
  const up = new Vector3();

  function placeSuspension(car: GroundingCar, sin: number, cos: number, bump: number, droop: number) {
    const { x, y, z, heading, pitch, roll, compression } = car;
    let foreSlope = 0;
    let sideSlope = 0;
    // Use the rendered footprint, not the simulation's approximate tyre probes.
    // Sampling each patch on the entered deck also gives the local surface normal.
    for (const wheel of wheels) {
      const { rest, radius, normal } = wheel;
      const sx = wheel.sampleX = x + rest.x * cos - rest.z * sin;
      const sz = wheel.sampleZ = z + rest.x * sin + rest.z * cos;
      wheel.height = offset(sx, sz, y);
      foreSlope -= (wheel.height - y) * (rest.z - meanZ);
      sideSlope += (wheel.height - y) * rest.x;
      const d = radius * 0.5;
      const dx = (offset(sx - d, sz, y) - offset(sx + d, sz, y)) / (2 * d);
      const dz = (offset(sx, sz - d, y) - offset(sx, sz + d, y)) / (2 * d);
      // A height discontinuity (e.g. at a deck edge) isn't a local slope.
      if (Math.hypot(dx, dz) <= 1) normal.set(dx, 1, dz);
      else normal.set(0, 1, 0);
    }

    let minY = -Infinity;
    let maxY = Infinity;
    function measure(testPitch: number, testRoll: number) {
      model.rotation.set(testPitch, -heading, testRoll, 'YXZ');
      up.set(0, 1, 0).applyQuaternion(model.quaternion);
      minY = -Infinity;
      maxY = Infinity;
      for (const wheel of wheels) {
        const { rest, radius, halfWidth, steering, normal } = wheel;
        rotated.copy(rest).applyQuaternion(model.quaternion);
        const steer = steering?.rotation.y ?? 0;
        axis.set(Math.cos(steer), 0, -Math.sin(steer)).applyQuaternion(model.quaternion);
        // Support of the tyre's cylindrical envelope against the local road plane.
        // This keeps the tread clear, not just the point directly below the hub.
        const axial = normal.dot(axis);
        const radial = Math.sqrt(Math.max(0, normal.lengthSq() - axial ** 2));
        wheel.contactY = wheel.height - normal.x * (x + rotated.x - wheel.sampleX)
          - normal.z * (z + rotated.z - wheel.sampleZ) - rotated.y
          + radius * radial + halfWidth * Math.abs(axial);
        wheel.strokeY = Math.max(0.25, normal.dot(up));
        minY = Math.max(minY, wheel.contactY - bump * wheel.strokeY);
        maxY = Math.min(maxY, wheel.contactY + droop * wheel.strokeY);
      }
      return minY <= maxY;
    }

    if (!measure(pitch, roll)) {
      const rise = foreSlope / wheelbaseMoment;
      const gradePitch = Math.atan(rise);
      const gradeRoll = Math.atan2(sideSlope / trackMoment, Math.hypot(1, rise));
      if (measure(gradePitch, gradeRoll)) {
        // Keep as much weight-transfer attitude as the available stroke allows.
        let fit = 0;
        let limit = 1;
        for (let i = 0; i < 8; i++) {
          const blend = (fit + limit) / 2;
          if (measure(MathUtils.lerp(gradePitch, pitch, blend), MathUtils.lerp(gradeRoll, roll, blend))) fit = blend;
          else limit = blend;
        }
        measure(MathUtils.lerp(gradePitch, pitch, fit), MathUtils.lerp(gradeRoll, roll, fit));
      }
    }
    // On a twisted footprint the intervals may not overlap even at road attitude.
    // Prioritise tread clearance on the high side, letting low wheels reach droop.
    const bodyY = MathUtils.clamp(y - MathUtils.clamp(compression, 0, bump), minY, Math.max(minY, maxY));
    model.position.set(x, bodyY, z);
  }

  function placeShadow({ x, y, z, heading }: GroundingCar, sin: number, cos: number, center: number, baseY: number) {
    shadow.position.set(x, baseY + 0.002, z);
    shadow.rotation.y = -heading;
    for (let i = 0; i < shadowVertices.count; i += 1) {
      const localX = shadowVertices.getX(i) * shadow.scale.x;
      const localZ = shadowVertices.getZ(i) * shadow.scale.z;
      shadowVertices.setY(i, offset(x + localX * cos - localZ * sin, z + localX * sin + localZ * cos, y) - center);
    }
    shadowVertices.needsUpdate = true;
  }

  return (car: GroundingCar) => {
    const { x, y, z, heading, archetype, grounded } = car;
    const travelLimits = hasSimulatedSuspension(archetype) ? TRAVEL[archetype] : undefined;
    // The model still casts a sun shadow; the separate disc is for tyre contact only.
    shadow.visible = grounded;
    if (!grounded) {
      // Flight and tumbling share the same simulated pose. Don't fit it to any deck.
      model.position.set(x, y, z);
      model.rotation.set(car.pitch, -heading, car.roll, 'YXZ');
      const droop = travelLimits?.droop ?? 0;
      for (const { pivot, rest } of wheels) pivot.position.y = rest.y - droop;
      if (liveAxles) liveAxles.position.y = axleRestY - droop;
      return;
    }

    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    if (travelLimits) {
      const { bump, droop } = travelLimits;
      if (wheels.length) placeSuspension(car, sin, cos, bump, droop);
      else {
        model.position.set(x, y - MathUtils.clamp(car.compression, 0, bump), z);
        model.rotation.set(car.pitch, -heading, car.roll, 'YXZ');
      }
      let totalTravel = 0;
      for (const { pivot, rest, contactY, strokeY } of wheels) {
        const travel = MathUtils.clamp((contactY - model.position.y) / strokeY, -droop, bump);
        pivot.position.y = rest.y + travel;
        totalTravel += travel;
      }
      if (liveAxles && wheels.length) liveAxles.position.y = axleRestY + totalTravel / wheels.length;
      const center = offset(x, z, y);
      placeShadow(car, sin, cos, center, center);
      return;
    }

    if (liveAxles) liveAxles.position.y = axleRestY;

    // Preserve the terrain-derived pose for grounded cars without simulated suspension.
    const { length, width } = CAR_ARCHETYPES[archetype];
    const fore = length * 0.32;
    const side = width * 0.38;
    const atDeck = (sampleX: number, sampleZ: number) => offset(sampleX, sampleZ, y);
    const center = atDeck(x, z);
    const front = atDeck(x + fore * sin, z - fore * cos);
    const rear = atDeck(x - fore * sin, z + fore * cos);
    const right = atDeck(x + side * cos, z + side * sin);
    const left = atDeck(x - side * cos, z - side * sin);
    const pitch = Math.atan2(front - rear, 2 * fore);
    const roll = Math.atan2(right - left, 2 * side);
    const support = (front + rear + right + left) * 0.25;
    model.position.set(x, y + (support - center), z);
    model.rotation.set(pitch, -heading, roll, 'YXZ');
    const upY = Math.cos(pitch) * Math.cos(roll);
    for (const { pivot, rest } of wheels) {
      rotated.copy(rest).applyQuaternion(model.quaternion);
      const height = atDeck(x + rotated.x, z + rotated.z);
      pivot.position.y = rest.y + ((height - support) + (rest.y - rotated.y)) / upY;
    }

    placeShadow(car, sin, cos, center, y);
  };
}
