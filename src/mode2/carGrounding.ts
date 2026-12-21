import { Vector3, type Group, type Mesh } from 'three';
import { getCarRig } from './carRig.js';
import { CAR_ARCHETYPES } from './cars.js';
import type { RaceCar } from './race.js';
import type { HeightOffset } from './surfaces.js';

/** Place the visible chassis, tyres and shadow using the same profile as the simulation. */
export function createCarGrounding(model: Group, shadow: Mesh, offset: HeightOffset) {
  const wheels = (getCarRig(model)?.wheels ?? []).map(({ steering, spin }) => {
    const pivot = steering ?? spin;
    return { pivot, rest: pivot.position.clone() };
  });
  const shadowVertices = shadow.geometry.getAttribute('position');
  const rotated = new Vector3();

  return ({ x, y, z, heading, archetype }: RaceCar) => {
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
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

    shadow.position.set(x, y + 0.002, z);
    shadow.rotation.y = -heading;
    for (let i = 0; i < shadowVertices.count; i += 1) {
      const localX = shadowVertices.getX(i) * shadow.scale.x;
      const localZ = shadowVertices.getZ(i) * shadow.scale.z;
      shadowVertices.setY(i, atDeck(x + localX * cos - localZ * sin, z + localX * sin + localZ * cos) - center);
    }
    shadowVertices.needsUpdate = true;
  };
}
