import { furnitureAssets, passFurniture, passSigns } from './passFurniture.js';
import { mountainBank, mountainRoad, slopeAsset } from './mountainRoad.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  ROAD_BLOCK_ASSET_BASE_URL,
  ROAD_BLOCK_CATALOG,
  type BlockRotation,
  type BuildingBlockPieceId,
  type BoundingBox3D,
  type RoadBlockPieceId,
} from '../city/catalog.js';
import { generateBuildingDescriptor } from '../city/buildings.js';
import { createProceduralBuilding, styleProceduralBuilding } from '../render/proceduralBuilding.js';
import { createFollowCameraState, getFollowCameraPose } from '../mode2/camera.js';
import { createCarModel } from '../mode2/carModel.js';
import { CAR_PAINTS } from '../mode2/carPaint.js';
import { CAR_ARCHETYPES, DEFAULT_CAR } from '../mode2/cars.js';
import { disposeObject3DResources } from '../render/dispose.js';
import {
  createCarContactShadow,
  createCarGlowRig,
  type createGraphicStyle,
  type GraphicRole,
} from '../render/graphicStyle.js';
import { builderAtmosphere, chaseAtmosphere, type PostProcessingAtmosphere } from '../render/postProcessing.js';
import { createCityTerrain } from '../render/cityTerrain.js';
import { extractRoadSurface } from '../render/roadSurface.js';
import { resolveAssetUrl } from '../stage/assets.js';
import { placeCityPiece } from '../stage/pieceRendering.js';
import { createBendDressing, createBendMarkings, createBendPine, makeTerrainBend, terrainBendId } from './terrainBend.js';
import {
  NATURE_KIT_ASSET_BASE_URL,
  NATURE_KIT_CATALOG,
  RACING_KIT_ASSET_BASE_URL,
  RACING_KIT_CATALOG,
  normalizeNatureKitMaterials,
} from '../stage/kenneyKits.js';
import { marketBuildings, marketRoads } from './marketCorner.js';
import { connectedStreet, streetAssets } from './connectedStreet.js';
import { meadowHeight, roadEdgeStudies } from './roadEdges.js';
import rocksGreyUrl from './assets/rocks-grey.glb?url';
import treePineUrl from './assets/tree-pine.glb?url';
import treeUrl from './assets/tree.glb?url';

// The City Kit straight and Road Block Kit references use separate palettes.
const cityRoads = {
  'single-road': 'assets/kenney/city-kit-roads/road-straight.glb',
  'road-bend': 'assets/kenney/city-kit-roads/road-bend.glb',
  'road-curve': 'assets/kenney/city-kit-roads/road-curve.glb',
} as const;
const ROAD_SURFACE_Y = ROAD_BLOCK_CATALOG['pavement-road'].roadSurface!.y;
const CURB_SURFACE_Y = ROAD_BLOCK_CATALOG['pavement-road'].bounds.max[1];

export interface LookDevView {
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  atmosphere: (horizonColor: THREE.ColorRepresentation) => PostProcessingAtmosphere;
  fraction?: number;
}

export interface LookDevSpecimen {
  id: string;
  title: string;
  description: string;
  scene: THREE.Scene;
  style: Style;
  views: LookDevView[];
  variants?: THREE.Object3D[];
}

type Point = [x: number, y: number, z: number];
type Style = ReturnType<typeof createGraphicStyle>;
type Role = GraphicRole;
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

function perspective(fov: number, eye: Point, target: Point, chaseCar?: Point): LookDevView {
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.015, 150);
  camera.position.set(...eye);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  const depth = -new THREE.Vector3(...(chaseCar ?? target)).applyMatrix4(camera.matrixWorldInverse).z;
  const curve = chaseCar ? chaseAtmosphere : builderAtmosphere;
  return { camera, atmosphere: horizonColor => curve(depth, horizonColor) };
}

