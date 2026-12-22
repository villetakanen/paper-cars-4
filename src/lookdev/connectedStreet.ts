import * as THREE from 'three';
import { pavementApproach, roadEdgeStudies } from './roadEdges.js';

export const streetAssets = {
  tee: 'assets/kenney/city-kit-roads/road-intersection.glb',
  crossroads: 'assets/kenney/city-kit-roads/road-crossroad.glb',
  crossing: 'assets/kenney/city-kit-roads/road-crossing.glb',
} as const;

export const streetCameras = ['Overview', 'Overhead', 'Grass to pavement', 'Pedestrian crossing', 'Sweeping bend'];

/** Positions are tile centres. A two-tile arc pivots about a half-cell centre. */
export function connectedStreet(kit: Record<keyof typeof streetAssets | 'straight' | 'bend' | 'curve', THREE.Object3D>) {
  const street = new THREE.Group();
  const grass = roadEdgeStudies(kit.straight)[1]!;
  const approach = pavementApproach(kit.straight);
  function place(model: THREE.Object3D, x: number, z: number, turns = 0) {
    const piece = model.clone(true);
    piece.position.set(x, 0, z);
    piece.rotation.y = turns * Math.PI / 2;
    street.add(piece);
  }

  // The park loop has two different radii and two approaches into town.
  place(roadEdgeStudies(kit.curve, 2)[1]!, -4.5, -1.5, 1);
  place(roadEdgeStudies(kit.bend, 1)[1]!, -5, 2, 2);
  place(grass, -5, 0, 1);
  place(grass, -5, 1, 1);
  place(grass, -4, 2);
  for (const z of [-2, 2]) {
    place(grass, -3, z);
    place(approach, -2, z);
    place(kit.tee, -1, z, z < 0 ? 0 : 2);
    place(kit.straight, 0, z);
    place(kit.straight, 1, z);
    place(kit.tee, 2, z, z < 0 ? 0 : 2);
    place(kit.straight, 3, z);
  }

  // A cross street links both avenues with a zebra crossing west of the centre.
  for (const x of [-1, 2, 5]) {
    place(kit.straight, x, -1, 1);
    if (x !== 5) place(kit.straight, x, 1, 1);
  }
  place(kit.tee, -1, 0, 1);
  place(kit.straight, 0, 0);
  place(kit.crossing, 1, 0);
  place(kit.crossroads, 2, 0);
  place(kit.straight, 3, 0);
  place(kit.straight, 4, 0);
  place(kit.tee, 5, 0, -1);
  place(kit.straight, 4, -2);
  place(kit.bend, 5, -2);
  place(kit.curve, 4.5, 1.5, -1);
  return street;
}
