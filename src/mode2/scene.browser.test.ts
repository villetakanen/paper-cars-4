import * as THREE from 'three';
import { expect, test } from 'vitest';
import { disposeObject3DResources } from '../render/dispose.js';
import { createGraphicStyle } from '../render/graphicStyle.js';
import { drawWithRaceBuildingCutaways } from './scene.js';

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
