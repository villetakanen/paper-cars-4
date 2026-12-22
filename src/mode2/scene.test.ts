import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateBuildingDescriptor, type CityDefinition } from '../city/index.js';
import {
  clearAutumnFoliageBinaryCache,
  clearCreaseEdgesCache,
  countKenneyCelEdges,
} from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createGraphicStyle } from '../render/graphicStyle.js';
import { createProceduralBuilding } from '../render/proceduralBuilding.js';
import { prepareRaceCourse } from './race.js';
import {
  drawWithNextCheckpointAccent,
  drawWithRaceBuildingCutaways,
  loadRaceBlocks,
  populateRaceScenery,
  type RaceBuildingOccluder,
} from './scene.js';

vi.mock('../render/proceduralBuilding.js', { spy: true });

const generatedBlock = { x: 0, z: 2, pieceId: 'building-corner-house', rotation: 90 } as const;

function trackNextProceduralBuilding(cityId: string) {
  const factory = vi.mocked(createProceduralBuilding);
  const descriptor = generateBuildingDescriptor(cityId, generatedBlock, generatedBlock.pieceId);
  const root = factory(descriptor);
  factory.mockClear().mockReturnValueOnce(root);
  const walls = root.getObjectByName('building-walls') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  expect(walls.material.map).toBeInstanceOf(THREE.DataTexture);
  const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>([walls.material.map!]);
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    resources.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) resources.add(material);
  });
  expect(resources.size).toBeGreaterThan(0);
  const disposers = [...resources].map((resource) => vi.spyOn(resource, 'dispose'));
  return {
    root,
    expectDisposed() {
      expect(factory).toHaveBeenCalledExactlyOnceWith(descriptor);
      for (const dispose of disposers) expect(dispose).toHaveBeenCalledOnce();
    },
  };
}

interface TrackedMockGltf {
  readonly gltf: GLTF;
  readonly geometryDispose: ReturnType<typeof vi.spyOn>;
  readonly materialDispose: ReturnType<typeof vi.spyOn>;
  readonly textureDispose: ReturnType<typeof vi.spyOn>;
  readonly imageClose: ReturnType<typeof vi.fn>;
}

function createTrackedMockGltf(height: number): TrackedMockGltf {
  const geometry = new THREE.BoxGeometry(1, height, 1);
  geometry.translate(0, height * 0.5, 0);

  const imageClose = vi.fn();
  const texture = new THREE.Texture({ close: imageClose } as unknown as TexImageSource);
  const material = new THREE.MeshStandardMaterial({ map: texture });
  const mesh = new THREE.Mesh(geometry, material);
  const scene = new THREE.Group();
  scene.add(mesh);

  const gltf = {
    scene,
    scenes: [scene],
    animations: [],
    cameras: [],
    asset: {},
    parser: {} as GLTF['parser'],
    userData: {},
  } as GLTF;

  return {
    gltf,
    geometryDispose: vi.spyOn(geometry, 'dispose'),
    materialDispose: vi.spyOn(material, 'dispose'),
    textureDispose: vi.spyOn(texture, 'dispose'),
    imageClose,
  };
}

