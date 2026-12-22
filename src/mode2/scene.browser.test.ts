import { HEIGHT_STEP } from '../city/profile.js';
import * as THREE from 'three';
import { expect, test } from 'vitest';
import type { CityDefinition } from '../city/index.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createCarContactShadow, createGraphicStyle } from '../render/graphicStyle.js';
import { createFollowCameraState, getRaceCameraPose, stepFollowCamera } from './camera.js';
import { createCarGrounding } from './carGrounding.js';
import { createCarModel } from './carModel.js';
import { CAR_ARCHETYPES } from './cars.js';
import { createRaceState, prepareRaceCourse } from './race.js';
import { drawWithRaceBuildingCutaways, loadRaceBlocks, populateRaceScenery } from './scene.js';

test('refreshes the one street shadow map with each pane’s own visible casters', () => {
  const renderer = new THREE.WebGLRenderer();
  const style = createGraphicStyle();
  const scene = new THREE.Scene();
  const building = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.3));
  const car = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.23, 0.45));
  try {
    renderer.setSize(256, 128);
    renderer.setScissorTest(true);
    style.configureRenderer(renderer);
    style.setupScene(scene, 5);
    building.position.set(0, 0.5, 1);
    car.position.y = 0.115;
    scene.add(building, car);
    style.style(building, 'structure');
    style.style(car, 'hero');
    const bounds = new THREE.Box3().setFromObject(building);
    style.fitStreetShadows(scene, [new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 0.5, 2)), bounds]);
    const sun = scene.getObjectByName('graphic-sun') as THREE.DirectionalLight;
    const passes: string[] = [];
    car.onBeforeShadow = () => passes.push('car');
    building.onBeforeShadow = () => passes.push('building');
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 30);
    const draw = (x: number, cameraZ: number) => {
      camera.position.set(0, 0.65, cameraZ);
      camera.lookAt(car.position);
      renderer.setViewport(x, 0, 128, 128);
      renderer.setScissor(x, 0, 128, 128);
      drawWithRaceBuildingCutaways([{ root: building, bounds, surfaces: [building] }], camera, car,
        () => renderer.render(scene, camera));
      expect(building.visible).toBe(true);
      return passes.splice(0).sort();
    };
    expect(draw(0, 3)).toEqual(['car']);
    const map = sun.shadow.map;
    expect(map).not.toBeNull();
    expect(draw(128, -3)).toEqual(['building', 'car']);
    expect(draw(0, 3)).toEqual(['car']);
    expect(sun.shadow.map).toBe(map);
  } finally {
    disposeObject3DResources([scene]);
    style.dispose();
    renderer.dispose();
  }
});

