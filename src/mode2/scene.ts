import { loadPiece } from '../stage/loadPiece.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  generateBuildingDescriptor,
  getGridBounds,
  getRoadBlockPiece,
  listCityMarkers,
  type PlacedRoadBlock,
  type RoadBlockPieceId,
} from '../city/index.js';
import { isLargeBend } from '../city/elevation.js';
import { includeGroundFootprints } from '../city/footprints.js';
import {
  autumnFoliageOutsidePaint,
  createKenneyEdgeMaterial,
  loadAutumnFoliageTemplates,
  planAutumnFoliagePlacements,
  populateAutumnFoliageGroup,
} from '../render/autumnScenery.js';
import { createBridgeStructure } from '../render/bridgeStructure.js';
import { createCityTerrain } from '../render/cityTerrain.js';
import { extractRoadSurface } from '../render/roadSurface.js';
import { disposeObject3DResources } from '../render/dispose.js';
import {
  computeGridSceneBounds,
  createGraphicStyle,
  getPieceGraphicRole,
  type GraphicStyle,
} from '../render/graphicStyle.js';
import { createProceduralBuilding, styleProceduralBuilding } from '../render/proceduralBuilding.js';
import { createPaintedScenery, stylePaintedScenery, disposePaintedScenery } from '../render/paintedScenery.js';
import { loadWoodlandTemplates, type WoodlandTemplates } from '../render/paintedWoodland.js';
import { woodlandAsset } from '../city/woodland.js';
import { resolveAssetUrl } from '../stage/assets.js';
import type { NatureAssetId } from '../stage/kenneyKits.js';
import { createMarkerRoadQuery, createRaceMarker3D, isStartUnderBridge, type RaceMarker3DEntry } from '../stage/markers3d.js';
import {
  placeCityPiece,
  prepareLoadedPieceModel,
} from '../stage/pieceRendering.js';
import { getCarRig } from './carRig.js';
import type { RaceCourse } from './race.js';

export { createCarModel } from './carModel.js';

export const CAR_COLORS = [0xe84535, 0x3067da] as const;

interface CheckpointCue {
  readonly paint: THREE.MeshBasicMaterial;
  readonly occludedAccent: THREE.Mesh;
}

export interface RaceScenery {
  /** Scene-owned cues keyed by one-based checkpoint order. */
  readonly checkpointCues: ReadonlyMap<number, CheckpointCue>;
}

/** A static occluder and its cached world-space bounds and surface meshes. */
export interface RaceBuildingOccluder {
  readonly root: THREE.Object3D;
  readonly bounds: THREE.Box3;
  readonly surfaces: readonly THREE.Mesh[];
}

const ACTIVE_CHECKPOINT_COLOR = 0xd7ff44;

