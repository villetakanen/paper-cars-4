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

    const expectedBandColors = [0xeff2f1, 0x00d69b, 0xeff2f1, 0x00d69b, 0xeff2f1, 0x00d69b, 0xeff2f1];
    const builderArch = builderScene!.getObjectByName('start-finish-gantry')!;
    const raceArch = scenery.startFinish!.object.getObjectByName('start-finish-gantry')!;
    builderArch.updateWorldMatrix(true, true);
    raceArch.updateWorldMatrix(true, true);
    expect(raceArch.getWorldPosition(new THREE.Vector3()).toArray())
      .toEqual(builderArch.getWorldPosition(new THREE.Vector3()).toArray());
    expect(Math.abs(raceArch.getWorldQuaternion(new THREE.Quaternion()).dot(builderArch.getWorldQuaternion(new THREE.Quaternion()))))
      .toBeGreaterThan(0.999999);
    const builderLine = builderScene!.getObjectByName('start-finish-line')!;
    const raceLine = scenery.startFinish!.object.getObjectByName('start-finish-line')!;
    expect(raceLine.getWorldPosition(new THREE.Vector3()).toArray())
      .toEqual(builderLine.getWorldPosition(new THREE.Vector3()).toArray());
    const archBands = [];
    for (const arch of [builderArch, raceArch]) {
      expect(arch.getObjectByName('header-face')).toBeUndefined();
      expect(arch.getObjectByName('header-top')).toBeUndefined();
      const archSize = new THREE.Box3().setFromObject(arch, true).getSize(new THREE.Vector3());
      expect(Math.min(archSize.x, archSize.z)).toBeGreaterThan(0.1);
      const bands = arch.children.filter((child): child is THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> =>
        child.name.startsWith('arch-band-') && child instanceof THREE.Mesh);
      expect(bands).toHaveLength(7);
      expect(bands.map((band) => band.name)).toEqual(expectedBandColors.map((_, i) => `arch-band-${i}`));
      expect(bands.map((band) => band.material.color.getHex())).toEqual(expectedBandColors);
      for (const band of bands) {
        expect(band.material.emissive.getHex(), `${band.name} emissive colour`).toBe(band.material.color.getHex());
        expect(band.material.emissiveIntensity, `${band.name} emissive floor`).toBeGreaterThanOrEqual(0.5);
        expect(band.material.emissiveIntensity, `${band.name} emissive cap`).toBeLessThanOrEqual(0.75);
        expect(band.material.side, `${band.name} front-face side`).toBe(THREE.FrontSide);
        expect(band.children.some((child) => child instanceof THREE.LineSegments), `${band.name} outline`).toBe(true);
        const pos = band.geometry.getAttribute('position');
        const norm = band.geometry.getAttribute('normal');
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(band.matrixWorld);
        for (const side of [1, -1] as const) {
          const centroid = new THREE.Vector3();
          let count = 0;
          for (let i = 0; i < pos.count; i++) {
            if (norm.getZ(i) * side > 0.9) {
              centroid.x += pos.getX(i);
              centroid.y += pos.getY(i);
              centroid.z += pos.getZ(i);
              count++;
            }
          }
          expect(count).toBeGreaterThan(0);
          centroid.divideScalar(count);
          expect(centroid.z * side, `${band.name} side ${side} outer face`).toBeGreaterThan(0);
          const target = centroid.clone().applyMatrix4(band.matrixWorld);
          const dir = new THREE.Vector3(0, 0, -side).transformDirection(arch.matrixWorld).normalize();
          const origin = target.clone().addScaledVector(dir, -0.5);
          const hit = new THREE.Raycaster(origin, dir).intersectObject(band, false)[0];
          expect(hit?.face?.normal).toBeDefined();
          expect(hit!.distance, `${band.name} side ${side} near face distance`).toBeCloseTo(0.5, 3);
          const worldNormal = hit!.face!.normal.clone().applyMatrix3(normalMatrix).normalize();
          expect(worldNormal.dot(dir)).toBeLessThan(-0.9);
        }
      }
      const feet = arch.children.filter((child) => child.name === 'arch-foot');
      expect(feet).toHaveLength(2);
      for (const foot of feet) {
        const minY = new THREE.Box3().setFromObject(foot, true).min.y;
        expect(minY).toBeGreaterThanOrEqual(-0.01);
        expect(minY).toBeLessThanOrEqual(0.02);
      }
      archBands.push(bands);
    }
    const [builderBands, raceBands] = archBands;
    for (let i = 0; i < 7; i++) {
      expect(raceBands![i]!.material.color.getHex()).toBe(builderBands![i]!.material.color.getHex());
      expect(raceBands![i]!.material.emissive.getHex()).toBe(builderBands![i]!.material.emissive.getHex());
      expect(raceBands![i]!.material.emissiveIntensity).toBeCloseTo(builderBands![i]!.material.emissiveIntensity, 5);
    }
  } finally {
    stage.dispose();
    disposeObject3DResources([raceScene]);
    draw.mockRestore();
    host.remove();
  }
});
