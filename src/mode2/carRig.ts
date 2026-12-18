import { Group, Mesh, Vector3 } from 'three';

export interface CarWheelRig {
  readonly spin: Group;
  readonly steering: Group | null;
  readonly tire: Mesh;
  readonly radius: number;
}

export interface CarRig {
  readonly pitch: Group;
  readonly roll: Group;
  readonly wheels: readonly CarWheelRig[];
}

const rigs = new WeakMap<Group, CarRig>();

/** References are per model; pivot rotations are neutral until a consumer animates them. */
export function getCarRig(model: Group): CarRig | undefined {
  return rigs.get(model);
}

export function attachCarRig(model: Group): CarRig {
  const pitch = new Group();
  pitch.name = 'sprung-pitch';
  const roll = new Group();
  roll.name = 'sprung-roll';
  pitch.add(roll);
  const wheels: CarWheelRig[] = [];

  for (const child of [...model.children]) {
    if (child.name === 'tire' && child instanceof Mesh) {
      child.geometry.computeBoundingBox();
      const bounds = child.geometry.boundingBox!;
      const center = bounds.getCenter(new Vector3());
      const radius = (bounds.max.y - bounds.min.y) / 2;
      child.updateMatrix();
      center.applyMatrix4(child.matrix);
      const spin = new Group();
      spin.name = 'wheel-spin';
      const steering = center.z < 0 ? new Group() : null;
      if (steering) {
        steering.name = 'wheel-steering';
        steering.position.copy(center);
        steering.add(spin);
        model.add(steering);
      } else {
        spin.position.copy(center);
        model.add(spin);
      }
      child.position.sub(center);
      spin.add(child);
      wheels.push({ spin, steering, tire: child, radius });
    } else if (child.name !== 'live-axles') {
      roll.add(child);
    }
  }
  model.add(pitch);
  model.updateMatrixWorld(true);
  const rig = { pitch, roll, wheels };
  rigs.set(model, rig);
  return rig;
}