const multiPieceCity: CityDefinition = {
  id: 'multi-piece-race',
  name: 'Multi Piece Race',
  cellSize: 1,
  blocks: [
    { x: -1, z: 0, pieceId: 'terrain-grass', rotation: 0 },
    { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
    { x: 0, z: -1, pieceId: 'pavement-road', rotation: 0 },
    { x: 0, z: 1, pieceId: 'pavement-road', rotation: 0 },
    { x: 1, z: 0, pieceId: 'terrain-grass-block', rotation: 0 },
  ],
  markers: {
    startFinish: { x: 0, z: 0 },
    routeCheckpoints: [{ x: 0, z: -1 }],
    repairSlots: [{ x: 0, z: 1 }],
  },
};

it('populates physical markers headlessly and exposes one accent per checkpoint in course order', () => {
  const course = prepareRaceCourse({
    ...multiPieceCity,
    blocks: [...multiPieceCity.blocks, { x: 0, z: 2, pieceId: 'tunnel-open', rotation: 90 }],
    markers: { ...multiPieceCity.markers, routeCheckpoints: [{ x: 0, z: 2 }, { x: 0, z: -1 }] },
  });
  const scene = new THREE.Scene();
  try {
    const { checkpointCues } = populateRaceScenery(scene, course);
    expect([...checkpointCues.keys()]).toEqual([1, 2]);
    expect(checkpointCues.get(1)?.paint).not.toBe(checkpointCues.get(2)?.paint);
    for (const [order, { paint, occludedAccent }] of checkpointCues) {
      const marker = scene.children.find((child) => child.userData.order === order)!;
      expect(marker.userData.z).toBe(course.checkpoints[order - 1]!.z);
      const expectedGlyphs = order === 1 ? ['checkpoint-road-glyph', 'checkpoint-roof-glyph'] : ['checkpoint-road-glyph'];
      for (const name of expectedGlyphs) {
        expect(marker.getObjectByName(name)?.children.some((child) => child instanceof THREE.Mesh && child.material === paint)).toBe(true);
      }
      expect(occludedAccent.parent?.parent?.name).toBe(expectedGlyphs.at(-1));
      expect(occludedAccent.visible).toBe(false);
      expect(occludedAccent.material).toMatchObject({ transparent: true, depthFunc: THREE.GreaterDepth, depthWrite: false });
    }
    scene.traverse((child) => expect(child).not.toBeInstanceOf(THREE.Sprite));
  } finally {
    disposeObject3DResources([scene]);
  }
});

it('tints only the next checkpoint for a draw and restores its exact ordinary color even if drawing fails', () => {
  const first = new THREE.MeshBasicMaterial({ color: 0x64bed0 });
  const second = new THREE.MeshBasicMaterial({ color: 0x52aec0 });
  const cues = [first, second].map((paint) => ({ paint, occludedAccent: new THREE.Mesh(undefined, paint) }));
  const scenery = { checkpointCues: new Map(cues.map((cue, i) => [i + 1, cue])) };
  for (const cue of cues) cue.occludedAccent.visible = false;
  const states = () => cues.map(({ paint, occludedAccent }) => [paint.color.getHex(), occludedAccent.visible]);
  const ordinary = states();
  try {
    drawWithNextCheckpointAccent(scenery, 0, () => expect(states()).toEqual([[0xd7ff44, true], ordinary[1]]));
    expect(states()).toEqual(ordinary);
    expect(() => drawWithNextCheckpointAccent(scenery, 1, () => {
      expect(states()).toEqual([ordinary[0], [0xd7ff44, true]]);
      throw new Error('draw failed');
    })).toThrow('draw failed');
    expect(states()).toEqual(ordinary);
    const returnLeg = vi.fn(() => expect(states()).toEqual(ordinary));
    drawWithNextCheckpointAccent(scenery, 2, returnLeg);
    expect(returnLeg).toHaveBeenCalledOnce();
  } finally {
    disposeObject3DResources(cues.map((cue) => cue.occludedAccent));
  }
});

function lowCamera(x = 0): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 80);
  camera.position.set(x, 0.65, 3);
  camera.lookAt(x, 0.2, 0);
  return camera;
}

function box(width: number, height: number, depth: number, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), new THREE.MeshBasicMaterial());
  mesh.position.set(x, y, z);
  return mesh;
}

function blocker(...surfaces: THREE.Mesh[]): RaceBuildingOccluder {
  const root = new THREE.Group().add(...surfaces);
  return { root, bounds: new THREE.Box3().setFromObject(root), surfaces };
}

it('tests the visible car silhouette against real building surfaces, not just centers or bounding boxes', () => {
  const car = box(0.6, 0.4, 0.8, 0, 0.2, 0);
  const edgeOnly = blocker(box(0.16, 0.8, 0.2, 0.23, 0.4, 1));
  const openArch = blocker(box(0.2, 1, 0.2, -0.5, 0.5, 1.6), box(0.2, 1, 0.2, 0.5, 0.5, 1.6),
    box(1, 0.2, 0.2, 0, 0.9, 1.6));
  const underSightline = blocker(box(0.8, 0.1, 0.2, 0, 0.05, 2));
  const behindCar = blocker(box(1, 1, 0.2, 0, 0.5, -2));
  const hidden = blocker(box(1, 1, 0.2, 0, 0.5, 2));
  hidden.root.visible = false;
  const invisibleSurface = blocker(box(1, 1, 0.2, 0, 0.5, 2));
  invisibleSurface.surfaces[0]!.visible = false;
  const candidates = [edgeOnly, openArch, underSightline, behindCar, hidden, invisibleSurface];
  const behindRaycast = vi.spyOn(behindCar.surfaces[0]!, 'raycast');
  const visibility = () => candidates.map(({ root }) => root.visible);
  try {
    drawWithRaceBuildingCutaways(candidates, lowCamera(), car, () => {
      expect(visibility()).toEqual([false, true, true, true, false, true]);
    });
    expect(visibility()).toEqual([true, true, true, true, false, true]);
    expect(behindRaycast).not.toHaveBeenCalled();
  } finally {
    disposeObject3DResources([car, ...candidates.map(({ root }) => root)]);
  }
});

