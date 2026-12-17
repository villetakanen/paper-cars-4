import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CURB_SURFACE_Y,
  ROAD_BLOCK_ASSET_BASE_URL,
  ROAD_BLOCK_CATALOG,
  ROAD_SURFACE_Y,
  type BlockRotation,
  type BoundingBox3D,
  type RoadBlockPieceId,
} from '../city/catalog.js';
import { createCarModel } from '../mode2/carModel.js';
import type { CarId } from '../mode2/cars.js';
import { CAR_COLORS } from '../mode2/scene.js';
import { disposeObject3DResources } from '../render/dispose.js';
import type { createGraphicStyle } from '../render/graphicStyle.js';
import { resolveAssetUrl } from '../stage/assets.js';
import {
  NATURE_KIT_ASSET_BASE_URL,
  NATURE_KIT_CATALOG,
  RACING_KIT_ASSET_BASE_URL,
  RACING_KIT_CATALOG,
  normalizeNatureKitMaterials,
} from '../stage/kenneyKits.js';
import rocksGreyUrl from './assets/rocks-grey.glb?url';
import treePineUrl from './assets/tree-pine.glb?url';
import treeUrl from './assets/tree.glb?url';

export interface LookDevView {
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  fraction?: number;
}

export interface LookDevSpecimen {
  id: string;
  title: string;
  description: string;
  // Cloned GLBs can share geometry and maps across scenes. On page teardown,
  // pass all scenes together to disposeObject3DResources, and dispose light shadows separately.
  scene: THREE.Scene;
  views: LookDevView[];
}

type Point = [x: number, y: number, z: number];
type Style = ReturnType<typeof createGraphicStyle>;
type Role = 'hero' | 'structure' | 'prop' | 'ground';
type Asset = { modelUrl: string; bounds?: BoundingBox3D };
type RoadTile = Extract<RoadBlockPieceId, `pavement-${string}` | 'terrain-grass'>;

const GROUND_TILES = [
  'pavement-road', 'pavement-road-corner', 'pavement-road-crossing',
  'pavement-road-pedestrian', 'pavement-road-junction', 'terrain-grass',
] as const satisfies readonly RoadTile[];
const NATURE_MODELS = ['tree-oak-fall', 'tree-detailed-fall', 'tree-fat-fall', 'stone-large-a'] as const;
const RACING_MODELS = ['barrier-red', 'barrier-white', 'pylon', 'overhead-lights', 'grand-stand-covered'] as const;
// Official Road Block Kit 2.0 comparison assets (see assets/README.md).
const ROAD_BLOCK_FOLIAGE = { tree: treeUrl, 'tree-pine': treePineUrl, 'rocks-grey': rocksGreyUrl };
const [RED, BLUE] = CAR_COLORS;

function perspective(fov: number, eye: Point, target: Point): LookDevView {
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.015, 150);
  camera.position.set(...eye);
  camera.lookAt(...target);
  return { camera };
}

function orthographic(height: number, eye: Point, target: Point): LookDevView {
  const camera = new THREE.OrthographicCamera(-height / 2, height / 2, height / 2, -height / 2, 0.015, 150);
  camera.position.set(...eye);
  camera.lookAt(...target);
  return { camera };
}

function normalizeRacingColors(root: THREE.Object3D): void {
  const seen = new Set<THREE.MeshStandardMaterial>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!(material instanceof THREE.MeshStandardMaterial) || material.map || seen.has(material)) continue;
      seen.add(material);
      // Like Nature Kit, these Unity exports store palette sRGB floats as baseColorFactor.
      material.color.convertSRGBToLinear();
    }
  });
}