function orthographic(height: number, eye: Point, target: Point): LookDevView {
  const camera = new THREE.OrthographicCamera(-height / 2, height / 2, height / 2, -height / 2, 0.015, 150);
  camera.position.set(...eye);
  camera.lookAt(...target);
  const depth = camera.position.distanceTo(new THREE.Vector3(...target));
  return { camera, atmosphere: horizonColor => builderAtmosphere(depth, horizonColor) };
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

/** Cozy, playful low-poly Ghibli × Shirow miniature town architecture:
 * clean single-piece pitched roofs with overhanging eaves, recessed doors & striped café awnings,
 * crisp thin-framed windows (never blank MS-Paint stickers), warm glowing wall lanterns, and tiny planters.
 * Front faces +Z. */
function createFacade(variant: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'prototype-facade';
  const kind = ((variant % 4) + 4) % 4;

  // Clean sunlit ivory-white & pale cool stone walls + disciplined vermilion & verdigris-teal roofs/awnings.
  const wallColors = [0xf7f5f0, 0xf0f2f6, 0xf4f2ee, 0xedf0f5];
  const wall = new THREE.MeshStandardMaterial({ color: wallColors[kind] });
  const stoneTrim = new THREE.MeshStandardMaterial({ color: 0xdbe0ea });
  const slate = new THREE.MeshStandardMaterial({ color: 0x35425e });
  const wood = new THREE.MeshStandardMaterial({ color: 0x4f4352 }); // deep cool espresso-plum trim (zero cardboard brown)
  const vermilion = new THREE.MeshStandardMaterial({ color: 0xd94b3b });
  const verdigris = new THREE.MeshStandardMaterial({ color: 0x2a858c });
  const creamStripe = new THREE.MeshStandardMaterial({ color: 0xfbf8f2 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa6ba });
  const foliageAccent = new THREE.MeshStandardMaterial({ color: 0x3f7c54 });
  const autumnBloom = new THREE.MeshStandardMaterial({ color: 0xeb7a34 });
  const roofAccent = kind === 0 || kind === 3 ? vermilion : verdigris;
  const awningAccent = kind === 0 || kind === 2 ? vermilion : verdigris;

  const glass = new THREE.MeshStandardMaterial({ color: 0x26485e });
  glass.userData.celSurface = 'glass';
  const warmGlow = new THREE.MeshStandardMaterial({ color: 0xffcb80 });
  warmGlow.userData.celSurface = 'glow';

  const massing = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const trim = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const addGeo = (target: Map<THREE.Material, THREE.BufferGeometry[]>, geo: THREE.BufferGeometry, material: THREE.Material) => {
    const batch = target.get(material) ?? [];
    batch.push(geo);
    target.set(material, batch);
  };
  const box = (target: Map<THREE.Material, THREE.BufferGeometry[]>, size: Point, at: Point, material: THREE.Material) =>
    addGeo(target, new THREE.BoxGeometry(...size).translate(...at), material);

  // Clean recessed framed window helper (thin crisp frame + recessed glass pane + subtle mullion — no bulky sills!).
  const addWindow = (x: number, y: number, z: number, w: number, h: number, lit: boolean, sideRot = 0) => {
    const place = (geo: THREE.BufferGeometry) => {
      if (sideRot) geo.rotateY(sideRot);
      geo.translate(x, y, z);
      return geo;
    };
    const frameDepth = 0.016;
    const t = 0.014;
    // Outer clean frame bars (top, bottom, left, right)
    addGeo(trim, place(new THREE.BoxGeometry(w + t * 2, t, frameDepth).translate(0, h / 2 + t / 2, 0.004)), slate);
    addGeo(trim, place(new THREE.BoxGeometry(w + t * 2, t * 1.15, frameDepth * 1.25).translate(0, -h / 2 - t / 2, 0.006)), stoneTrim);
    addGeo(trim, place(new THREE.BoxGeometry(t, h, frameDepth).translate(-w / 2 - t / 2, 0, 0.004)), slate);
    addGeo(trim, place(new THREE.BoxGeometry(t, h, frameDepth).translate(w / 2 + t / 2, 0, 0.004)), slate);
    // Clean central mullion cross
    addGeo(trim, place(new THREE.BoxGeometry(t * 0.65, h, 0.008).translate(0, 0, 0.005)), slate);
    // Slightly inset glass plane inside the frame
    addGeo(trim, place(new THREE.BoxGeometry(w, h, 0.006).translate(0, 0, 0.001)), lit ? warmGlow : glass);
  };

  // Striped sloped café awning (alternating accent & crisp cream stripes — instant Ghibli town charm!).
  const addStripedAwning = (awWidth: number, awY: number, zFront: number, primary: THREE.Material) => {
    const stripes = 5;
    const sw = awWidth / stripes;
    for (let i = 0; i < stripes; i++) {
      const sx = -awWidth / 2 + sw * (i + 0.5);
      const seg = new THREE.BoxGeometry(sw + 0.001, 0.022, 0.145);
      seg.rotateX(0.28);
      seg.translate(sx, awY, zFront + 0.064);
      addGeo(trim, seg, i % 2 === 0 ? primary : creamStripe);
    }
    // Crisp scalloped/flat front valance bar
    box(trim, [awWidth, 0.024, 0.012], [0, awY - 0.028, zFront + 0.132], primary);
  };

  // Single-piece clean extruded pitched roof cap (zero overlapping corner notches!).
  const addGableRoof = (w: number, d: number, yBase: number, peak: number, overhang: number, mat: THREE.Material) => {
    // Gable end wall triangle
    const gable = new THREE.Shape();
    gable.moveTo(-w / 2, 0);
    gable.lineTo(w / 2, 0);
    gable.lineTo(0, peak);
    gable.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(gable, { depth: d, bevelEnabled: false });
    gableGeo.translate(0, yBase, -d / 2);
    addGeo(massing, gableGeo, wall);

    // Clean unified chevron roof profile extruded front-to-back with overhanging eaves
    const hw = w / 2 + overhang;
    const thick = 0.042;
    const slope = peak / (w / 2);
    const eaveDrop = overhang * slope;
    const roofProfile = new THREE.Shape();
    roofProfile.moveTo(-hw, -eaveDrop);
    roofProfile.lineTo(0, peak);
    roofProfile.lineTo(hw, -eaveDrop);
    roofProfile.lineTo(hw, -eaveDrop + thick);
    roofProfile.lineTo(0, peak + thick);
    roofProfile.lineTo(-hw, -eaveDrop + thick);
    roofProfile.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofProfile, { depth: d + overhang * 2, bevelEnabled: false });
    roofGeo.translate(0, yBase, -(d / 2 + overhang));
    addGeo(massing, roofGeo, mat);
  };

  // Cozy proportions (slightly set back so foreground buildings never feel like oppressive blank slabs)
  const width = kind === 2 ? 0.64 : 0.72;
  const depth = kind === 2 ? 0.52 : 0.54;
  const height = kind === 0 ? 0.54 : kind === 1 ? 0.56 : kind === 2 ? 0.80 : 0.60;
  const front = depth / 2;

  // 1. Clean stone plinth + crisp white main volume + subtle horizontal floor belt-course
  box(massing, [width + 0.024, 0.048, depth + 0.024], [0, 0.024, 0], stoneTrim);
  box(massing, [width, height - 0.048, depth], [0, (height + 0.048) / 2, 0], wall);
  box(trim, [width + 0.018, 0.018, depth + 0.018], [0, 0.285, 0], stoneTrim);

  // 2. Distinct, cozy Ghibli × Shirow rooflines
  if (kind === 0 || kind === 1) {
    addGableRoof(width, depth, height, 0.23, 0.055, roofAccent);
    // Cute small gable attic window
    addWindow(0, height + 0.095, front, 0.09, 0.085, kind === 0);
    if (kind === 1) {
      // Delicate Shirow rooftop antenna mast
      box(trim, [0.012, 0.16, 0.012], [width * 0.26, height + 0.19, -depth * 0.16], metal);
      box(trim, [0.11, 0.010, 0.010], [width * 0.26, height + 0.24, -depth * 0.16], metal);
    }
  } else if (kind === 2) {
    // Cozy 3-story Japanese corner shop + Shirow twin angled roof vents & mini dish
    box(massing, [width + 0.03, 0.036, depth + 0.03], [0, height + 0.018, 0], slate);
    box(massing, [0.20, 0.095, 0.16], [-0.11, height + 0.08, -0.05], metal);
    for (const dx of [-0.15, -0.07]) {
      const pipe = new THREE.CylinderGeometry(0.022, 0.026, 0.11, 6);
      pipe.rotateZ(0.22);
      pipe.translate(dx, height + 0.165, -0.05);
      addGeo(trim, pipe, metal);
    }
    const dish = new THREE.CylinderGeometry(0.058, 0.012, 0.028, 8);
    dish.rotateX(0.6);
    dish.translate(0.14, height + 0.085, 0.02);
    addGeo(trim, dish, wall);
  } else {
    // Cozy 2-story bakery/studio with sloped hip/shed cap + stepped terrace
    addGableRoof(width, depth, height, 0.17, 0.05, roofAccent);
    box(trim, [0.09, 0.12, 0.09], [-width * 0.24, height + 0.14, -depth * 0.18], stoneTrim); // cute chimney
  }

  // 3. Cozy ground-floor entrance: real recessed doorway + warm glowing shop window + striped awning + planter!
  const doorX = kind % 2 === 0 ? -width * 0.24 : width * 0.24;
  const shopX = -doorX * 0.55;
  // Recessed cozy doorway with small step & upper transom glow
  box(trim, [0.15, 0.21, 0.022], [doorX, 0.152, front + 0.002], wood);
  box(trim, [0.11, 0.07, 0.012], [doorX, 0.195, front + 0.010], warmGlow);
  box(trim, [0.18, 0.022, 0.06], [doorX, 0.035, front + 0.03], stoneTrim); // front step
  // Warm glowing café/shop display window next to the door
  addWindow(shopX, 0.155, front, 0.29, 0.14, true);
  // Striped sloped awning over the shopfront
  addStripedAwning(width * 0.86, 0.262, front, awningAccent);
  // Cute wooden planter box with foliage & autumn pop beside the door
  const planterX = doorX * 1.18;
  box(trim, [0.12, 0.045, 0.055], [planterX, 0.068, front + 0.036], wood);
  box(trim, [0.10, 0.042, 0.046], [planterX, 0.105, front + 0.036], kind % 2 === 0 ? autumnBloom : foliageAccent);

  // 4. Warm glowing café wall lantern + soft additive amber light pool on the sidewalk!
  const lanternX = doorX + (doorX < 0 ? 0.095 : -0.095);
  box(trim, [0.028, 0.042, 0.028], [lanternX, 0.218, front + 0.024], warmGlow);
  const lanternGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: createGlowTexture('rgba(255,216,138,0.85)', 'rgba(255,172,88,0.22)'),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  lanternGlow.position.set(lanternX, 0.218, front + 0.042);
  lanternGlow.scale.set(0.14, 0.14, 1);
  group.add(lanternGlow);

  // 5. Crisp upper-floor framed windows (front + BOTH side walls so foreground chase buildings have life!)
  const upperFloors = kind === 2 ? 2 : 1;
  for (let f = 0; f < upperFloors; f++) {
    const y = 0.405 + f * 0.22;
    for (const side of [-1, 1]) {
      const isLit = (kind === 2 && f === 1 && side === 1) || (kind === 1 && side === -1);
      addWindow(side * width * 0.21, y, front, 0.16, 0.115, isLit);
    }
    // Framed side-wall windows (eliminates blank concrete sidewalls in low chase!)
    for (const side of [-1, 1]) {
      addWindow(side * width / 2, y, 0.06, 0.15, 0.11, kind === 3 && side === -1, side * Math.PI / 2);
      addWindow(side * width / 2, 0.16, 0.06, 0.15, 0.11, false, side * Math.PI / 2);
    }
  }

  for (const [material, geos] of massing) {
    const normalized = geos.map(g => (g.index ? g.toNonIndexed() : g));
    group.add(new THREE.Mesh(mergeGeometries(normalized), material));
  }
  for (const [material, geos] of trim) {
    const normalized = geos.map(g => (g.index ? g.toNonIndexed() : g));
    const mesh = new THREE.Mesh(mergeGeometries(normalized), material);
    mesh.userData.noHull = true;
    mesh.userData.noCreases = true;
    group.add(mesh);
  }
  return group;
}

