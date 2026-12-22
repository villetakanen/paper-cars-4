import * as THREE from 'three';
import { furnitureAssets, valleyRail } from '../render/roadFurniture.js';
export { furnitureAssets, passSigns } from '../render/roadFurniture.js';

export function passFurniture(kit: Record<keyof typeof furnitureAssets, THREE.Object3D>) {
  const fixtures = new THREE.Group();
  function place(piece: THREE.Object3D, x: number, y: number, z: number, yaw = 0) {
    piece.position.set(x, y, z);
    piece.rotation.y = yaw;
    fixtures.add(piece);
    return piece;
  }

  place(valleyRail(kit.arc, 'arc'), 0, 0.5, 0);
  place(valleyRail(kit.rail, 'west'), -3, 0, -0.5).scale.x = 2;
  place(valleyRail(kit.rail, 'south'), 0.5, 0, 3, Math.PI / 2).scale.x = 2;
  place(valleyRail(kit.end, 'west'), -5.5, 0, -0.5);
  place(valleyRail(kit.end, 'south'), 0.5, 0, 5.5, Math.PI / 2);

  const rails = [...fixtures.children];
  // The arm points down local -Z. Keep the posts vertical even on the grade.
  for (const [distance, height] of [[1, 0.52], [3, 0.28], [5, 0.02]] as const) {
    place(kit.lamp.clone(true), -distance, height - 0.004, -0.95, Math.PI).scale.setScalar(0.82);
    place(kit.lamp.clone(true), 0.95, height - 0.004, distance, Math.PI / 2).scale.setScalar(0.82);
  }
  return { fixtures, rails };
}