/** A visual façade mock-up, not the production building generator. Front faces +Z. */
function createFacade(variant: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'prototype-facade';
  const wallColors = [0xc67551, 0xd8c5aa, 0xa6b29a];
  const wall = new THREE.MeshStandardMaterial({ color: wallColors[variant % wallColors.length] });
  const stone = new THREE.MeshStandardMaterial({ color: 0xe2dfd5 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x585f70 });
  const window = new THREE.MeshStandardMaterial({ color: 0x536e83 });
  const depth = 0.58;
  const width = 0.78;
  const floors = variant === 1 ? 2 : 3;
  const height = 0.28 + floors * 0.21;
  const front = depth / 2;
  const batches = new Map<THREE.Material, THREE.BoxGeometry[]>();
  const box = (size: Point, at: Point, material: THREE.Material) => {
    const batch = batches.get(material) ?? [];
    batch.push(new THREE.BoxGeometry(...size).translate(...at));
    batches.set(material, batch);
  };

  box([0.83, 0.06, 0.62], [0, 0.03, 0], stone); // plinth
  box([width, height - 0.06, depth], [0, (height + 0.06) / 2, 0], wall);
  box([0.83, 0.047, 0.63], [0, height + 0.014, 0], stone); // roof coping
  box([0.52, 0.06, 0.4], [0.06, height + 0.055, -0.035], roof);
  box([0.55, 0.19, 0.015], [0, 0.155, front], window); // shopfront
  for (const x of [-0.185, 0, 0.185]) {
    box([0.016, 0.19, 0.018], [x, 0.155, front + 0.008], stone);
  }
  box([0.64, 0.035, 0.17], [0, 0.258, front + 0.056], roof); // canopy
  for (let floor = 0; floor < floors; floor++) {
    const y = 0.375 + floor * 0.21;
    for (const x of [-0.245, 0, 0.245]) {
      box([0.153, 0.14, 0.02], [x, y, front], stone);
      box([0.114, 0.107, 0.008], [x, y, front + 0.012], window);
      box([0.164, 0.021, 0.048], [x, y - 0.073, front + 0.016], stone);
    }
    for (const side of [-1, 1]) {
      box([0.014, 0.125, 0.11], [side * width / 2, y, 0.11], window);
    }
  }
  // Four material batches instead of a separate shadow, fill and ink pass per detail.
  for (const [material, boxes] of batches) group.add(new THREE.Mesh(mergeGeometries(boxes), material));
  return group;
}

