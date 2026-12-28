import { HEIGHT_STEP } from '../city/profile.js';
import * as THREE from 'three';
import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { CityDefinition } from '../city/index.js';
import { generateScenery } from '../city/scenery.js';
import { woodlandAsset } from '../city/woodland.js';
import { clearAutumnFoliageBinaryCache } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createCarContactShadow, createGraphicStyle } from '../render/graphicStyle.js';
import { NATURE_KIT_CATALOG } from '../stage/kenneyKits.js';
import { createFollowCameraState, getRaceCameraPose, stepFollowCamera } from './camera.js';
import { createCarGrounding } from './carGrounding.js';
import { createCarModel } from './carModel.js';
import { getCarRig } from './carRig.js';
import { CAR_ARCHETYPES } from './cars.js';
import { mountMode2 } from './mountMode2.js';
import { createRaceState, prepareRaceCourse } from './race.js';
import { drawWithRaceBuildingCutaways, loadRaceBlocks, populateRaceScenery } from './scene.js';

const straight = (uphill: boolean): CityDefinition => ({
  id: 'tyre-contact', name: 'Tyre contact', cellSize: 1,
  blocks: Array.from({ length: 10 }, (_, i) => {
    const z = i - 8;
    return { x: 0, z, pieceId: 'road-straight', rotation: 90,
      elevation: uphill && z < 0 ? 4 : 0,
      ...(uphill && z === 0 ? { slope: { highElevation: 4, uphill: 'north' } } : {}) };
  }),
  markers: { startFinish: { x: 0, z: 0 }, routeCheckpoints: [{ x: 0, z: -7 }], repairSlots: [{ x: 0, z: 1 }] },
});

test.each(['time-trial', 'split-screen'] as const)('renders painted scenery in %s', { tags: ['design-scenery'], timeout: 20_000 }, async (mode) => {
  const city: CityDefinition = {
    ...straight(false),
    scenerySeed: 11,
    scenery: [{ x: -1, z: -2, use: 'woodland' }, { x: 1, z: -2, use: 'industrial' }],
  };
  const expected = generateScenery(city).map(({ kind, x, y, z, yaw }) => ({
    name: `painted-${kind}`, position: [x, y, z], yaw,
  }));
  expect(expected.map(({ name }) => name)).toEqual(expect.arrayContaining(['painted-tree', 'painted-workshop']));
  const root = document.createElement('div');
  document.body.append(root);
  const race = mountMode2(root, city, { mode, onLeave: () => {} });
  const views = new Set<THREE.Camera>();
  const errors = vi.spyOn(console, 'error');
  let paintedGroup: THREE.Object3D | undefined;
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene, camera) => {
    if (!renderer.domElement.matches('.mode2__canvas')) return;
    paintedGroup = scene.getObjectByName('painted-scenery');
    if (paintedGroup) views.add(camera);
  });
  try {
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await race.ready).toBe(true);
    await expect.poll(() => views.size).toBe(mode === 'split-screen' ? 2 : 1);
    expect(paintedGroup?.children.map(({ name, position, rotation }) => ({
      name, position: position.toArray(), yaw: rotation.y,
    }))).toEqual(expected);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    draw.mockRestore();
    errors.mockRestore();
    race.dispose();
    root.remove();
  }
});

test.each(['tree', 'rock'] as const)('reports a missing solid painted %s model during race setup', { tags: ['gameplay-circuit'], timeout: 20_000 }, async (kind) => {
  const city: CityDefinition = {
    ...straight(false),
    scenerySeed: 12,
    scenery: Array.from({ length: 64 }, (_, i) =>
      ({ x: 2 + i % 8, z: Math.floor(i / 8), use: 'woodland' })),
  };
  const object = generateScenery(city).find(item => item.kind === kind && item.solid);
  expect(object).toBeDefined();
  const missing = woodlandAsset(kind, object!.variant);
  const { modelUrl } = NATURE_KIT_CATALOG[missing];
  clearAutumnFoliageBinaryCache();
  const fetchAsset = globalThis.fetch.bind(globalThis);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith(modelUrl)) {
      return Promise.resolve(new Response('Missing model', { status: 404 }));
    }
    return fetchAsset(input, init);
  });
  const root = document.createElement('div');
  document.body.append(root);
  const race = mountMode2(root, city, { mode: 'time-trial', onLeave: () => {} });
  try {
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await race.ready).toBe(false);
    await expect.element(page.getByRole('alert')).toHaveTextContent(`Could not load painted woodland model ${missing}.`);
  } finally {
    race.dispose();
    root.remove();
    fetchSpy.mockRestore();
    clearAutumnFoliageBinaryCache();
  }
});

