import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { CityDefinition } from '../city/index.js';
import type { SceneryObject } from '../city/scenery.js';
import { createGraphicStyle } from './graphicStyle.js';
import { createPaintedScenery, disposePaintedScenery, stylePaintedScenery } from './paintedScenery.js';

const city: CityDefinition = {
  id: 'industrial-layout', name: 'Industrial layout', cellSize: 1, blocks: [],
  markers: { startFinish: null, routeCheckpoints: [], repairSlots: [] },
};

const frontage: SceneryObject = {
  kind: 'workshop', buildingStyle: 'building-workshop',
  x: 2, y: .04, z: 7, width: 1.8, depth: .54, height: .42, yaw: 0, solid: true, variant: 42,
};

describe('painted industrial visuals', () => {
  it('fits a two-cell workshop to its solid footprint and turns its glazing towards the street', () => {
    const east = { ...frontage, width: frontage.depth, depth: frontage.width, yaw: Math.PI / 2 };
    const group = createPaintedScenery(city, [frontage, east]);
    const first = group.children[0]!;
    const turned = group.children[1]!;
    for (const [object, shape] of [[frontage, first], [east, turned]] as const) {
      const bounds = new THREE.Box3().setFromObject(shape);
      expect(bounds.min.toArray()).toEqual([
        expect.closeTo(object.x - object.width / 2), expect.closeTo(object.y),
        expect.closeTo(object.z - object.depth / 2),
      ]);
      expect(bounds.max.toArray()).toEqual([
        expect.closeTo(object.x + object.width / 2), expect.closeTo(object.y + object.height),
        expect.closeTo(object.z + object.depth / 2),
      ]);
    }
    for (const [from, direction, shape] of [
      [[2.105, .19, 8], [0, 0, -1], first],
      [[3, .19, 6.895], [-1, 0, 0], turned],
    ] as const) {
      const ray = new THREE.Raycaster(new THREE.Vector3(...from), new THREE.Vector3(...direction));
      expect(ray.intersectObject(shape, true)[0]?.object.name).toBe('building-glass');
    }
    disposePaintedScenery(group);
  });

  it('retains the procedural paint and glazing for cutaways and disposes their resources', () => {
    const terminal: SceneryObject = { ...frontage, buildingStyle: 'building-terminal' };
    const group = createPaintedScenery(city, [terminal]);
    const root = group.children[0]!;
    const walls = root.getObjectByName('building-walls') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const map = walls.material.map!;
    const disposeMap = vi.spyOn(map, 'dispose');
    const style = createGraphicStyle();
    const [building] = stylePaintedScenery(group, style);
    expect(building?.root).toBe(root);
    expect(building?.surfaces.map(({ name }) => name)).toEqual([
      'building-walls', 'building-roof', 'building-frames', 'building-glass', 'building-warm-light', 'industrial-foundation',
    ]);
    expect(walls.material.map).toBe(map);
    expect(disposeMap).not.toHaveBeenCalled();
    disposePaintedScenery(group);
    expect(disposeMap).toHaveBeenCalledOnce();
    style.dispose();
  });
});