function createCheckpointCue(surface: NonNullable<RaceMarker3DEntry['checkpointAccent']>): CheckpointCue {
  // Use this pane's actual depth buffer after cutaways, so remaining scenery
  // (not just buildings) can occlude the checkpoint.
  const material = new THREE.MeshBasicMaterial({
    color: ACTIVE_CHECKPOINT_COLOR,
    transparent: true,
    opacity: 0.8,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
  });
  // At grazing angles a ground diamond collapses to a thin stripe. Lift only
  // the far half to retain height on screen without dropping below the paint
  // plane, where the road or the glyph's own ivory core could mask it.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec3 toCamera = cameraPosition - modelMatrix[3].xyz;
      float horizontalDistance = max(length(toCamera.xz), 0.0001);
      float lift = 1.0 - smoothstep(0.08, 0.45, abs(toCamera.y) / horizontalDistance);
      vec3 offset = mat3(modelMatrix) * position;
      transformed.y += lift * max(0.0, -dot(offset.xz, toCamera.xz) / horizontalDistance);
    `);
  };
  const occludedAccent = new THREE.Mesh(surface.geometry, material);
  occludedAccent.name = 'checkpoint-occluded-accent';
  occludedAccent.position.y = 0.004;
  occludedAccent.scale.set(0.8, 1, 0.8);
  occludedAccent.visible = false;
  occludedAccent.frustumCulled = false; // The vertex lift is not in the geometry's bounds.
  occludedAccent.renderOrder = 3; // After the shared technical creases.
  surface.add(occludedAccent);
  return { paint: surface.material, occludedAccent };
}

const raceSceneStyles = new WeakMap<THREE.Scene, GraphicStyle>();
const raceSceneMarkers = new WeakMap<THREE.Scene, RaceMarker3DEntry[]>();

export function populateRaceScenery(
  scene: THREE.Scene,
  course: RaceCourse,
  style?: GraphicStyle,
): RaceScenery {
  const { bounds, city } = course;
  const activeStyle = style ?? createGraphicStyle();
  const { center, radius } = computeGridSceneBounds(bounds, city.cellSize);
  activeStyle.setupScene(scene, radius);
  activeStyle.syncSceneBounds(scene, center, radius);
  raceSceneStyles.set(scene, activeStyle);

  const checkpointCues = new Map<number, CheckpointCue>();
  const markerEntries: RaceMarker3DEntry[] = [];
  raceSceneMarkers.set(scene, markerEntries);
  const roadAt = createMarkerRoadQuery(city.blocks);
  for (const marker of listCityMarkers(city.markers)) {
    const road = roadAt(marker);
    const entry = createRaceMarker3D(marker, road, city.cellSize,
      isStartUnderBridge(marker, road, city.cellSize, city.blocks));
    markerEntries.push(entry);
    scene.add(entry.object);
    if (marker.type === 'route-checkpoint' && entry.checkpointAccent !== null) {
      checkpointCues.set(marker.order, createCheckpointCue(entry.checkpointAccent));
    }
  }
  return { checkpointCues };
}

export function drawWithNextCheckpointAccent(
  { checkpointCues }: RaceScenery,
  checkpointsCleared: number,
  draw: () => void,
): void {
  const cue = checkpointCues.get(checkpointsCleared + 1);
  if (!cue) {
    draw();
    return;
  }
  const { paint, occludedAccent } = cue;
  const ordinaryColor = paint.color.clone();
  const ordinaryVisibility = occludedAccent.visible;
  paint.color.setHex(ACTIVE_CHECKPOINT_COLOR);
  occludedAccent.visible = true;
  try {
    draw();
  } finally {
    occludedAccent.visible = ordinaryVisibility;
    paint.color.copy(ordinaryColor);
  }
}

const carSilhouettes = new WeakMap<THREE.Object3D, { bounds: THREE.Box3; surfaces: THREE.Mesh[] }>();

// Cache the rest bounds with room for sprung-body travel. Actual raycasts still
// use the wheel and body transforms for this frame.
function getCarSilhouette(car: THREE.Object3D) {
  const cached = carSilhouettes.get(car);
  if (cached) return cached;
  const bounds = new THREE.Box3();
  const surfaces: THREE.Mesh[] = [];
  const inverse = car.matrixWorld.clone().invert();
  const meshTransform = new THREE.Matrix4();
  const meshBounds = new THREE.Box3();
  car.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    surfaces.push(object);
    if (object.geometry.boundingBox === null) object.geometry.computeBoundingBox();
    meshTransform.multiplyMatrices(inverse, object.matrixWorld);
    bounds.union(meshBounds.copy(object.geometry.boundingBox!).applyMatrix4(meshTransform));
  });
  if (car instanceof THREE.Group && getCarRig(car)) bounds.expandByScalar(0.04);
  const silhouette = { bounds, surfaces };
  carSilhouettes.set(car, silhouette);
  return silhouette;
}

function isVisible(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

function isSurfaceHit(hit: THREE.Intersection): boolean {
  if (!(hit.object instanceof THREE.Mesh) || !isVisible(hit.object)) return false;
  const materials: THREE.Material | THREE.Material[] = hit.object.material;
  const material = Array.isArray(materials) ? materials[hit.face?.materialIndex ?? 0] : materials;
  return !!material?.visible && material.depthWrite && material.depthTest && material.colorWrite;
}

function inkHidesCar(surface: THREE.Mesh, raycaster: THREE.Raycaster, hits: THREE.Intersection[]): boolean {
  for (const hull of surface.children) {
    if (!(hull instanceof THREE.Mesh) || hull.name !== 'graphic-hull' ||
      !hull.visible || !hull.layers.test(raycaster.layers)) continue;
    const material = hull.material;
    if (!(material instanceof THREE.ShaderMaterial) || !material.visible || !material.colorWrite ||
      !(material.uniforms.uOutlineWidthPx?.value > 0)) continue;

    // The ink is opaque BackSide geometry even though it doesn't write depth.
    // From inside (or with the entry face clipped), the paint ray can miss the
    // exit face that ink still covers. Test the hull's real triangles, ignoring
    // only the shader's screen-space outline expansion, not treating bounds as solid.
    // Bypass the hull's no-op raycast only here; Builder picking stays unchanged.
    hits.length = 0;
    THREE.Mesh.prototype.raycast.call(hull, raycaster, hits);
    if (hits.some((hit) => hit.distance < raycaster.far)) return true;
  }
  return false;
}

const SILHOUETTE_SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9];

/** Draw one perspective pane synchronously after posing its camera and followed car model.
 * Compose with drawWithNextCheckpointAccent around the same renderer draw. Checkpoint
 * state is not an input to cutaway selection. The race sun's auto-updated
 * shadow pass must run in this scope on every pane, even when no root is
 * hidden in this pane (the previous pane may have hidden one).
 */
export function drawWithRaceBuildingCutaways(
  occluders: readonly RaceBuildingOccluder[],
  camera: THREE.PerspectiveCamera,
  followedCar: THREE.Object3D,
  draw: () => void,
): void {
  const hidden: THREE.Object3D[] = [];
  try {
    if (occluders.length && isVisible(followedCar)) {
      cutAwayInterveningBuildings(occluders, camera, followedCar, hidden);
    }
    draw();
  } finally {
    // Only roots that were visible were changed; children and shared materials are untouched.
    for (const root of hidden) root.visible = true;
  }
}

function cutAwayInterveningBuildings(
  occluders: readonly RaceBuildingOccluder[],
  camera: THREE.PerspectiveCamera,
  car: THREE.Object3D,
  hidden: THREE.Object3D[],
): void {
  camera.updateWorldMatrix(true, false);
  car.updateWorldMatrix(true, true);
  const { bounds: carBox, surfaces: carSurfaces } = getCarSilhouette(car);
  if (carBox.isEmpty()) return;
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const corridor = carBox.clone().applyMatrix4(car.matrixWorld).expandByPoint(eye);
  const candidates = occluders.filter(({ root, bounds }) => bounds.intersectsBox(corridor) && isVisible(root));
  if (!candidates.length) return;

  // Project the car's oriented bounds into this pane. The bounds only select rays;
  // require triangle hits on BOTH the car and building, not just overlapping boxes.
  const modelView = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, car.matrixWorld);
  const projected = new THREE.Box2();
  const point = new THREE.Vector3();
  const ndc = new THREE.Vector2();
  let furthestDepth = 0;
  for (const x of [carBox.min.x, carBox.max.x]) {
    for (const y of [carBox.min.y, carBox.max.y]) {
      for (const z of [carBox.min.z, carBox.max.z]) {
        point.set(x, y, z).applyMatrix4(modelView);
        furthestDepth = Math.max(furthestDepth, -point.z);
        point.z = Math.min(point.z, -camera.near);
        point.applyMatrix4(camera.projectionMatrix);
        projected.expandByPoint(ndc.set(point.x, point.y));
      }
    }
  }
  projected.min.max(ndc.set(-1, -1));
  projected.max.min(ndc.set(1, 1));
  if (furthestDepth < camera.near || projected.isEmpty()) return;

  const raycaster = new THREE.Raycaster();
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const hits: THREE.Intersection[] = [];
  raycaster.layers.mask = camera.layers.mask;
  const reachesBounds = (bounds: THREE.Box3): boolean =>
    bounds.containsPoint(eye) || (raycaster.ray.intersectBox(bounds, point) !== null && eye.distanceToSquared(point) < raycaster.far ** 2);

  for (const u of SILHOUETTE_SAMPLES) {
    for (const v of SILHOUETTE_SAMPLES) {
      ndc.set(THREE.MathUtils.lerp(projected.min.x, projected.max.x, u),
        THREE.MathUtils.lerp(projected.min.y, projected.max.y, v));
      raycaster.setFromCamera(ndc, camera);
      const forwardness = raycaster.ray.direction.dot(forward);
      raycaster.near = camera.near / forwardness;
      raycaster.far = Math.min(furthestDepth, camera.far) / forwardness;
      if (!candidates.some(({ root, bounds }) => root.visible && reachesBounds(bounds))) continue;
      hits.length = 0;
      raycaster.intersectObjects(carSurfaces, false, hits);
      const carHit = hits.find(isSurfaceHit);
      if (!carHit) continue;
      raycaster.far = carHit.distance;
      for (const { root, bounds, surfaces } of candidates) {
        if (!root.visible || !reachesBounds(bounds)) continue;
        for (const surface of surfaces) {
          if (!isVisible(surface)) continue;
          hits.length = 0;
          raycaster.intersectObject(surface, false, hits);
          if (!hits.some((hit) => hit.distance < carHit.distance && isSurfaceHit(hit)) &&
            !inkHidesCar(surface, raycaster, hits)) continue;
          hidden.push(root);
          root.visible = false;
          if (hidden.length === candidates.length) return;
          break;
        }
      }
    }
  }
}

/** Attach loaded scenery and return static cutaway candidates. */
export async function loadRaceBlocks(
  scene: THREE.Scene,
  course: RaceCourse,
  assetBaseUrl: string,
  isAbandoned: () => boolean,
  style?: GraphicStyle,
): Promise<readonly RaceBuildingOccluder[]> {
  if (isAbandoned()) {
    return [];
  }

  const sceneStyle = style ?? raceSceneStyles.get(scene);
  const ownedStyle = sceneStyle ? undefined : createGraphicStyle();
  const activeStyle = sceneStyle ?? ownedStyle!;
  const loader = new GLTFLoader();
  const roadEdgeMaterial = createKenneyEdgeMaterial('road');
  const foliageEdgeMaterial = createKenneyEdgeMaterial('foliage');
  const blocksGroup = new THREE.Group();
  blocksGroup.name = 'city-blocks';

  const blocksByPiece = new Map<RoadBlockPieceId, PlacedRoadBlock[]>();
  for (const block of course.city.blocks) {
    const group = blocksByPiece.get(block.pieceId);
    if (group) group.push(block);
    else blocksByPiece.set(block.pieceId, [block]);
  }

  let failed = false;
  const shouldAbort = (): boolean => failed || isAbandoned();
  const loadedBlockRoots = new Set<THREE.Object3D>([blocksGroup]);
  const styledTemplates: Array<{
    role: ReturnType<typeof getPieceGraphicRole>;
    isBuilding: boolean;
    generated?: boolean;
    drivable?: boolean;
    instances: THREE.Object3D[];
  }> = [];

  let attached = false;
  let paintedScenery: THREE.Group | undefined;
  let woodlandTemplates: WoodlandTemplates | undefined;
  try {
    await Promise.all([...blocksByPiece].map(async ([id, blocks]) => {
      if (shouldAbort()) {
        return;
      }
      const piece = getRoadBlockPiece(id)!;
      const { generatedBuildingStyle } = piece;
      if (generatedBuildingStyle) {
        const instances = blocks.map((block) => {
          const descriptor = generateBuildingDescriptor(course.city.id, block, generatedBuildingStyle);
          const root = createProceduralBuilding(descriptor);
          loadedBlockRoots.add(root);
          placeCityPiece(root, block, course.city.cellSize, course.heightProfile);
          return root;
        });
        styledTemplates.push({ role: 'structure', isBuilding: true, generated: true, instances });
        return;
      }
      const url = resolveAssetUrl(piece.modelUrl, assetBaseUrl);
      let gltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>;
      try {
        gltf = await loadPiece(loader, id, url, assetBaseUrl);
      } catch (cause) {
        failed = true;
        throw new Error(`Could not load road piece ${piece.label}.`, { cause });
      }
      const model = gltf.scene;
      const pieceRoots = gltf.scenes?.length ? gltf.scenes : [model];
      if (shouldAbort()) {
        disposeObject3DResources(pieceRoots);
        return;
      }
      try {
        prepareLoadedPieceModel(model, piece, {
          resolvedModelUrl: url,
          assetBaseUrl,
          roadEdgeMaterial,
          foliageEdgeMaterial,
          enforceExternalTexture: false,
          skipLegacyEdges: true,
        });
        extractRoadSurface(model, piece);
        const instances: THREE.Object3D[] = [];
        const keepTemplate = isLargeBend(piece) && blocks.some(block => block.slope);
        for (const [index, block] of blocks.entries()) {
          const instance = index === 0 && !keepTemplate ? model : model.clone(true);
          placeCityPiece(instance, block, course.city.cellSize, course.heightProfile);
          instances.push(instance);
        }
        styledTemplates.push({ role: getPieceGraphicRole(piece), isBuilding: piece.category === 'building',
          drivable: piece.drivable, instances });
        for (const root of pieceRoots) {
          loadedBlockRoots.add(root);
        }
      } catch (processingError) {
        failed = true;
        disposeObject3DResources(pieceRoots);
        throw processingError;
      }
    }));
    if (shouldAbort()) return [];

    const { city } = course;
    const originalBounds = includeGroundFootprints(getGridBounds([...city.blocks, ...(city.terrain ?? [])]), city.blocks);
    const outsidePaint = autumnFoliageOutsidePaint(city);
    const foliagePlacements = planAutumnFoliagePlacements(originalBounds, city.cellSize)
      .filter(({ x, z }) => outsidePaint(x, z));
    const neededFoliageIds = new Set(foliagePlacements.map((p) => p.assetId));
    const woodlandIds = new Set<NatureAssetId>();
    const solidWoodlandIds = new Set<NatureAssetId>();
    for (const { kind, variant, solid } of course.paintedScenery) {
      if (kind !== 'tree' && kind !== 'shrub' && kind !== 'rock') continue;
      const id = woodlandAsset(kind, variant);
      woodlandIds.add(id);
      if (solid) solidWoodlandIds.add(id);
    }
    const [foliageResult, woodlandResult] = await Promise.allSettled([
      loadAutumnFoliageTemplates({
        assetBaseUrl,
        assetIds: neededFoliageIds,
        edgeMaterial: null,
        castShadow: true,
        isAbandoned: shouldAbort,
      }),
      loadWoodlandTemplates(assetBaseUrl, activeStyle, shouldAbort, {
        assetIds: woodlandIds, requiredAssetIds: solidWoodlandIds,
      }),
    ]);
    // Take ownership of either successful load before propagating a sibling failure.
    if (foliageResult.status === 'fulfilled') {
      for (const root of foliageResult.value.templateRoots) loadedBlockRoots.add(root);
    }
    if (woodlandResult.status === 'fulfilled') woodlandTemplates = woodlandResult.value;
    if (woodlandResult.status === 'rejected') throw woodlandResult.reason;
    if (foliageResult.status === 'rejected') throw foliageResult.reason;
    if (shouldAbort()) return [];
    const loadedFoliage = foliageResult.value;

    // Wait for GLBs and foliage before styling so rejected siblings retain their
    // original materials. Cache building paint surfaces before adding noninteractive ink.
    const buildings: RaceBuildingOccluder[] = [];
    const terrainGroup = createCityTerrain(
      course.city, course.heightProfile, activeStyle.groundMaterial, activeStyle.pavementMaterial,
    );
    loadedBlockRoots.add(terrainGroup);
    const bridge = createBridgeStructure(course.city, course.heightProfile, activeStyle);
    loadedBlockRoots.add(bridge);
    bridge.traverse((root) => {
      if (root.name !== 'bridge-support' && root.name !== 'bridge-guardrail') return;
      const surfaces = root.children.filter((part): part is THREE.Mesh => part instanceof THREE.Mesh);
      buildings.push({ root, surfaces, bounds: new THREE.Box3().setFromObject(root) });
    });
    paintedScenery = createPaintedScenery(course.city, course.paintedScenery, woodlandTemplates);
    // The race scene owns the instantiated meshes after attachment.
    woodlandResult.value.releaseSources();
    for (const { root, surfaces } of stylePaintedScenery(paintedScenery, activeStyle)) {
      buildings.push({ root, surfaces, bounds: new THREE.Box3().setFromObject(root) });
    }
    const terrain: THREE.Object3D[] = [terrainGroup];
    for (const { role, isBuilding, generated, drivable, instances } of styledTemplates) {
      if (drivable) terrain.push(...instances);
      for (const root of instances) {
        blocksGroup.add(root);
        if (!isBuilding) {
          activeStyle.style(root, role);
          continue;
        }
        const surfaces = generated ? styleProceduralBuilding(root, activeStyle) : [];
        if (!generated) {
          root.traverse((object) => { if (object instanceof THREE.Mesh) surfaces.push(object); });
          activeStyle.style(root, role);
        }
        // Include ink in the static broadphase and initialize its world matrices
        // for the first pane, before any renderer draw can update them.
        buildings.push({ root, surfaces, bounds: new THREE.Box3().setFromObject(root) });
      }
    }
    for (const root of loadedFoliage.templateRoots) activeStyle.style(root, 'foliage');

    const foliageGroup = new THREE.Group();
    const placedFoliageCount = populateAutumnFoliageGroup(foliageGroup, foliagePlacements, loadedFoliage.templates);
    // Fit coverage for cars anywhere on the board and all static casters, excluding the sky and meadow.
    const { bounds: { minX, minZ, maxX, maxZ }, city: { cellSize } } = course;
    const track = new THREE.Box3(
      new THREE.Vector3((minX - 0.5) * cellSize, 0, (minZ - 0.5) * cellSize),
      new THREE.Vector3((maxX + 0.5) * cellSize, 0.5 * cellSize, (maxZ + 0.5) * cellSize),
    );
    for (const tree of foliageGroup.children) {
      tree.position.y += course.heightProfile.terrainOffset(tree.position.x, tree.position.z);
    }
    const casterBounds = [
      ...blocksGroup.children, ...terrainGroup.children, ...bridge.children, ...foliageGroup.children,
      ...paintedScenery.children,
    ]
      .map((root) => new THREE.Box3().setFromObject(root));
    activeStyle.fitStreetShadows(scene, [track, ...casterBounds]);

    blocksGroup.updateMatrixWorld(true);
    terrainGroup.updateMatrixWorld(true);
    for (const entry of raceSceneMarkers.get(scene) ?? []) entry.seatStructures(terrain);
    if (placedFoliageCount === 0) disposeObject3DResources(loadedFoliage.templateRoots);
    if (blocksGroup.children.length > 0) scene.add(blocksGroup);
    if (terrainGroup.children.length > 0) scene.add(terrainGroup);
    if (bridge.children.length > 0) scene.add(bridge);
    if (paintedScenery.children.length > 0) scene.add(paintedScenery);
    if (placedFoliageCount > 0) scene.add(foliageGroup);
    attached = true;
    return buildings;
  } finally {
    if (!attached) {
      failed = true;
      if (paintedScenery) disposePaintedScenery(paintedScenery);
      woodlandTemplates?.dispose();
      disposeObject3DResources(loadedBlockRoots, new Set([activeStyle.groundMaterial, activeStyle.pavementMaterial]));
      ownedStyle?.dispose();
    }
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
  }
}