// Inspect every tyre's closest vertex to the rendered asphalt plane, not its hub.
function tyreClearances(model: THREE.Group, roadY: (z: number) => number) {
  const point = new THREE.Vector3();
  return getCarRig(model)!.wheels.map(({ tire }) => {
    tire.updateWorldMatrix(true, false);
    const vertices = tire.geometry.getAttribute('position');
    let clearance = Infinity;
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(tire.matrixWorld);
      clearance = Math.min(clearance, point.y - roadY(point.z));
    }
    return clearance;
  });
}

test('stages the Sports Car and Truck with every tyre on an uphill start', { tags: ['gameplay-driving'], timeout: 20_000 }, async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const race = mountMode2(root, straight(true), { mode: 'split-screen', onLeave: () => {} });
  const samples = new Map<string, { clearances: number[]; pitch: number }>();
  const errors = vi.spyOn(console, 'error');
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene) => {
    if (!renderer.domElement.matches('.mode2__canvas') || race.getRaceState().prestartRemainingSeconds <= 0) return;
    for (const id of ['sports', 'truck']) {
      const model = scene.getObjectByName(`paper-car-${id}`) as THREE.Group | undefined;
      if (model) samples.set(id, { clearances: tyreClearances(model, z => 4 * HEIGHT_STEP * (0.5 - z)), pitch: model.rotation.x });
    }
  });
  try {
    await page.getByRole('radiogroup', { name: 'Player 2' }).getByRole('radio', { name: 'Truck', exact: true }).click();
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await race.ready).toBe(true);
    expect(race.getRaceState().cars).toMatchObject([
      { archetype: 'sports', grounded: true, speed: 0 }, { archetype: 'truck', grounded: true, speed: 0 },
    ]);
    expect(samples.size).toBe(2);
    for (const { clearances, pitch } of samples.values()) {
      expect(pitch).toBeGreaterThan(0.20);
      expect(Math.min(...clearances)).toBeGreaterThan(-0.00005);
      expect(Math.max(...clearances)).toBeLessThan(0.0008);
    }
    expect(errors).not.toHaveBeenCalled();
  } finally {
    draw.mockRestore();
    errors.mockRestore();
    race.dispose();
    root.remove();
  }
});

test('hard braking pitches the Sports Car without burying its tyres in level asphalt', { tags: ['gameplay-driving'], timeout: 20_000 }, async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const race = mountMode2(root, straight(false), { mode: 'time-trial', onLeave: () => {} });
  let worstClearance = Infinity;
  let largestGap = -Infinity;
  let brakePitch = 0;
  let braking = false;
  const errors = vi.spyOn(console, 'error');
  const draw = vi.spyOn(THREE.Scene.prototype, 'onAfterRender').mockImplementation((renderer, scene) => {
    if (!renderer.domElement.matches('.mode2__canvas') || !braking) return;
    const car = race.getRaceState().cars[0];
    const model = scene.getObjectByName('paper-car-sports') as THREE.Group | undefined;
    if (!model || !car.grounded || car.pitch > -0.10) return;
    const clearances = tyreClearances(model, () => 0);
    worstClearance = Math.min(worstClearance, ...clearances);
    largestGap = Math.max(largestGap, ...clearances);
    brakePitch = Math.min(brakePitch, model.rotation.x);
  });
  try {
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await race.ready).toBe(true);
    await userEvent.keyboard('[KeyW>]');
    await expect.poll(() => race.getRaceState().cars[0].speed, { timeout: 9_000 }).toBeGreaterThan(1.7);
    braking = true;
    await userEvent.keyboard('[/KeyW][KeyS>]');
    await expect.poll(() => brakePitch, { timeout: 4_000 }).toBeLessThan(-0.05);
    expect(worstClearance).toBeGreaterThan(-0.00005);
    expect(largestGap).toBeLessThan(0.0008);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    await userEvent.keyboard('[/KeyW][/KeyS]');
    draw.mockRestore();
    errors.mockRestore();
    race.dispose();
    root.remove();
  }
});

