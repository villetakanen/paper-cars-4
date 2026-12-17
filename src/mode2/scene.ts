import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  getBlockAt,
  getRoadBlockPiece,
  listCityMarkers,
  type PlacedRoadBlock,
  type RoadBlockPieceId,
} from '../city/index.js';
import {
  createKenneyEdgeMaterial,
  loadAutumnFoliageTemplates,
  planAutumnFoliagePlacements,
  populateAutumnFoliageGroup,
} from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import {
  computeGridSceneBounds,
  createGraphicStyle,
  getPieceGraphicRole,
  type GraphicStyle,
} from '../render/graphicStyle.js';
import { resolveAssetUrl } from '../stage/assets.js';
import { createRaceMarker3D, type RaceMarker3DEntry } from '../stage/markers3d.js';
import {
  getPiecePlacementTransform,
  prepareLoadedPieceModel,
} from '../stage/pieceRendering.js';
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

const ACTIVE_CHECKPOINT_COLOR = 0xd7ff44;

function createCheckpointCue(surface: NonNullable<RaceMarker3DEntry['checkpointAccent']>): CheckpointCue {
  // Draw a smaller, translucent echo at the paint's location, and only where opaque
  // scene geometry is closer. The lift puts it just above the glyph's own ivory core.
  const material = new THREE.MeshBasicMaterial({
    color: ACTIVE_CHECKPOINT_COLOR,
    transparent: true,
    opacity: 0.8,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
  });
  const occludedAccent = new THREE.Mesh(surface.geometry, material);
  occludedAccent.name = 'checkpoint-occluded-accent';
  occludedAccent.position.y = 0.004;
  occludedAccent.scale.set(0.8, 1, 0.8);
  occludedAccent.visible = false;
  occludedAccent.renderOrder = 2;
  surface.add(occludedAccent);
  return { paint: surface.material, occludedAccent };
}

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

  const checkpointCues = new Map<number, CheckpointCue>();
  for (const marker of listCityMarkers(city.markers)) {
    const entry = createRaceMarker3D(marker, getBlockAt(city.blocks, marker), city.cellSize);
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
  paint.color.setHex(ACTIVE_CHECKPOINT_COLOR);
  occludedAccent.visible = true;
  try {
    draw();
  } finally {
    occludedAccent.visible = false;
    paint.color.copy(ordinaryColor);
  }
}

export async function loadRaceBlocks(
  scene: THREE.Scene,
  course: RaceCourse,
  assetBaseUrl: string,
  isAbandoned: () => boolean,
  style?: GraphicStyle,
): Promise<void> {
  if (isAbandoned()) {
    return;
  }

  const ownedStyle = style ? undefined : createGraphicStyle();
  const activeStyle = style ?? ownedStyle!;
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
  const styledTemplates: Array<{ template: THREE.Object3D; role: ReturnType<typeof getPieceGraphicRole>; instances: THREE.Object3D[] }> = [];

  try {
    await Promise.all([...blocksByPiece].map(async ([id, blocks]) => {
      if (shouldAbort()) {
        return;
      }
      const piece = getRoadBlockPiece(id)!;
      const url = resolveAssetUrl(piece.modelUrl, assetBaseUrl);
      let gltf: Awaited<ReturnType<GLTFLoader['loadAsync']>>;
      try {
        gltf = await loader.loadAsync(url);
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
        const instances: THREE.Object3D[] = [];
        for (const [index, block] of blocks.entries()) {
          const instance = index === 0 ? model : model.clone(true);
          const { position, yawRadians, scale } = getPiecePlacementTransform(
            block.pieceId,
            block,
            block.rotation,
            course.city.cellSize,
          );
          instance.position.set(position.x, position.y, position.z);
          instance.rotation.set(0, yawRadians, 0);
          instance.scale.setScalar(scale);
          instances.push(instance);
        }
        styledTemplates.push({ template: model, role: getPieceGraphicRole(piece), instances });
        for (const root of pieceRoots) {
          loadedBlockRoots.add(root);
        }
      } catch (processingError) {
        failed = true;
        disposeObject3DResources(pieceRoots);
        throw processingError;
      }
    }));
  } catch (error) {
    failed = true;
    disposeObject3DResources(loadedBlockRoots);
    ownedStyle?.dispose();
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
    throw error;
  }

  if (shouldAbort()) {
    disposeObject3DResources(loadedBlockRoots);
    ownedStyle?.dispose();
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
    return;
  }

  const foliagePlacements = planAutumnFoliagePlacements(course.bounds, course.city.cellSize);
  const neededFoliageIds = new Set(foliagePlacements.map((p) => p.assetId));
  let loadedFoliage: Awaited<ReturnType<typeof loadAutumnFoliageTemplates>>;
  try {
    loadedFoliage = await loadAutumnFoliageTemplates({
      assetBaseUrl,
      assetIds: neededFoliageIds,
      edgeMaterial: null,
      castShadow: true,
      isAbandoned: shouldAbort,
    });
  } catch (error) {
    failed = true;
    disposeObject3DResources(loadedBlockRoots);
    ownedStyle?.dispose();
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
    throw error;
  }

  if (shouldAbort()) {
    disposeObject3DResources(loadedBlockRoots);
    disposeObject3DResources(loadedFoliage.templateRoots);
    ownedStyle?.dispose();
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
    return;
  }

  // Apply shared graphic style only once all GLBs and foliage have loaded without abort/failure
  // so rejected siblings always retain and dispose their original materials cleanly.
  for (const { template, role, instances } of styledTemplates) {
    activeStyle.style(template, role);
    for (const instance of instances) {
      if (instance !== template) activeStyle.style(instance, role);
      blocksGroup.add(instance);
    }
  }
  for (const root of loadedFoliage.templateRoots) {
    activeStyle.style(root, 'foliage');
  }

  const blocksAdded = blocksGroup.children.length > 0;
  if (blocksAdded) {
    scene.add(blocksGroup);
  }
  roadEdgeMaterial.dispose();
  foliageEdgeMaterial.dispose();

  const foliageGroup = new THREE.Group();
  const placedFoliageCount = populateAutumnFoliageGroup(
    foliageGroup,
    foliagePlacements,
    loadedFoliage.templates,
  );
  if (placedFoliageCount > 0) {
    scene.add(foliageGroup);
  } else {
    disposeObject3DResources(loadedFoliage.templateRoots);
  }
}
