import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  getBlockAt,
  getRoadBlockPiece,
  listCityMarkers,
  type PlacedRaceMarker,
  type PlacedRoadBlock,
  type RoadBlockPieceId,
} from '../city/index.js';
import {
  applyAutumnSkyBackdrop,
  createAutumnGround,
  createAutumnSceneLighting,
  createKenneyEdgeMaterial,
  loadAutumnFoliageTemplates,
  planAutumnFoliagePlacements,
  populateAutumnFoliageGroup,
  syncAutumnSunLight,
} from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { resolveAssetUrl } from '../stage/assets.js';
import { createRaceMarker3D } from '../stage/markers3d.js';
import {
  getPiecePlacementTransform,
  prepareLoadedPieceModel,
} from '../stage/pieceRendering.js';
import type { RaceCourse } from './race.js';

export { createCarModel } from './carModel.js';

export const CAR_COLORS = [0xe84535, 0x3067da] as const;

function markerFlag(marker: PlacedRaceMarker): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const [color, label] = marker.type === 'route-checkpoint' ? ['#1844b5', String(marker.order)]
    : marker.type === 'start-finish' ? ['#a21c15', 'S/F'] : ['#14633a', '+ PIT'];
  ctx.beginPath();
  ctx.roundRect(4, 4, 120, 56, 14);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#fff5e3';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 36px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 34, 112);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const flag = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, depthWrite: false }));
  flag.scale.set(0.45, 0.225, 1);
  return flag;
}

export function populateRaceScenery(scene: THREE.Scene, course: RaceCourse): void {
  const { bounds, city } = course;
  applyAutumnSkyBackdrop(scene, { enableHorizonFog: true });

  const lighting = createAutumnSceneLighting({ castShadows: false, includeFillLight: false });
  syncAutumnSunLight(lighting.sunLight, bounds, city.cellSize);
  scene.add(lighting.hemisphereLight, lighting.sunLight, lighting.sunLight.target);
  if (lighting.fillLight) {
    scene.add(lighting.fillLight);
  }

  // Seamless plinth-free warm autumn meadow bridging road gaps and framing the city.
  scene.add(createAutumnGround(bounds, city.cellSize, { receiveShadow: false }));

  for (const marker of listCityMarkers(city.markers)) {
    const entry = createRaceMarker3D(marker, getBlockAt(city.blocks, marker), city.cellSize);
    const flag = markerFlag(marker);
    flag.position.set(entry.labelAnchor.x, entry.labelAnchor.y, entry.labelAnchor.z);
    scene.add(entry.object, flag);
  }
}

export async function loadRaceBlocks(
  scene: THREE.Scene,
  course: RaceCourse,
  assetBaseUrl: string,
  isAbandoned: () => boolean,
): Promise<void> {
  if (isAbandoned()) {
    return;
  }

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
  let styledRoadEdgeCount = 0;
  let styledBlockFoliageEdgeCount = 0;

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
        const prepared = prepareLoadedPieceModel(model, piece, {
          resolvedModelUrl: url,
          assetBaseUrl,
          roadEdgeMaterial,
          foliageEdgeMaterial,
          enforceExternalTexture: false,
        });
        if (prepared.edgeKind === 'foliage') {
          styledBlockFoliageEdgeCount += prepared.addedEdgeCount;
        } else {
          styledRoadEdgeCount += prepared.addedEdgeCount;
        }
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
          blocksGroup.add(instance);
        }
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
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
    throw error;
  }

  if (shouldAbort()) {
    disposeObject3DResources(loadedBlockRoots);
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
      edgeMaterial: foliageEdgeMaterial,
      castShadow: false,
      isAbandoned: shouldAbort,
    });
  } catch (error) {
    failed = true;
    disposeObject3DResources(loadedBlockRoots);
    roadEdgeMaterial.dispose();
    foliageEdgeMaterial.dispose();
    throw error;
  }

  if (shouldAbort()) {
    disposeObject3DResources(loadedBlockRoots);
    roadEdgeMaterial.dispose();
    disposeObject3DResources(loadedFoliage.templateRoots);
    foliageEdgeMaterial.dispose();
    return;
  }

  const blocksAdded = blocksGroup.children.length > 0;
  if (blocksAdded) {
    scene.add(blocksGroup);
  }
  if (!blocksAdded || styledRoadEdgeCount === 0) {
    roadEdgeMaterial.dispose();
  }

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
  if (placedFoliageCount === 0 && (!blocksAdded || styledBlockFoliageEdgeCount === 0)) {
    foliageEdgeMaterial.dispose();
  }
}