test('refreshes the one street shadow map with each pane’s own visible casters', { tags: ['design-lighting'] }, () => {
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

test('an airborne Truck still casts a street shadow without a contact blob', { tags: ['design-lighting'] }, () => {
  const renderer = new THREE.WebGLRenderer();
  const style = createGraphicStyle();
  const scene = new THREE.Scene();
  const model = createCarModel(0xcf4f42, 'truck');
  const contact = createCarContactShadow();
  const street = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2));
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 30);
  try {
    renderer.setSize(128, 128);
    style.configureRenderer(renderer);
    style.setupScene(scene, 4);
    scene.add(street, model, contact);
    style.style(street, 'structure');
    style.style(model, 'hero');
    style.fitStreetShadows(scene, [new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 1, 2))]);
    const ground = createCarGrounding(model, contact, () => 0);
    const flight = { archetype: 'truck' as const, x: 0, z: 0, y: 0.25, heading: 0,
      pitch: 0.14, roll: 0, compression: 0, grounded: false };
    camera.position.set(0.7, 0.6, 0.8);
    camera.lookAt(0, 0.16, 0);
    let truckShadowDraws = 0;
    model.getObjectByName('tire')!.onBeforeShadow = () => { truckShadowDraws++; };
    ground(flight);
    renderer.render(scene, camera);
    expect(contact.visible).toBe(false);
    expect(truckShadowDraws).toBeGreaterThan(0);

    ground({ ...flight, y: 0, pitch: 0, compression: 0.007, grounded: true });
    renderer.render(scene, camera);
    expect(contact.visible).toBe(true);
    expect(contact.position.y).toBeCloseTo(0.002, 8);
  } finally {
    disposeObject3DResources([scene]);
    style.dispose();
    renderer.dispose();
  }
});