/** Soft additive radial anime glow texture for café wall lanterns and gantry lights. */
function createGlowTexture(inner: string, mid: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.38, mid);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp technical road dashes painted directly onto straight road stretches. */
function createRoadDashes(zStart: number, zEnd: number): THREE.Mesh {
  const dashes: THREE.BoxGeometry[] = [];
  for (let z = zStart; z <= zEnd; z += 0.36) {
    dashes.push(new THREE.BoxGeometry(0.022, 0.002, 0.16).translate(0, ROAD_SURFACE_Y + 0.0015, z));
  }
  const material = new THREE.MeshLambertMaterial({
    color: 0xd8deec,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(mergeGeometries(dashes), material);
  mesh.name = 'road-dashes';
  return mesh;
}

/** Crisp red-and-white arcade racing curbs along straight chase roads for joyful track energy. */
function createRacingCurbs(zStart: number, zEnd: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'racing-curbs';
  const redBoxes: THREE.BoxGeometry[] = [];
  const whiteBoxes: THREE.BoxGeometry[] = [];
  let idx = 0;
  for (let z = zStart; z < zEnd; z += 0.24) {
    const target = idx % 2 === 0 ? redBoxes : whiteBoxes;
    for (const side of [-1, 1]) {
      target.push(new THREE.BoxGeometry(0.042, 0.004, 0.236).translate(side * 0.285, CURB_SURFACE_Y + 0.002, z + 0.12));
    }
    idx++;
  }
  const opts = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const redMesh = new THREE.Mesh(mergeGeometries(redBoxes), new THREE.MeshLambertMaterial({ color: 0xd94338, ...opts }));
  const whiteMesh = new THREE.Mesh(mergeGeometries(whiteBoxes), new THREE.MeshLambertMaterial({ color: 0xf4f5f8, ...opts }));
  group.add(redMesh, whiteMesh);
  return group;
}

export async function buildSpecimens(referenceStyle: Style, duskStyle: Style) {
  const styleOf = (scene: THREE.Scene) =>
    [...Object.keys(cityRoads), 'connected-street', 'market-corner', 'mountain-road', 'pass-furniture', 'builder-overview', 'low-chase', terrainBendId].includes(scene.name) ? duskStyle : referenceStyle;
  const loader = new GLTFLoader();
  // The unmodified comparison GLBs reference the same colormap as the vendored roads.
  const foliageLoader = new GLTFLoader().setResourcePath(resolveAssetUrl(`${ROAD_BLOCK_ASSET_BASE_URL}/`));
  const templates = new Map<string, THREE.Object3D>();
  const facades = new Map<number, THREE.Group>();
  const specimens: LookDevSpecimen[] = [];
  // Clones borrow geometry and maps from templates, even across legacy and dusk
  // specimens. Release all owners together with the original (unstyled) roots.
  const resourceRoots = () => [...templates.values(), ...facades.values(), ...specimens.map(({ scene }) => scene)];
  const assets = [
    ...Object.values({ ...cityRoads, ...streetAssets, ...furnitureAssets, slopeAsset }).map(modelUrl => ({ modelUrl })),
    ...GROUND_TILES.map((id) => ROAD_BLOCK_CATALOG[id]),
    ROAD_BLOCK_CATALOG['pavement-road-corner-large'],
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
    styleOf(scene).style(root, role);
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
    prop(scene, NATURE_KIT_CATALOG[id], at, scale, 0, id.startsWith('tree') ? 'foliage' : 'prop');
  const racing = (scene: THREE.Scene, id: typeof RACING_MODELS[number], at: Point, scale: number, yaw = 0) =>
    prop(scene, RACING_KIT_CATALOG[id], at, scale, yaw,
      id === 'grand-stand-covered' || id === 'overhead-lights' ? 'structure' : 'prop');

  function car(scene: THREE.Scene, paint: 0 | 1, at: Point, yaw = 0, withHeadlights = true, pitch = 0) {
    const color = CAR_PAINTS[DEFAULT_CAR][paint].color;
    const root = createCarModel(color, DEFAULT_CAR);
    // The production model's legacy ink is replaced only on this new scene instance.
    const legacyInk = root.getObjectsByProperty('name', 'ink-creases');
    disposeObject3DResources(legacyInk);
    for (const line of legacyInk) line.removeFromParent();
    const bounds = new THREE.Box3().setFromObject(root);
    root.position.set(at[0], at[1] - bounds.min.y * Math.cos(pitch), at[2]);
    root.rotation.set(pitch, yaw, 0); // Stock paper model points down -Z; +Z is behind it.
    add(scene, root, 'hero');
    const contact = createCarContactShadow(bounds);
    contact.position.set(at[0], at[1] + 0.002, at[2]);
    contact.rotation.copy(root.rotation);
    scene.add(contact);
    if (withHeadlights) {
      const headlights = createCarGlowRig(bounds, { tailHalos: false });
      headlights.position.set(at[0], at[1], at[2]);
      headlights.rotation.y = yaw;
      scene.add(headlights);
    }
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

  function generatedBuilding(scene: THREE.Scene, x: number, z: number, yaw: number,
    piece: BuildingBlockPieceId, y: number) {
    const descriptor = generateBuildingDescriptor(`lookdev-${scene.name}`, { x, z }, piece);
    const root = createProceduralBuilding(descriptor);
    root.position.set(x, y, z);
    root.rotation.y = yaw;
    scene.add(root);
    styleProceduralBuilding(root, styleOf(scene));
  }

  function specimen(id: string, title: string, description: string, radius: number, ...views: LookDevView[]) {
    const scene = new THREE.Scene();
    scene.name = id;
    const style = styleOf(scene);
    specimens.push({ id, title, description, scene, style, views });
    style.setupScene(scene, radius);
    return scene;
  }

  function terrainBend() {
    const bend = makeTerrainBend();
    const { city, profile, position, carY, pitch } = bend;
    const at: Point = [position.x, carY, position.z];
    // The inside shoulder gives the low view a rear three-quarter angle into the cut.
    const scene = specimen(terrainBendId, 'Cutbank Bend',
      'A descending left turn between a rock cutting and a drop, with a paved retaining edge beyond the apex.',
      8,
      perspective(43, [0.89, carY + 0.12, 2.32], [1.11, carY + 0.09, 0.95], at),
      perspective(46, [1.09, carY + 0.91, 2.98], [0.54, carY - 0.02, 0.85], at),
      orthographic(6.6, [-4.4, 8.6, 8.8], [-0.7, 1.0, 0.3]));
    const lighting = new Set(scene.children);
    const terrain = createCityTerrain(city, profile, duskStyle.groundMaterial, duskStyle.pavementMaterial);
    scene.add(terrain);

    const deckTemplates = new Map<string, THREE.Object3D>();
    for (const block of city.blocks) {
      const piece = ROAD_BLOCK_CATALOG[block.pieceId];
      let template = deckTemplates.get(piece.modelUrl);
      if (!template) {
        template = templates.get(piece.modelUrl)!.clone(true);
        // Surface extraction disposes the source geometries, which the legacy tiles still use.
        template.traverse(object => {
          if (object instanceof THREE.Mesh) object.geometry = object.geometry.clone();
        });
        deckTemplates.set(piece.modelUrl, template);
        scene.add(template);
        extractRoadSurface(template, piece);
      }
      const root = template.clone(true);
      placeCityPiece(root, block, city.cellSize, profile);
      add(scene, root, 'ground');
    }
    for (const template of deckTemplates.values()) template.removeFromParent();

    add(scene, createBendMarkings(bend), 'ground');
    add(scene, createBendDressing(bend), 'prop');
    for (const [x, z, scale, yaw] of [
      [-0.96, 2.45, 0.93, 0.6], [-1.57, 1.95, 1.22, 1.0], [-1.14, 1.45, 0.68, 0.2],
      [-2.44, 1.66, 0.92, 0.7], [-2.92, 2.27, 1.18, 0.9], [-3.23, 1.45, 0.72, 0.3],
      [-4.8, 1.4, 0.9, 0.8], [-3.9, -1.32, 0.94, 1.3], [-3.44, -1.68, 0.7, 0.2],
      [-2.48, -1.51, 1.16, 0.7], [-1.63, -1.36, 0.98, 1.2], [-0.88, -1.32, 1.1, 0.5],
      [-0.33, -1.17, 0.79, 0.8], [0.22, -1.47, 1.17, 1.1], [1.15, -1.41, 0.88, 0.3],
      [2.03, -0.66, 1.12, 0.9], [1.86, 0.43, 0.72, 0.3], [2.33, 1.17, 1.12, 0.6],
    ] as const) {
      const pine = createBendPine(x * 3.4 + z * 2.1);
      pine.position.set(x, profile.terrainOffset(x, z), z);
      pine.scale.setScalar(scale);
      pine.rotation.y = yaw;
      add(scene, pine, 'foliage');
    }
    car(scene, 0, at, 0.17, false, pitch);

    // Orient the cutting toward the shared sun while preserving all relative camera positions.
    const set = new THREE.Group();
    for (const object of [...scene.children]) {
      if (!lighting.has(object)) set.add(object);
    }
    const yaw = Math.PI * 0.68;
    set.rotation.y = yaw;
    scene.add(set);
    const axis = new THREE.Vector3(0, 1, 0);
    for (const { camera } of specimens[specimens.length - 1]!.views) {
      camera.position.applyAxisAngle(axis, yaw);
      camera.rotateOnWorldAxis(axis, yaw);
      camera.updateMatrixWorld();
    }
  }

  try {
    const failed = loads.find((load) => load.status === 'rejected');
    if (failed) throw failed.reason;

    for (const id of Object.keys(cityRoads) as (keyof typeof cityRoads)[]) {
      const size = id === 'single-road' ? undefined : id === 'road-bend' ? 1 : 2;
      const span = size ?? 1;
      const title = !size ? 'Straight' : size === 1 ? '90° corner' : 'Sweeping corner';
      const description = size
        ? `${size === 1 ? 'One tile' : '2 × 2 tiles'} · ${(span - 0.5) * 16} m centreline radius. The mixed edge keeps the outer pavement and puts grass inside the turn.`
        : 'The same 12.8 m road with raised 1.6 m pavement or a 40 cm gravel shoulder meeting the grass.';
      // Frame the arc itself, which leaves more of the outer corner empty
      // on the tight bend than on the sweeping bend.
      const offset = size === 1 ? 0.13 : 0.08;
      const scene = specimen(id, `City Kit Roads · ${title}`, description, 1.2 * span,
        size ? orthographic(1.13 * span, [1.05 - offset, 1.5, 1.8 + offset], [-offset, 0.01, offset])
          : orthographic(1.13, [1.05, 1.5, 1.8], [0, 0.01, 0]),
        orthographic(1.12 * span, [0, 2, 0], [0, 0, 0]),
        size ? perspective(50, [-span / 2 - 0.46, 0.14, 0.5 - span / 2], [0, 0.035, 0.2 - span / 2 * 0.5])
          : perspective(42, [0.96, 0.14, 0], [0, 0.035, 0]));
      const roads = roadEdgeStudies(templates.get(cityRoads[id])!, size);
      specimens[specimens.length - 1]!.variants = roads;
      scene.getObjectByName('graphic-ground')!.position.y = meadowHeight;
      for (const road of roads) add(scene, road, 'ground');
    }

    const street = specimen('connected-street', 'City Kit Roads · Connected streets',
      'Follow the gravel loop into town. Both approaches widen into pavement. The zebra crossing sits just west of the four-way junction.',
      6.5,
      orthographic(7.1, [1.6, 8, 6], [0, 0, 0]),
      orthographic(6.6, [0, 9, 0], [0, 0, 0]),
      perspective(43, [-3.45, 0.53, 2.64], [-1.95, 0.01, 2.12]),
      perspective(46, [-0.38, 0.39, 0.16], [1.36, 0.01, 0]),
      perspective(52, [-5, 0.2, 0.52], [-4.62, 0.03, -1.47]));
    street.getObjectByName('graphic-ground')!.position.y = meadowHeight;
    add(street, connectedStreet({
      straight: templates.get(cityRoads['single-road'])!,
      bend: templates.get(cityRoads['road-bend'])!,
      curve: templates.get(cityRoads['road-curve'])!,
      tee: templates.get(streetAssets.tee)!,
      crossroads: templates.get(streetAssets.crossroads)!,
      crossing: templates.get(streetAssets.crossing)!,
    }), 'ground');

    for (const id of ['mountain-road', 'pass-furniture']) {
      const furnished = id === 'pass-furniture';
      const mountain = specimen(id, furnished ? 'City Kit Roads · Street furniture' : 'City Kit Roads · Mountain pass',
        furnished ? 'Follow the chevrons around the cut. Curved lamps mark the climb and a low barrier follows the valley edge.' :
        'Climb 8 m to the level bend. The inside drops to the valley floor. On the outside, exposed rock gives way to a retaining wall.',
        7,
        orthographic(5.8, [-7, 5, 7], [-0.38, 0.36, 0.38]),
        orthographic(10, [-1.5, 10, 1.5], [-1.5, 0, 1.5]),
        perspective(48, [-4.7, 0.21, -0.33], [-1, 0.61, -0.5]),
        perspective(57, [-1.26, 0.69, -0.34], [0.38, 0.62, 0.36]),
        perspective(49, [0.38, 0.71, 0.65], [0.46, 0.29, 3.36]),
        perspective(57, [0.66, 0.69, 1.26], [-0.36, 0.62, -0.38]));
      mountain.getObjectByName('graphic-ground')!.position.y = meadowHeight;
      const pass = mountainRoad(templates.get(cityRoads['single-road'])!, templates.get(slopeAsset)!,
        templates.get(cityRoads['road-curve'])!);
      add(mountain, pass, 'ground');
      pass.add(mountainBank(duskStyle.groundMaterial));
      if (furnished) {
        const { fixtures, rails } = passFurniture({
          lamp: templates.get(furnitureAssets.lamp)!,
          rail: templates.get(furnitureAssets.rail)!,
          arc: templates.get(furnitureAssets.arc)!,
          end: templates.get(furnitureAssets.end)!,
        });
        duskStyle.style(fixtures, 'prop');
        // The narrow barrier shadow breaks into stripes at the bench's shadow resolution.
        for (const rail of rails) rail.traverse(part => { part.castShadow = false; });
        pass.add(fixtures, passSigns());
      }
      // Face both grades toward the low sun so the road stays in the same cel band.
      pass.rotation.y = Math.PI / 2;
      for (const { camera } of specimens[specimens.length - 1]!.views) {
        camera.applyMatrix4(new THREE.Matrix4().makeRotationY(pass.rotation.y));
      }
    }

    const approach: Point = [-0.18, 0.01, 0.18];
    const pose = getFollowCameraPose(createFollowCameraState({ heading: 0 }),
      { x: approach[0], z: approach[2] }, approach[1]);
    const driver = perspective(pose.fov, [pose.position.x, pose.position.y, pose.position.z],
      [pose.target.x, pose.target.y, pose.target.z], approach);
    const market = specimen('market-corner', 'Paper Harbor · Market Corner',
      'Three buildings from the game’s generator share a paved corner. Use the Sports Car for scale or switch to Driver for the race camera.',
      4,
      orthographic(3.36, [3, 3.8, 3.7], [-0.93, 0.48, -0.93]),
      driver,
      perspective(51, [0.75, 0.18, 0.7], [-1.03, 0.68, -0.91]),
      perspective(52, [1.38, 0.18, -0.17], [-1.05, 0.6, -0.69]),
      orthographic(4.05, [-1, 6, -1], [-1, 0, -1]));
    const marketLighting = new Set(market.children);
    add(market, marketRoads(templates.get(cityRoads['single-road'])!,
      templates.get(streetAssets.crossroads)!, templates.get(streetAssets.crossing)!), 'ground');
    for (const house of marketBuildings()) {
      market.add(house);
      styleProceduralBuilding(house, duskStyle);
    }
    nature(market, 'tree-detailed-fall', [-2.71, 0.02, -0.83], 0.55);
    nature(market, 'tree-oak-fall', [-0.9, 0.02, -2.65], 0.65);
    nature(market, 'tree-fat-fall', [-1.89, 0.02, -1.99], 0.84);
    nature(market, 'tree-fat-fall', [-3.24, meadowHeight, -0.84], 0.87);
    nature(market, 'tree-detailed-fall', [-0.86, meadowHeight, -3.2], 0.66);
    nature(market, 'tree-oak-fall', [0.79, meadowHeight, -2.25], 0.82);
    nature(market, 'tree-detailed-fall', [-2.32, meadowHeight, 0.82], 0.74);
    car(market, 0, approach, 0, false);
    // Place the block across the sun so the façades cast shadows onto the street.
    const block = new THREE.Group();
    for (const child of [...market.children]) if (!marketLighting.has(child)) block.add(child);
    market.add(block);
    block.rotation.y = -Math.PI / 2;
    const turn = new THREE.Matrix4().makeRotationY(block.rotation.y);
    for (const { camera } of specimens[specimens.length - 1]!.views) {
      camera.updateMatrixWorld();
      camera.applyMatrix4(turn);
    }
    duskStyle.syncSceneBounds(market, new THREE.Vector3(0.9, 0.4, -0.9), 2.45);
    market.getObjectByName('graphic-ground')!.position.y = meadowHeight;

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

    // Keep the side profile filling its panel as the body dimensions change.
    const heroSpan = CAR_ARCHETYPES[DEFAULT_CAR].length * 1.17;
    const heroAim: Point = [0, CAR_ARCHETYPES[DEFAULT_CAR].height * 0.45, 0];
    const hero = specimen('hero-car', 'Hero Sports Car',
      `The ${CAR_PAINTS[DEFAULT_CAR][0].name} Sports Car from three-quarter rear (left) and side (right). Check the folded panels, dark glass and tire-contact shadow.`,
      0.65,
      orthographic(heroSpan, [0.38, 0.235, 0.48], heroAim),
      orthographic(heroSpan, [0.57, 0.245, 0], heroAim));
    car(hero, 0, [0, 0, 0], 0, false);

    const contrast = specimen('car-on-road', 'Cars on Road: Scale & Contrast',
      `Sports Cars in ${CAR_PAINTS.sports[0].name.toLowerCase()} and ${CAR_PAINTS.sports[1].name.toLowerCase()} on indigo-slate pavement. The cars, lane and curbs are all at native game scale.`,
      1.8, orthographic(1.32, [0.87, 0.97, 1.41], [0, 0.21, 0]));
    for (let z = -1; z <= 1; z++) tile(contrast, 'pavement-road', 0, z);
    add(contrast, createRoadDashes(-1.3, 1.3), 'ground');
    car(contrast, 0, [0.125, ROAD_SURFACE_Y, 0.24]);
    car(contrast, 1, [-0.125, ROAD_SURFACE_Y, -0.25]);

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
        building(canyon, side * 0.86, z, -side * Math.PI / 2, (z + 4 + side + 1) % 4, lawn);
      }
    }
    add(canyon, createRoadDashes(-0.35, 2.2), 'ground');
    add(canyon, createRoadDashes(-3.2, -1.65), 'ground');

    const foliage = specimen('foliage-ab', 'Foliage A/B',
      'Left: Nature Kit autumn oak, broadleaf and boulder. Right: Road Block Kit 2.0 broadleaf (tree), pine (tree-pine) and grey rock cluster (rocks-grey). Both sit on Road Block Kit turf.',
      2.15, orthographic(1.88, [0, 1.45, 2.8], [0, 0.43, 0]));
    for (const x of [-0.62, 0.62]) tile(foliage, 'terrain-grass', x, 0);
    nature(foliage, 'tree-oak-fall', [-0.82, lawn, -0.12], 0.73);
    nature(foliage, 'tree-detailed-fall', [-0.42, lawn, 0.01], 0.54);
    nature(foliage, 'stone-large-a', [-0.62, lawn, 0.31], 0.3);
    prop(foliage, { modelUrl: ROAD_BLOCK_FOLIAGE.tree }, [0.42, lawn, -0.12], 0.83, 0, 'foliage');
    prop(foliage, { modelUrl: ROAD_BLOCK_FOLIAGE['tree-pine'] }, [0.82, lawn, 0.01], 0.65, 0, 'foliage');
    prop(foliage, { modelUrl: ROAD_BLOCK_FOLIAGE['rocks-grey'] }, [0.62, lawn, 0.31], 0.3, 0, 'prop');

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
      'Dusk calibration: generated roofs and façades around a continuous road loop on the one-unit grid.',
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
        if ((x === -1 && z < 1) || (x === 1 && z === 1)) {
          const piece = z === -1 ? 'building-corner-house' : z === 0 ? 'building-rowhouse' : 'building-shopfront';
          generatedBuilding(overview, x, z, x > 0 ? Math.PI : -Math.PI / 2, piece, lawn);
        } else nature(overview, z === 0 ? 'tree-oak-fall' : 'tree-fat-fall', [x, lawn, z], 0.69);
      }
    }
    car(overview, 0, [0.12, ROAD_SURFACE_Y, 0.94]);
    car(overview, 1, [1.88, ROAD_SURFACE_Y, -0.76], Math.PI);

    const chaseCar: Point = [0.065, ROAD_SURFACE_Y, 0.82];
    const chase = specimen('low-chase', 'Low Chase Reference',
      'Dusk calibration: a low static camera behind the paper car, looking past generated façades toward the layered sunset horizon.',
      7.4, perspective(47, [0.04, 0.405, 1.48], [0, 0.475, -6], chaseCar));
    const chaseBuildings = ['building-shopfront', 'building-corner-house', 'building-cottage', 'building-rowhouse'] as const;
    for (let z = -9; z <= 2; z++) {
      tile(chase, z === -2 || z === -6 ? 'pavement-road-pedestrian' : 'pavement-road', 0, z);
      if (z > 0 || z < -7) continue;
      for (const side of [-1, 1]) {
        tile(chase, 'terrain-grass', side, z);
        if ((z === -2 && side === -1) || (z === -5 && side === 1)) {
          nature(chase, 'tree-oak-fall', [side * 0.73, lawn, z], 0.64);
        } else {
          generatedBuilding(chase, side, z, side * Math.PI / 2, chaseBuildings[(z + 9 + side) % 4]!, lawn);
        }
      }
    }
    add(chase, createRoadDashes(-1.35, 1.8), 'ground');
    add(chase, createRoadDashes(-5.35, -2.65), 'ground');
    add(chase, createRoadDashes(-8.8, -6.65), 'ground');
    add(chase, createRacingCurbs(-8.8, 1.8), 'ground');
    car(chase, 0, chaseCar, 0.09);
    racing(chase, 'overhead-lights', [0, CURB_SURFACE_Y, -4.5], 0.6);
    // Subtle crimson anime glow halo on the start-light gantry facing the racer.
    const gantryGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: createGlowTexture('rgba(255,80,96,0.92)', 'rgba(255,34,64,0.28)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    gantryGlow.position.set(0, CURB_SURFACE_Y + 0.44, -4.42);
    gantryGlow.scale.set(0.42, 0.20, 1);
    chase.add(gantryGlow);
    terrainBend();
    return { specimens, resourceRoots: resourceRoots() };
  } catch (error) {
    disposeObject3DResources(resourceRoots());
    throw error;
  }
}
