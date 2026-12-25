import type { CityDefinition } from '../../city/index.js';
import type { SceneryObject } from '../../city/scenery.js';

export const industrialWorkshopCity: CityDefinition = {
  id: 'industrial-layout', name: 'Industrial layout', cellSize: 1, blocks: [],
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
};

const frontage: SceneryObject = {
  kind: 'workshop', buildingStyle: 'building-workshop',
  x: 2, y: .04, z: 7, width: 1.8, depth: .54, height: .42, yaw: 0, solid: true, variant: 42,
};

/** Production scenery renderer inputs for the paired south- and east-facing workshop. */
export function industrialWorkshop(variant = frontage.variant, faceEast = false): SceneryObject {
  return faceEast
    ? { ...frontage, variant, width: frontage.depth, depth: frontage.width, yaw: Math.PI / 2 }
    : { ...frontage, variant };
}
