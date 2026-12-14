import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  ROAD_SURFACE_Y,
  getBlockAt,
  getBlockWorldTransform,
  getRoadBlockPiece,
  listCityMarkers,
  type PlacedRaceMarker,
  type PlacedRoadBlock,
  type RoadBlockPieceId,
} from '../city/index.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { resolveAssetUrl } from '../stage/assets.js';
import { createRaceMarker3D } from '../stage/markers3d.js';
import type { RaceCourse } from './race.js';

export const CAR_COLORS = [0xe84535, 0x3067da] as const;

export function createCarModel(color: number): THREE.Group {
  const car = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color, roughness: 0.82 });
  const window = new THREE.MeshStandardMaterial({ color: 0xe9f1ef, roughness: 0.5 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x25231f, roughness: 0.88 });
  const wheels = new THREE.CylinderGeometry(0.033, 0.033, 0.027, 8);
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.061, 0.28), body);
  chassis.position.y = 0.048;
  car.add(chassis);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.123, 0.045, 0.119), window);
  cabin.position.set(0, 0.095, 0.025);
  car.add(cabin);
  for (const x of [-0.079, 0.079]) {
    for (const z of [-0.085, 0.085]) {
      const wheel = new THREE.Mesh(wheels, rubber);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.032, z);
      car.add(wheel);
    }
  }
  return car;
}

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
  scene.background = new THREE.Color(0xf3ece0);
  scene.add(new THREE.HemisphereLight(0xfff6df, 0x6e778f, 2.1));
  const key = new THREE.DirectionalLight(0xfff5e4, 2.0);
  key.position.set(-5, 9, 6);
  scene.add(key);
  const { bounds, city } = course;
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry((bounds.width + 0.7) * city.cellSize, 0.2, (bounds.depth + 0.7) * city.cellSize),
    new THREE.MeshStandardMaterial({ color: 0xcaa776, roughness: 0.94 }),
  );
  // The kraft board sits just below the road surface and bridges gaps between tiles.
  plinth.position.set(
    (bounds.minX + bounds.maxX) / 2 * city.cellSize,
    ROAD_SURFACE_Y - 0.128,
    (bounds.minZ + bounds.maxZ) / 2 * city.cellSize,
  );
  scene.add(plinth);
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
  const loader = new GLTFLoader();
  const blocksByPiece = new Map<RoadBlockPieceId, PlacedRoadBlock[]>();
  for (const block of course.city.blocks) {
    const group = blocksByPiece.get(block.pieceId);
    if (group) group.push(block);
    else blocksByPiece.set(block.pieceId, [block]);
  }
  await Promise.all([...blocksByPiece].map(async ([id, blocks]) => {
    const piece = getRoadBlockPiece(id)!;
    const url = resolveAssetUrl(piece.modelUrl, assetBaseUrl);
    let model: THREE.Group;
    try {
      model = (await loader.loadAsync(url)).scene;
    } catch (cause) {
      throw new Error(`Could not load road piece ${piece.label}.`, { cause });
    }
    if (isAbandoned()) {
      disposeObject3DResources([model]);
      return;
    }
    for (const [index, block] of blocks.entries()) {
      const instance = index === 0 ? model : model.clone(true);
      const { position, yawRadians, scale } = getBlockWorldTransform(block, course.city.cellSize);
      instance.position.set(position.x, position.y, position.z);
      instance.rotation.set(0, yawRadians, 0);
      instance.scale.setScalar(scale);
      scene.add(instance);
    }
  }));
}
