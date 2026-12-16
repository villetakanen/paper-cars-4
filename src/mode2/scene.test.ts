import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CityDefinition } from '../city/index.js';
import {
  clearAutumnFoliageBinaryCache,
  clearCreaseEdgesCache,
  countKenneyCelEdges,
} from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { prepareRaceCourse } from './race.js';
import { drawWithNextCheckpointAccent, loadRaceBlocks, populateRaceScenery } from './scene.js';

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

describe('Mode 2 loadRaceBlocks failure and late-sibling cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearAutumnFoliageBinaryCache();
    clearCreaseEdgesCache();
  });

  it('disposes both early-loaded and late-finishing sibling GLBs after rejection even when isAbandoned remains false', async () => {
    const course = prepareRaceCourse(multiPieceCity);
    const scene = new THREE.Scene();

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

  it('disposes loaded road blocks and leaves scene clean if abandoned while foliage templates are loading', async () => {
    const course = prepareRaceCourse(multiPieceCity);
    const scene = new THREE.Scene();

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

    await loadRaceBlocks(scene, course, '/', () => abandoned);

    expect(scene.children).toHaveLength(0);
    for (const entry of loadedPieces.values()) {
      expect(entry.geometryDispose).toHaveBeenCalledTimes(1);
      expect(entry.materialDispose).toHaveBeenCalledTimes(1);
      expect(entry.textureDispose).toHaveBeenCalledTimes(1);
      expect(entry.imageClose).toHaveBeenCalledTimes(1);
    }
  });
});
