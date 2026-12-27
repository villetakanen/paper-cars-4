// @module-tag design-markers

import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { placeRaceMarker, ROAD_SURFACE_Y, type CityDefinition, type GridCoord } from '../city/index.js';
import { prepareRaceCourse } from '../mode2/race.js';
import { loadRaceBlocks, populateRaceScenery } from '../mode2/scene.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { mountCityStage, projectWorldPointToViewport } from './index.js';

test('presents the same off-anchor checkpoint and ground-seated pit in Builder and Mode 2', async () => {
  const city: CityDefinition = {
    id: 'marker-surfaces', name: 'Marker Surfaces', cellSize: 1,
    blocks: [
      { x: 0, z: 0, pieceId: 'road-curve', rotation: 0 },
      { x: 2, z: 1, pieceId: 'road-straight', rotation: 0 },
      { x: 2, z: 0, pieceId: 'road-straight', rotation: 90 },
    ],
    markers: { startFinish: { x: 2, z: 0 }, routeCheckpoints: [], repairSlots: [{ x: 2, z: 1 }] },
  };
  const host = document.createElement('div');
  await page.viewport(1024, 600);
  host.style.cssText = 'width: 100%; height: 560px; display: flex';
  document.body.append(host);
  const target = vi.fn<(cell: GridCoord) => void>();
  const raceScene = new THREE.Scene();
  const update = THREE.Scene.prototype.updateMatrixWorld;
  let builderScene: THREE.Scene | undefined;
  const draw = vi.spyOn(THREE.Scene.prototype, 'updateMatrixWorld').mockImplementation(function (this: THREE.Scene, force) {
    if (this.getObjectByName('city-markers')) builderScene = this;
    update.call(this, force);
  });
  const stage = mountCityStage(host, city, { onTargetCell: target });
  try {
    await stage.waitForReady();
    stage.setPlacementMode('marker');
    stage.setMarkerPlacementType('route-checkpoint');
    const position = projectWorldPointToViewport(stage.getSnapshot(), { x: 0.9, y: ROAD_SURFACE_Y, z: 1 });
    await page.getByTestId('city-stage-canvas').click({ position });
    expect(target).toHaveBeenCalledExactlyOnceWith({ x: 1, z: 1 });
    const edited = placeRaceMarker(city, 'route-checkpoint', target.mock.calls[0]![0]);
    expect(edited).toBeDefined();
    await stage.updateCity(edited!);
    expect(stage.getSnapshot().markers.find(({ marker }) => marker.type === 'route-checkpoint')?.marker)
      .toEqual({ x: 1, z: 1, type: 'route-checkpoint', order: 1 });

    const course = prepareRaceCourse(edited!);
    const scenery = populateRaceScenery(raceScene, course);
    await loadRaceBlocks(raceScene, course, import.meta.env.BASE_URL, () => false);
    const builderGlyph = builderScene!.getObjectByName('checkpoint-road-glyph')!;
    const raceGlyph = scenery.checkpoints.get(1)!.object.getObjectByName('checkpoint-road-glyph')!;
    const numberMesh = raceGlyph.getObjectByName('checkpoint-number') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined;
    expect(numberMesh).toBeDefined();
    expect(numberMesh!.material.map).toBeInstanceOf(THREE.CanvasTexture);
    const glyphPosition = raceGlyph.getWorldPosition(new THREE.Vector3());
    expect(glyphPosition.toArray()).toEqual(builderGlyph.getWorldPosition(new THREE.Vector3()).toArray());
    // The marker is in the recorded cell, not at the sweeping corner's anchor.
    expect(glyphPosition.x).toBeGreaterThan(0.5);
    expect(glyphPosition.z).toBeGreaterThan(0.5);
    const groundBelow = (point: THREE.Vector3) => new THREE.Raycaster(point, new THREE.Vector3(0, -1, 0))
      .intersectObject(raceScene.getObjectByName('city-blocks')!, true)
      .find(({ object }) => object instanceof THREE.Mesh)?.point.y;
    expect(groundBelow(glyphPosition.clone())).toBeCloseTo(glyphPosition.y - 0.002, 4);
    const pit = raceScene.getObjectByName('pit-road-box')!.getWorldPosition(new THREE.Vector3());
    expect(groundBelow(pit.clone())).toBeCloseTo(pit.y - 0.002, 4);
    expect(pit.y).toBeLessThan(0.16);
    const prop = (scene: THREE.Scene) => scene.getObjectByName('pit-service-prop')!.getWorldPosition(new THREE.Vector3());
    expect(prop(raceScene).toArray()).toEqual(prop(builderScene!).toArray());
    expect(prop(raceScene).y).toBeLessThan(0.2);
  } finally {
    stage.dispose();
    disposeObject3DResources([raceScene]);
    draw.mockRestore();
    host.remove();
  }
});