it('cuts away back-facing ink at the eye or near plane without treating air inside bounds as solid', () => {
  const car = box(0.6, 0.4, 0.8, 0, 0.2, 0);
  const wall = box(1, 1, 1, 0, 0.5, 3);
  const archPieces = [box(0.2, 1, 0.6, -0.5, 0.5, 3), box(0.2, 1, 0.6, 0.5, 0.5, 3),
    box(1.2, 0.2, 0.6, 0, 1, 3)];
  const sourceMaterials = [wall, ...archPieces].map(({ material }) => material);
  const solid = blocker(wall);
  const arch = blocker(...archPieces);
  const style = createGraphicStyle();
  try {
    for (const { root, bounds } of [solid, arch]) {
      style.style(root, 'structure');
      bounds.setFromObject(root);
    }
    const camera = lowCamera();
    const draw = (solidVisible: boolean) => drawWithRaceBuildingCutaways([solid, arch], camera, car, () => {
      expect(solid.root.visible).toBe(solidVisible);
      expect(arch.root.visible).toBe(true);
    });
    expect(solid.bounds.containsPoint(camera.position)).toBe(true);
    expect(arch.bounds.containsPoint(camera.position)).toBe(true);
    draw(false);
    expect(solid.root.visible).toBe(true);

    const hull = wall.getObjectByName('graphic-hull')!;
    hull.visible = false;
    draw(true); // The front-facing paint doesn't hide the car from inside.
    hull.visible = true;

    camera.position.z = 3.55;
    camera.lookAt(0, 0.2, 0);
    expect(solid.bounds.containsPoint(camera.position)).toBe(false);
    draw(false); // The entry face is before the near plane, but the ink exit still renders.
    expect(solid.root.visible).toBe(true);
  } finally {
    disposeObject3DResources([car, solid.root, arch.root]);
    for (const material of sourceMaterials) material.dispose();
    style.dispose();
  }
});