test('keeps the car and route visible in both chase panes through a bridge crossing', async () => {
  const renderer = new THREE.WebGLRenderer();
  const style = createGraphicStyle();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 0.8, 0.1, 80);
  const city: CityDefinition = {
    id: 'bridge-camera', name: 'Bridge camera', cellSize: 1,
    blocks: [
      ...[-2, -1, 0, 1, 2].map((x) => ({ x, z: 0, pieceId: 'pavement-road' as const, rotation: 90 as const, elevation: 3 })),
      ...[-1, 0, 1].map((z) => ({ x: 0, z, pieceId: 'pavement-road' as const, rotation: 0 as const, elevation: 7 })),
    ],
    terrain: [-2, -1, 0, 1, 2].flatMap((z) => [-3, -2, -1, 0, 1, 2, 3].map((x) => {
      const step = x === 0 && Math.abs(z) === 1 ? 7 : 3;
      return { x, z, corners: { northwest: step, northeast: step, southeast: step, southwest: step } };
    })),
    markers: { startFinish: { x: -2, z: 0 }, routeCheckpoints: [{ x: 2, z: 0 }], repairSlots: [{ x: -1, z: 0 }] },
  };
  const course = prepareRaceCourse(city);
  const cars = [createCarModel(0xcf4f42, 'family'), createCarModel(0x456cc7, 'family')];
  const shadows = cars.map(() => createCarContactShadow());
  try {
    renderer.setSize(256, 160);
    renderer.setScissorTest(true);
    style.configureRenderer(renderer);
    style.setViewportSize(128, 160);
    populateRaceScenery(scene, course, style);
    const occluders = await loadRaceBlocks(scene, course, import.meta.env.BASE_URL, () => false, style);
    const bridge = scene.getObjectByName('bridge-structure')!;
    const supports = bridge.getObjectsByProperty('name', 'bridge-support');
    const rails = bridge.getObjectsByProperty('name', 'bridge-guardrail');
    expect(supports).toHaveLength(4);
    expect(rails).toHaveLength(2);
    expect(new Set(occluders.map(({ root }) => root))).toEqual(new Set([...supports, ...rails]));
    const grounding = cars.map((car, index) => {
      scene.add(car, shadows[index]!);
      return createCarGrounding(car, shadows[index]!, course.heightProfile.offset);
    });
    const spawn = createRaceState(course).cars;
    const raycaster = new THREE.Raycaster();
    const eye = new THREE.Vector3();
    const point = new THREE.Vector3();
    for (const direction of [-1, 1]) {
      for (const step of [-0.62, 0, 0.62]) {
        const lower = { ...spawn[0], x: step * direction, y: 3 * HEIGHT_STEP, z: 0,
          heading: Math.PI / 2 * direction, speed: 1.8, velocityX: 1.8 * direction, velocityZ: 0 };
        const upper = { ...spawn[1], x: 0, y: 7 * HEIGHT_STEP, z: step * direction,
          heading: direction < 0 ? 0 : Math.PI, speed: 1.8, velocityX: 0, velocityZ: 1.8 * direction };
        for (const [pane, car] of [lower, upper].entries()) grounding[pane]!(car);
        for (const [pane, car] of [lower, upper].entries()) {
          const state = stepFollowCamera(createFollowCameraState(car), car, 1);
          const pose = getRaceCameraPose(state, car, course.heightProfile.terrainOffset, course.heightProfile.offset);
          camera.fov = pose.fov;
          camera.updateProjectionMatrix();
          camera.position.set(pose.position.x, pose.position.y, pose.position.z);
          camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
          camera.updateMatrixWorld();
          expect(cars[pane]!.position.y).toBeCloseTo(car.y);
          const shadowPositions = shadows[pane]!.geometry.getAttribute('position');
          for (let vertex = 0; vertex < shadowPositions.count; vertex += 1) {
            expect(shadowPositions.getY(vertex)).toBeCloseTo(0);
          }
          renderer.setViewport(pane * 128, 0, 128, 160);
          renderer.setScissor(pane * 128, 0, 128, 160);
          drawWithRaceBuildingCutaways(occluders, camera, cars[pane]!, () => {
            renderer.render(scene, camera);
            for (const distance of [0, 0.7]) {
              // Check sightlines to the roof and the open lane beyond the car.
              point.set(car.x + distance * Math.sin(car.heading), car.y + (distance ? 0.025 : CAR_ARCHETYPES.family.height),
                car.z - distance * Math.cos(car.heading));
              const projected = point.clone().project(camera);
              expect(Math.max(Math.abs(projected.x), Math.abs(projected.y))).toBeLessThan(1);
              raycaster.set(camera.position, eye.copy(point).sub(camera.position).normalize());
              raycaster.far = camera.position.distanceTo(point);
              const hits = raycaster.intersectObject(bridge, true).filter(({ object }) => object.parent?.visible);
              expect(hits).toHaveLength(0);
            }
          });
          expect(occluders.every(({ root }) => root.visible)).toBe(true);
        }
      }
    }
  } finally {
    disposeObject3DResources([scene]);
    style.dispose();
    renderer.dispose();
  }
});