export async function buildSpecimens(style: Style): Promise<LookDevSpecimen[]> {
  const loader = new GLTFLoader();
  // The unmodified comparison GLBs reference the same colormap as the vendored roads.
  const foliageLoader = new GLTFLoader().setResourcePath(resolveAssetUrl(`${ROAD_BLOCK_ASSET_BASE_URL}/`));
  const templates = new Map<string, THREE.Object3D>();
  const facades = new Map<number, THREE.Group>();
  const specimens: LookDevSpecimen[] = [];
  const assets = [
    ...GROUND_TILES.map((id) => ROAD_BLOCK_CATALOG[id]),
    ...NATURE_MODELS.map((id) => NATURE_KIT_CATALOG[id]),
    ...RACING_MODELS.map((id) => RACING_KIT_CATALOG[id]),
  ];
  async function loadAsset(modelUrl: string, url: string, assetLoader: GLTFLoader) {
    const { scene } = await assetLoader.loadAsync(url);
    templates.set(modelUrl, scene);
    if (modelUrl.startsWith(`${NATURE_KIT_ASSET_BASE_URL}/`)) normalizeNatureKitMaterials(scene);
    if (modelUrl.startsWith(`${RACING_KIT_ASSET_BASE_URL}/`)) normalizeRacingColors(scene);
  }
  const loads = await Promise.allSettled([
    ...assets.map(({ modelUrl }) => loadAsset(modelUrl, resolveAssetUrl(modelUrl), loader)),
    ...Object.values(ROAD_BLOCK_FOLIAGE).map((url) => loadAsset(url, url, foliageLoader)),
  ]);

  const add = (scene: THREE.Scene, root: THREE.Object3D, role: Role) => {
    scene.add(root);
    style.style(root, role);
  };

  function tile(scene: THREE.Scene, id: typeof GROUND_TILES[number], x: number, z: number, rotation: BlockRotation = 0) {
    const root = templates.get(ROAD_BLOCK_CATALOG[id].modelUrl)!.clone(true);
    // Road Block Kit uses a centered one-unit cell; never recenter rotated road geometry.
    root.position.set(x, 0, z);
    root.rotation.y = -rotation * Math.PI / 180;
    add(scene, root, 'ground');
  }

  function prop(scene: THREE.Scene, asset: Asset, at: Point, scale: number, yaw = 0, role: Role = 'prop') {
    const pivot = new THREE.Group();
    const root = templates.get(asset.modelUrl)!.clone(true);
    const bounds = asset.bounds ?? (() => {
      const { min, max } = new THREE.Box3().setFromObject(root);
      return { min: min.toArray(), max: max.toArray() };
    })();
    // Center at the footprint, not the GLB origin (notably offset on Racing Kit assets).
    const { min, max } = bounds;
    root.position.set(-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2);
    pivot.add(root);
    pivot.position.set(...at);
    pivot.scale.setScalar(scale);
    pivot.rotation.y = yaw;
    add(scene, pivot, role);
  }

  const nature = (scene: THREE.Scene, id: typeof NATURE_MODELS[number], at: Point, scale: number) =>
    prop(scene, NATURE_KIT_CATALOG[id], at, scale);
  const racing = (scene: THREE.Scene, id: typeof RACING_MODELS[number], at: Point, scale: number, yaw = 0) =>
    prop(scene, RACING_KIT_CATALOG[id], at, scale, yaw,
      id === 'grand-stand-covered' || id === 'overhead-lights' ? 'structure' : 'prop');

  function car(scene: THREE.Scene, archetype: CarId, color: number, at: Point, yaw = 0) {
    const root = createCarModel(color, archetype);
    // The production model's legacy ink is replaced only on this new scene instance.
    const legacyInk = root.getObjectsByProperty('name', 'ink-creases');
    disposeObject3DResources(legacyInk);
    for (const line of legacyInk) line.removeFromParent();
    const tireY = new THREE.Box3().setFromObject(root).min.y;
    root.position.set(at[0], at[1] - tireY, at[2]);
    root.rotation.y = yaw; // Stock paper model points down -Z; +Z is behind it.
    add(scene, root, 'hero');
  }

  function building(scene: THREE.Scene, x: number, z: number, yaw: number, variant: number, y = 0) {
    let template = facades.get(variant);
    if (!template) {
      template = createFacade(variant);
      facades.set(variant, template);
    }
    const root = template.clone(true);
    root.position.set(x, y, z);
    root.rotation.y = yaw;
    add(scene, root, 'structure');
  }

  function specimen(id: string, title: string, description: string, radius: number, ...views: LookDevView[]) {
    const scene = new THREE.Scene();
    scene.name = id;
    specimens.push({ id, title, description, scene, views });
    style.setupScene(scene, radius);
    return scene;
  }

  try {
    const failed = loads.find((load) => load.status === 'rejected');
    if (failed) throw failed.reason;

    const single = specimen('single-road', 'Single Road Block',
      'Kenney Road Block Kit pavement: check the original asphalt and concrete colors, curb creases, and the absence of a bold tile outline.',
      1.2, orthographic(1.43, [1.25, 1.32, 1.45], [0, 0.09, 0]));
    tile(single, 'pavement-road', 0, 0);

    const cluster = specimen('road-cluster', 'Road Corner + Intersection',
      'Follow the connected turn through the four-way intersection, checking joins and shadows across the curb and crosswalk.',
      2.8, orthographic(3.05, [2.4, 3.8, 3.9], [0, 0.26, 0]));
    tile(cluster, 'pavement-road-crossing', 0, 0);
    tile(cluster, 'pavement-road-corner', -1, 0);
    tile(cluster, 'pavement-road', -1, 1);
    tile(cluster, 'pavement-road', 0, -1);
    tile(cluster, 'pavement-road', 1, 0, 90);
    tile(cluster, 'pavement-road-pedestrian', 0, 1);
    const lawn = ROAD_BLOCK_CATALOG['terrain-grass'].bounds.max[1];
    tile(cluster, 'terrain-grass', 1, -1);
    tile(cluster, 'terrain-grass', 1, 1);
    nature(cluster, 'tree-fat-fall', [0.79, lawn, -0.63], 0.66);
    building(cluster, 0.90, 1, -Math.PI / 2, 1, lawn);

    const hero = specimen('hero-car', 'Hero Paper Car',
      'The same stock paper car from three-quarter rear (left) and side (right). Check the folded panels, dark glass, tape and tire-contact shadow.',
      0.65,
      orthographic(0.44, [0.38, 0.25, 0.48], [0, 0.055, 0]),
      orthographic(0.44, [0.57, 0.26, 0], [0, 0.055, 0]));
    car(hero, 'family', RED, [0, 0, 0]);

    const contrast = specimen('car-on-road', 'Cars on Road: Scale & Contrast',
      'Stock red and blue paper cars on indigo-slate pavement. The cars, lane and curbs are all at native game scale.',
      1.8, orthographic(1.32, [0.87, 0.97, 1.41], [0, 0.21, 0]));
    for (let z = -1; z <= 1; z++) tile(contrast, 'pavement-road', 0, z);
    car(contrast, 'sports', RED, [0.125, ROAD_SURFACE_Y, 0.24]);
    car(contrast, 'sports', BLUE, [-0.125, ROAD_SURFACE_Y, -0.25]);

    const canyon = specimen('street-canyon', 'Prototype Façade + Street Canyon',
      'Left: standalone façade and folded architectural details. Right: the same construction at street level, repeated to show window rhythm, cornices and cast shadows.',
      4.8,
      orthographic(1.52, [-2.64, 0.99, 2.15], [-3.23, 0.45, 0]),
      perspective(57, [0.055, 0.56, 1.58], [0.035, 0.56, -2.6]));
    building(canyon, -3.25, 0, -0.2, 0);
    for (let z = -3; z <= 2; z++) {
      tile(canyon, z === -1 ? 'pavement-road-pedestrian' : 'pavement-road', 0, z);
      if (z > 0) continue;
      for (const side of [-1, 1]) {
        tile(canyon, 'terrain-grass', side, z);
        building(canyon, side * 0.86, z, -side * Math.PI / 2, (z + 3 + side + 1) % 3, lawn);
      }
    }

    const foliage = specimen('foliage-ab', 'Foliage A/B',
      'Left: Nature Kit autumn oak, broadleaf and boulder. Right: Road Block Kit 2.0 broadleaf (tree), pine (tree-pine) and grey rock cluster (rocks-grey). Both sit on Road Block Kit turf.',
      2.15, orthographic(1.88, [0, 1.45, 2.8], [0, 0.43, 0]));
    for (const x of [-0.62, 0.62]) tile(foliage, 'terrain-grass', x, 0);
    nature(foliage, 'tree-oak-fall', [-0.82, lawn, -0.12], 0.73);
    nature(foliage, 'tree-detailed-fall', [-0.42, lawn, 0.01], 0.54);
    nature(foliage, 'stone-large-a', [-0.62, lawn, 0.31], 0.3);
    prop(foliage, { modelUrl: ROAD_BLOCK_FOLIAGE.tree }, [0.42, lawn, -0.12], 0.83);
    prop(foliage, { modelUrl: ROAD_BLOCK_FOLIAGE['tree-pine'] }, [0.82, lawn, 0.01], 0.65);
    prop(foliage, { modelUrl: ROAD_BLOCK_FOLIAGE['rocks-grey'] }, [0.62, lawn, 0.31], 0.3);

    const track = specimen('racing-props', 'Racing Kit Candidates',
      'Racing Kit barriers and pylons alongside its start-light gantry and covered grandstand. Compare prop and structure ink at track scale.',
      2.1, orthographic(2.26, [1.38, 1.48, 2.34], [0.13, 0.35, 0]));
    for (let z = -1; z <= 1; z++) tile(track, 'pavement-road', 0, z);
    racing(track, 'overhead-lights', [0, CURB_SURFACE_Y, -0.57], 0.6);
    racing(track, 'grand-stand-covered', [-0.89, 0, -0.32], 0.72, Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      racing(track, i % 2 === 0 ? 'barrier-red' : 'barrier-white', [-0.29, CURB_SURFACE_Y, 0.17 + i * 0.156], 0.59, Math.PI / 2);
    }
    for (let i = 0; i < 3; i++) racing(track, 'pylon', [0.21 - i * 0.065, ROAD_SURFACE_Y, 0.39 + i * 0.18], 0.55);

    const overview = specimen('builder-overview', 'Builder Overview',
      'A miniature district: a continuous road loop, a central north–south street, lawn squares and street frontage on the same one-unit grid.',
      5.2, perspective(31, [4.25, 6.65, 7.65], [0.12, 0.12, 0.25]));
    for (const z of [-2, 2]) {
      tile(overview, 'pavement-road-corner', -2, z, z < 0 ? 0 : 270);
      tile(overview, 'pavement-road-corner', 2, z, z < 0 ? 90 : 180);
      tile(overview, 'pavement-road-junction', 0, z, z < 0 ? 180 : 0);
      for (const x of [-1, 1]) tile(overview, 'pavement-road', x, z, 90);
    }
    for (let z = -1; z <= 1; z++) {
      for (const x of [-2, 0, 2]) tile(overview, z === 0 && x === 0 ? 'pavement-road-pedestrian' : 'pavement-road', x, z);
      for (const x of [-1, 1]) {
        tile(overview, 'terrain-grass', x, z);
        if ((x === -1 && z < 1) || (x === 1 && z === 1)) building(overview, x, z, -x * Math.PI / 2, z + 1, lawn);
        else nature(overview, z === 0 ? 'tree-oak-fall' : 'tree-fat-fall', [x, lawn, z], 0.69);
      }
    }
    car(overview, 'sports', RED, [0.12, ROAD_SURFACE_Y, 0.94]);
    car(overview, 'family', BLUE, [1.88, ROAD_SURFACE_Y, -0.76], Math.PI);

    const chase = specimen('low-chase', 'Low Chase Reference',
      'A low static camera behind the paper car, looking along a building-lined road toward the sky horizon.',
      7.4, perspective(47, [0.04, 0.405, 1.48], [0, 0.475, -6]));
    for (let z = -9; z <= 2; z++) {
      tile(chase, z === -2 || z === -6 ? 'pavement-road-pedestrian' : 'pavement-road', 0, z);
      if (z > 0 || z < -7) continue;
      for (const side of [-1, 1]) {
        tile(chase, 'terrain-grass', side, z);
        if ((z === -2 && side === -1) || (z === -5 && side === 1)) {
          nature(chase, 'tree-oak-fall', [side * 0.73, lawn, z], 0.64);
        } else {
          building(chase, side * 0.86, z, -side * Math.PI / 2, (z + 9 + side) % 3, lawn);
        }
      }
    }
    car(chase, 'sports', RED, [0.065, ROAD_SURFACE_Y, 0.82], 0.09);
    racing(chase, 'overhead-lights', [0, CURB_SURFACE_Y, -4.5], 0.6);
    return specimens;
  } catch (error) {
    disposeObject3DResources([...templates.values(), ...facades.values(), ...specimens.map(({ scene }) => scene)]);
    throw error;
  }
}