test('keeps the car and route visible in both chase panes through a bridge crossing', { tags: ['design-camera'] }, async () => {
  const renderer = new THREE.WebGLRenderer();
  const style = createGraphicStyle();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 0.8, 0.1, 80);
  const city: CityDefinition = {
    id: 'bridge-camera', name: 'Bridge camera', cellSize: 1,
    blocks: [
      ...[-2, -1, 0, 1, 2].map((x) => ({ x, z: 0, pieceId: 'road-straight' as const, rotation: 180 as const, elevation: 3 })),
      ...[-1, 0, 1].map((z) => ({ x: 0, z, pieceId: 'road-straight' as const, rotation: 90 as const, elevation: 7 })),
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
    // The wide lower street occupies all four potential pillar sites.
    expect(supports).toHaveLength(0);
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

test('keeps the projected Light Jade HUD marker visible through an occluding building and on the marked deck', { tags: ['design-markers'], timeout: 20_000 }, async () => {
  const city: CityDefinition = {
    id: 'occluded-hud-marker',
    name: 'Occluded HUD Marker',
    cellSize: 1,
    blocks: [
      { x: 0, z: 1, pieceId: 'road-straight', rotation: 90 },
      { x: 0, z: 0, pieceId: 'road-straight', rotation: 90 },
      { x: 0, z: -1, pieceId: 'building-shopfront', rotation: 0 },
      { x: 0, z: -2, pieceId: 'road-straight', rotation: 90 },
      { x: 0, z: -3, pieceId: 'road-straight', rotation: 90 },
    ],
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [{ x: 0, z: -3 }],
      repairSlots: [{ x: 0, z: 1 }],
    },
  };
  const root = document.createElement('div');
  document.body.append(root);
  const race = mountMode2(root, city, { mode: 'time-trial', onLeave: () => {} });
  try {
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await race.ready).toBe(true);
    const label = root.querySelector<HTMLElement>('.mode2__marker-label')!;
    const beam = root.querySelector<HTMLElement>('.mode2__marker-beam')!;
    const number = root.querySelector<HTMLElement>('.mode2__marker-number')!;
    const distance = root.querySelector<HTMLElement>('.mode2__marker-distance')!;
    expect(label.hidden).toBe(false);
    expect(beam.hidden).toBe(false);
    expect(number.textContent).toBe('01');
    expect(distance.textContent).toBe('48 m');
    expect(getComputedStyle(beam).mixBlendMode).toBe('hard-light');
    expect(getComputedStyle(beam).backgroundColor).toBe('rgb(0, 214, 155)');
    expect(root.querySelector<HTMLElement>('.mode2__objective')?.hidden).toBe(false);
  } finally {
    race.dispose();
    root.remove();
  }
});

test('keeps the active HUD marker on the upper checkpoint when passing beneath it on the lower road', { tags: ['design-markers'], timeout: 20_000 }, async () => {
  const now = performance.now.bind(performance);
  let offset = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + offset);
  const city: CityDefinition = {
    id: 'stacked-hud-marker',
    name: 'Stacked HUD Marker',
    cellSize: 1,
    blocks: [
      ...[-3, -2, -1, 0, 1].map((z) => ({ x: 0, z, pieceId: 'road-straight' as const, rotation: 90 as const, elevation: 3 })),
      ...[-1, 0, 1].map((x) => ({ x, z: -1, pieceId: 'road-straight' as const, rotation: 0 as const, elevation: 7 })),
    ],
    terrain: [-3, -2, -1, 0, 1].flatMap((z) => [-1, 0, 1].map((x) => {
      const step = z === -1 && Math.abs(x) === 1 ? 7 : 3;
      return { x, z, corners: { northwest: step, northeast: step, southeast: step, southwest: step } };
    })),
    markers: {
      startFinish: { x: 0, z: 0, elevation: 3 },
      routeCheckpoints: [{ x: 0, z: -1, elevation: 7 }],
      repairSlots: [{ x: 0, z: 1, elevation: 3 }],
    },
  };
  const root = document.createElement('div');
  document.body.append(root);
  const race = mountMode2(root, city, { mode: 'time-trial', onLeave: () => {} });
  try {
    await page.getByRole('button', { name: 'Start Stage', exact: true }).click();
    expect(await race.ready).toBe(true);
    const label = root.querySelector<HTMLElement>('.mode2__marker-label')!;
    const beam = root.querySelector<HTMLElement>('.mode2__marker-beam')!;
    const number = root.querySelector<HTMLElement>('.mode2__marker-number')!;
    expect(label.hidden).toBe(false);
    expect(beam.hidden).toBe(false);
    expect(number.textContent).toBe('01');
    expect(label.dataset.target).toBe('checkpoint');
    await userEvent.keyboard('[KeyW>]');
    offset = 3000;
    await expect.poll(() => race.getRaceState().cars[0].z, { timeout: 5000 }).toBeLessThan(-1.1);
    expect(race.getRaceState().cars[0].checkpointsCleared).toBe(0);
    expect(root.querySelector('.mode2__count')?.textContent).toBe('0 / 1');
    expect(root.querySelector('.mode2__next')?.textContent).toBe('Next: checkpoint 1 of 1');
    expect(number.textContent).toBe('01');
    expect(root.querySelector<HTMLElement>('.mode2__objective')?.hidden).toBe(false);
    // Wait until the upper checkpoint at z = -1 is actually behind the chase camera before asserting hidden.
    await expect.poll(() => race.getCameraPoses()[0]!.position.z, { timeout: 5000 }).toBeLessThan(-1.05);
    await expect.poll(() => label.hidden && beam.hidden, { timeout: 5000 }).toBe(true);
    expect(race.getRaceState().cars[0].checkpointsCleared).toBe(0);
    expect(root.querySelector('.mode2__count')?.textContent).toBe('0 / 1');
    expect(root.querySelector('.mode2__next')?.textContent).toBe('Next: checkpoint 1 of 1');
    expect(root.querySelector<HTMLElement>('.mode2__objective')?.hidden).toBe(false);
  } finally {
    await userEvent.keyboard('[/KeyW]');
    clock.mockRestore();
    race.dispose();
    root.remove();
  }
});