describe('Mode 2 loadRaceBlocks and pane-scoped cutaways', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearAutumnFoliageBinaryCache();
    clearCreaseEdgesCache();
  });

  it('cuts a shaped bridge rail only in the pane where it hides the followed car', async () => {
    const course = prepareRaceCourse({
      ...multiPieceCity,
      blocks: [...multiPieceCity.blocks, {
        pieceId: 'empty-road', x: 2, z: 0, rotation: 0, elevation: 4,
        slope: { uphill: 'east', highElevation: 7 },
      }],
    });
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => createTrackedMockGltf(0.9).gltf);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Unavailable', { status: 503 }));
    const scene = new THREE.Scene();
    const style = createGraphicStyle();
    const car = box(0.18, 0.18, 0.2, 0, 0, 0);
    try {
      const occluders = await loadRaceBlocks(scene, course, '/', () => false, style);
      const span = scene.getObjectByName('bridge-span')!;
      const rail = span.getObjectsByProperty('name', 'bridge-guardrail')
        .sort((a, b) => new THREE.Box3().setFromObject(b).max.z - new THREE.Box3().setFromObject(a).max.z)[0]!;
      const bounds = new THREE.Box3().setFromObject(rail);
      const center = bounds.getCenter(new THREE.Vector3());
      const soffit = span.getObjectByName('bridge-soffit')!;
      const camera = new THREE.PerspectiveCamera(48, 0.8, 0.1, 80);
      car.position.set(center.x, center.y, center.z - 0.7);
      camera.position.set(center.x, center.y, center.z + 0.6);
      camera.lookAt(car.position);

      drawWithRaceBuildingCutaways(occluders, camera, car, () => {
        expect(rail.visible).toBe(false);
        expect(soffit.visible).toBe(true);
      });
      camera.position.z = center.z - 1.3;
      camera.lookAt(car.position);
      drawWithRaceBuildingCutaways(occluders, camera, car, () => expect(rail.visible).toBe(true));
    } finally {
      disposeObject3DResources([scene, car]);
      style.dispose();
    }
  });

  it('cuts away whole generated building instances only for the obstructed draw, independently of target accent', async () => {
    const course = prepareRaceCourse({
      ...multiPieceCity,
      blocks: [...multiPieceCity.blocks,
        generatedBlock,
        { x: 0, z: 3, pieceId: 'building-corner-house', rotation: 0 },
        { x: 0, z: -2, pieceId: 'building-corner-house', rotation: 0 },
        { x: 0, z: -3, pieceId: 'pavement-road', rotation: 0 },
        { x: 0, z: 4, pieceId: 'terrain-grass-block', rotation: 0 },
      ],
      markers: { ...multiPieceCity.markers, routeCheckpoints: [{ x: 0, z: -3 }] },
    });
    const loadGLB = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => createTrackedMockGltf(0.9).gltf);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Unavailable', { status: 503 }));
    const scene = new THREE.Scene();
    const car = box(0.6, 0.4, 0.8, 0, 0.2, 0);
    const style = createGraphicStyle();
    const scenery = populateRaceScenery(scene, course, style);
    const accent = scenery.checkpointCues.get(1)!.occludedAccent;
    try {
      const buildings = await loadRaceBlocks(scene, course, '/', () => false);
      expect(buildings.map(({ root }) => root.position.z)).toEqual([2, 3, -2]);
      expect(loadGLB.mock.calls.map(([url]) => url.split('/').pop())).toEqual([
        'terrain-grass.glb', 'pavement-road.glb', 'terrain-grass-block.glb',
      ]);
      const [near, far, checkpointBlocker] = buildings.map(({ root }) => root);
      expect(near!.position.toArray()).toEqual([0, 0, 2]);
      expect(near!.rotation.y).toBe(-Math.PI / 2);
      expect(near!.scale.toArray()).toEqual([1, 1, 1]);
      const [nearSurfaces, farSurfaces] = buildings.map(({ surfaces }) => surfaces);
      expect(nearSurfaces!.length).toBeGreaterThan(0);
      expect(nearSurfaces!.every((mesh) => mesh.castShadow && mesh.receiveShadow && mesh.name !== 'graphic-hull')).toBe(true);
      const farGeometries = new Set(farSurfaces!.map(({ geometry }) => geometry));
      expect(nearSurfaces!.every(({ geometry }) => !farGeometries.has(geometry))).toBe(true);
      const terrain = near!.parent!.children.find((root) => root.position.z === 4)!;
      const layers = ['graphic-hull', 'graphic-creases'].map((name) => near!.getObjectByName(name));
      expect(layers.every(Boolean)).toBe(true);
      const low = lowCamera();
      low.position.z = 4.7;
      low.lookAt(0, 0.2, 0);
      const scope = (draw: () => void) => drawWithRaceBuildingCutaways(buildings, low, car, draw);
      expect(() => scope(() => drawWithNextCheckpointAccent(scenery, 0, () => {
        expect([near!.visible, far!.visible, checkpointBlocker!.visible, terrain.visible]).toEqual([false, false, true, true]);
        expect(layers.every((layer) => layer!.visible)).toBe(true); // Hidden via the shared root only.
        expect(accent.visible).toBe(true);
        throw new Error('render failed');
      }))).toThrow('render failed');
      expect(buildings.every(({ root }) => root.visible)).toBe(true);
      expect(accent.visible).toBe(false);

      // A second view approaches the same car from the other side. The building
      // behind the car in the first pane now hides it, not the other two.
      low.position.z = -3.2;
      low.lookAt(0, 0.2, 0);
      scope(() => expect([near!.visible, far!.visible, checkpointBlocker!.visible]).toEqual([true, true, false]));
      expect(buildings.every(({ root }) => root.visible)).toBe(true);
    } finally {
      disposeObject3DResources([scene, car]);
      style.dispose();
    }
  });

  it('disposes both early-loaded and late-finishing sibling GLBs after rejection even when isAbandoned remains false', async () => {
    const course = prepareRaceCourse({ ...multiPieceCity, blocks: [...multiPieceCity.blocks, generatedBlock] });
    const scene = new THREE.Scene();
    const { expectDisposed: expectGeneratedDisposed } = trackNextProceduralBuilding(course.city.id);

    const earlySibling = createTrackedMockGltf(0.1833);
    const lateSibling = createTrackedMockGltf(0.55);

    let resolveLateSibling!: (value: GLTF) => void;
    const lateSiblingPromise = new Promise<GLTF>((resolve) => {
      resolveLateSibling = resolve;
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url: string) => {
      if (url.endsWith('/terrain-grass.glb')) {
        return earlySibling.gltf;
      }
      if (url.endsWith('/pavement-road.glb')) {
        throw new Error('HTTP 500 loading pavement-road.glb');
      }
      if (url.endsWith('/terrain-grass-block.glb')) {
        return lateSiblingPromise;
      }
      throw new Error(`Unexpected GLB URL: ${url}`);
    });

    // Note: isAbandoned stays strictly false throughout, including after loadRaceBlocks rejects.
    await expect(
      loadRaceBlocks(scene, course, '/', () => false),
    ).rejects.toThrow(/Could not load road piece/);

    // Early sibling that finished before pavement-road failed must already be disposed, and scene untouched.
    expectGeneratedDisposed();
    expect(scene.children).toHaveLength(0);
    expect(earlySibling.geometryDispose).toHaveBeenCalledTimes(1);
    expect(earlySibling.materialDispose).toHaveBeenCalledTimes(1);
    expect(earlySibling.textureDispose).toHaveBeenCalledTimes(1);
    expect(earlySibling.imageClose).toHaveBeenCalledTimes(1);

    // Late sibling has not resolved yet.
    expect(lateSibling.geometryDispose).not.toHaveBeenCalled();

    // Now resolve the late sibling GLB after loadRaceBlocks has already rejected, with isAbandoned still false.
    resolveLateSibling(lateSibling.gltf);
    await lateSiblingPromise;
    await Promise.resolve();
    await Promise.resolve();

    // Late sibling must immediately dispose its geometry, material, texture, and closeable image without styling or mutating scene.
    expect(lateSibling.geometryDispose).toHaveBeenCalledTimes(1);
    expect(lateSibling.materialDispose).toHaveBeenCalledTimes(1);
    expect(lateSibling.textureDispose).toHaveBeenCalledTimes(1);
    expect(lateSibling.imageClose).toHaveBeenCalledTimes(1);
    expect(countKenneyCelEdges(lateSibling.gltf.scene)).toBe(0);
    expect(scene.children).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('disposes original surfaces and styled ink if scene preparation fails after styling', async () => {
    const course = prepareRaceCourse({ ...multiPieceCity, blocks: [...multiPieceCity.blocks, generatedBlock] });
    const scene = new THREE.Scene();
    const style = createGraphicStyle();
    const { root, expectDisposed } = trackNextProceduralBuilding(course.city.id);
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async () => createTrackedMockGltf(0.9).gltf);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Unavailable', { status: 503 }));
    const inkDisposers: ReturnType<typeof vi.spyOn>[] = [];
    vi.spyOn(style, 'fitStreetShadows').mockImplementation(() => {
      for (const name of ['graphic-hull', 'graphic-creases']) {
        const layer = root.getObjectByName(name) as THREE.Mesh | THREE.LineSegments;
        inkDisposers.push(vi.spyOn(layer.geometry, 'dispose'));
      }
      throw new Error('shadow fitting failed');
    });
    try {
      await expect(loadRaceBlocks(scene, course, '/', () => false, style)).rejects.toThrow('shadow fitting failed');
      expect(scene.children).toHaveLength(0);
      expectDisposed();
      for (const dispose of inkDisposers) expect(dispose).toHaveBeenCalledOnce();
    } finally {
      style.dispose();
    }
  });

  it('disposes loaded road blocks and leaves scene clean if abandoned while foliage templates are loading', async () => {
    const course = prepareRaceCourse({ ...multiPieceCity, blocks: [...multiPieceCity.blocks, generatedBlock] });
    const scene = new THREE.Scene();
    const { expectDisposed: expectGeneratedDisposed } = trackNextProceduralBuilding(course.city.id);

    const loadedPieces = new Map<string, TrackedMockGltf>([
      ['terrain-grass.glb', createTrackedMockGltf(0.1833)],
      ['pavement-road.glb', createTrackedMockGltf(0.21)],
      ['terrain-grass-block.glb', createTrackedMockGltf(0.55)],
    ]);

    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url: string) => {
      for (const [suffix, entry] of loadedPieces) {
        if (url.endsWith(`/${suffix}`)) {
          return entry.gltf;
        }
      }
      throw new Error(`Unexpected GLB URL: ${url}`);
    });

    let abandoned = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      abandoned = true;
      return new Response('Unavailable', { status: 503 });
    });

    await expect(loadRaceBlocks(scene, course, '/', () => abandoned)).resolves.toEqual([]);

    expectGeneratedDisposed();
    expect(scene.children).toHaveLength(0);
    for (const entry of loadedPieces.values()) {
      expect(entry.geometryDispose).toHaveBeenCalledTimes(1);
      expect(entry.materialDispose).toHaveBeenCalledTimes(1);
      expect(entry.textureDispose).toHaveBeenCalledTimes(1);
      expect(entry.imageClose).toHaveBeenCalledTimes(1);
    }
  });
});
