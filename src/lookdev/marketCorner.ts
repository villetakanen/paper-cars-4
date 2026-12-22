import * as THREE from 'three';
import { generateBuildingDescriptor, type BuildingDescriptor } from '../city/buildings.js';
import { STARTER_CITY_ID } from '../city/starterCity.js';
import { createProceduralBuilding } from '../render/proceduralBuilding.js';

export const marketCameras = ['Builder', 'Driver', 'Frontage', 'Side street', 'Overhead'];
const walk = 0.02;

export function marketRoads(straight: THREE.Object3D, crossroads: THREE.Object3D, crossing: THREE.Object3D) {
  const roads = new THREE.Group();
  roads.add(crossroads.clone(true));
  for (const axis of ['x', 'z'] as const) {
    for (let i = -4; i <= 4; i++) {
      if (!i) continue;
      const road = (i === -1 ? crossing : straight).clone(true);
      road.position[axis] = i;
      if (axis === 'z') road.rotation.y = Math.PI / 2;
      roads.add(road);
    }
  }
  // Extend the two raised kerbs all the way to the recessed doors.
  const plaza = new THREE.Mesh(new THREE.BoxGeometry(2.35, walk, 2.35),
    new THREE.MeshStandardMaterial({ color: 0xfcfcfd }));
  plaza.position.set(-1.675, walk / 2, -1.675);
  roads.add(plaza);
  return roads;
}

// Place the generated walls on one building line, leaving clearance for both
// eaves at each join. No per-house geometry, trim or palette adjustments.
export function marketBuildings() {
  const edge = -0.65;
  function house(style: BuildingDescriptor['style'], x: number, z: number) {
    const descriptor = generateBuildingDescriptor(STARTER_CITY_ID, { x, z }, style);
    const building = createProceduralBuilding(descriptor);
    building.rotation.y = z === -1 && x < -1 ? Math.PI : -Math.PI / 2;
    const bounds = new THREE.Box3().setFromObject(building.getObjectByName('building-walls')!);
    building.position.set(edge - bounds.max.x, walk, edge - bounds.max.z);
    return { building, bounds, overhang: descriptor.roof.overhang };
  }
  const corner = house('building-corner-house', -1, -1);
  const shop = house('building-shopfront', -2, -1);
  const row = house('building-rowhouse', -1, -2);
  const size = corner.bounds.getSize(new THREE.Vector3());
  shop.building.position.x -= size.x + corner.overhang + shop.overhang + 0.01;
  row.building.position.z -= size.z + corner.overhang + row.overhang + 0.01;
  return [corner.building, shop.building, row.building];
}
