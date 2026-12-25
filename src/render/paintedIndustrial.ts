import * as THREE from 'three';
import { generateBuildingDescriptor } from '../city/buildings.js';
import type { SceneryObject } from '../city/scenery.js';
import { createProceduralBuilding } from './proceduralBuilding.js';

/** Reuse the catalog elevations, expanding wide production bays across the parcel. */
export function populateIndustrial(
  root: THREE.Group, object: SceneryObject, width: number, depth: number, cellSize: number,
): void {
  const style = object.buildingStyle ?? (object.kind === 'warehouse' ? 'building-works' : 'building-workshop');
  const descriptor = generateBuildingDescriptor(String(object.variant), {
    x: object.x / cellSize, z: object.z / cellSize,
  }, style);
  const { footprint: base } = descriptor;
  const nativeWidth = Math.max(base.maxX - base.minX, width / cellSize);
  const nativeDepth = Math.max(base.maxZ - base.minZ, depth / cellSize);
  const building = createProceduralBuilding({
    ...descriptor,
    footprint: { minX: -nativeWidth / 2, maxX: nativeWidth / 2, minZ: -nativeDepth / 2, maxZ: nativeDepth / 2 },
    windowBays: style === 'building-works' && nativeWidth > 1 ? 5 : descriptor.windowBays,
  });
  const bounds = new THREE.Box3();
  for (const mesh of building.children as THREE.Mesh[]) {
    // Catalog placements face local -Z. Scenery uses local +Z for street frontage.
    mesh.geometry.rotateY(Math.PI);
    mesh.geometry.computeBoundingBox();
    bounds.union(mesh.geometry.boundingBox!);
  }
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const footing = Math.min(cellSize * .020, object.height * .05);
  for (const mesh of [...building.children] as THREE.Mesh[]) {
    mesh.geometry.translate(-center.x, -bounds.min.y, -center.z)
      .scale(width / size.x, (object.height - footing) / size.y, depth / size.z)
      .translate(0, footing, 0);
    mesh.userData.graphicRole = 'structure';
    root.add(mesh);
  }

  // The concrete slab makes the full collision rectangle visible even under a
  // canopy, between tower columns or beside an otherwise recessed service bay.
  const foundation = new THREE.Mesh(
    new THREE.BoxGeometry(width, footing, depth).translate(0, footing / 2, 0),
    new THREE.MeshStandardMaterial({ color: 0x929eaa, roughness: .88 }),
  );
  foundation.name = 'industrial-foundation';
  foundation.userData.graphicRole = 'structure';
  foundation.userData.noHull = foundation.userData.noCreases = true;
  root.add(foundation);
}
