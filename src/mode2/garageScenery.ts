import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { worldUnits } from '../city/scale.js';
import type { GraphicStyle } from '../render/graphicStyle.js';
import { resolveAssetUrl } from '../stage/assets.js';
import { NATURE_KIT_CATALOG, normalizeNatureKitMaterials } from '../stage/kenneyKits.js';

// The City Kit straight runs along X. Its pavement is raised above this deck.
export const GARAGE_ROAD_Y = 0.01;
export const GARAGE_LANE_Z = 0.18;
const vergeY = 0.008;
const nature = NATURE_KIT_CATALOG;

export async function loadGarageScenery(owned: THREE.Object3D) {
  const loader = new GLTFLoader();
  const load = async (path: string) => {
    const { scene } = await loader.loadAsync(resolveAssetUrl(path));
    owned.add(scene);
    return scene;
  };
  const results = await Promise.allSettled([
    load('assets/kenney/city-kit-roads/road-straight.glb'),
    load(nature['tree-oak-fall'].modelUrl),
    load(nature['stone-large-a'].modelUrl),
  ]);
  return results.map(result => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  }) as [THREE.Group, THREE.Group, THREE.Group];
}

function meadowHeight(x: number, z: number) {
  const setback = Math.max(0, -z - 0.53);
  const bank = 0.23 * (1 - Math.exp(-setback * 0.9));
  return vergeY - 0.002 + bank * (0.72 + Math.sin(x * 1.38) * 0.27 + Math.cos(x * 2.91 + z) * 0.15);
}

export function dressGarageScenery(scene: THREE.Scene, style: GraphicStyle, assets: Awaited<ReturnType<typeof loadGarageScenery>>) {
  const [straight, oak, rock] = assets;
  normalizeNatureKitMaterials(oak);
  normalizeNatureKitMaterials(rock);
  for (let x = -6; x <= 8; x++) {
    const tile = straight.clone(true);
    tile.position.x = x;
    scene.add(tile);
    style.style(tile, 'ground');
  }
  scene.getObjectByName('graphic-ground')!.position.y = vergeY;

  const bankGeometry = new THREE.PlaneGeometry(18, 8, 54, 28).rotateX(-Math.PI / 2).translate(1, 0, -4.5);
  const positions = bankGeometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    positions.setY(i, meadowHeight(positions.getX(i), positions.getZ(i)));
  }
  bankGeometry.computeVertexNormals();
  const bank = new THREE.Mesh(bankGeometry, style.groundMaterial);
  bank.receiveShadow = true;
  scene.add(bank);

  const metal = new THREE.MeshStandardMaterial({ color: 0x8c99a1 });
  const hardware = new THREE.MeshStandardMaterial({ color: 0x4c5966 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xe9a550, emissive: 0xe59a50, emissiveIntensity: 0.45 });
  const guardrail = new THREE.Group();
  const railStart = -3.2;
  const railEnd = 6.8;
  const railZ = -0.56;
  // Two corrugations and a recessed web give the steel its W profile at street height.
  for (const [y, z, thickness] of [[0.065, 0, 0.012], [0.092, 0, 0.012], [0.079, -0.009, 0.01]] as const) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(railEnd - railStart, 0.016, thickness), metal);
    rail.position.set((railEnd + railStart) / 2, y + vergeY, railZ + z);
    guardrail.add(rail);
  }
  const postGeometry = new THREE.BoxGeometry(0.022, 0.097, 0.022);
  const reflectorGeometry = new THREE.BoxGeometry(0.026, 0.014, 0.004);
  for (let x = railStart + 0.08; x < railEnd; x += 0.38) {
    const post = new THREE.Mesh(postGeometry, hardware);
    post.position.set(x, meadowHeight(x, railZ) + 0.045, railZ - 0.015);
    const reflector = new THREE.Mesh(reflectorGeometry, amber);
    reflector.position.set(x, vergeY + 0.091, railZ + 0.008);
    guardrail.add(post, reflector);
  }
  scene.add(guardrail);
  style.style(guardrail, 'prop');

  const pine = new THREE.Group();
  const bark = new THREE.MeshStandardMaterial({ color: 0x504550 });
  const needles = new THREE.MeshStandardMaterial({ color: 0x315347, flatShading: true });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.036, 0.54, 6), bark);
  trunk.position.y = 0.27;
  pine.add(trunk);
  for (const [radius, height, y, angle] of [[0.21, 0.36, 0.38, 0], [0.168, 0.35, 0.55, 0.3], [0.103, 0.29, 0.72, 0.5]] as const) {
    const tier = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 7), needles);
    tier.position.y = y;
    tier.rotation.y = angle;
    pine.add(tier);
  }

  function plant(template: THREE.Group, x: number, z: number, scale: number, yaw: number, role: 'foliage' | 'prop') {
    const placement = new THREE.Group();
    const instance = template.clone(true);
    const base = new THREE.Box3().setFromObject(instance).min.y;
    instance.position.y -= base;
    placement.add(instance);
    placement.position.set(x, meadowHeight(x, z) - (role === 'prop' ? 0.021 : 0), z);
    placement.scale.setScalar(scale);
    placement.rotation.y = yaw;
    scene.add(placement);
    style.style(placement, role);
  }
  for (const [x, z, scale] of [[-1.9, -1.27, 0.49], [-1.4, -1.69, 0.44], [1.73, -1.55, 0.54], [2.6, -1.04, 0.55], [3.05, -1.37, 0.48]] as const) {
    plant(oak, x, z, scale, x, 'foliage');
  }
  for (let i = 0; i < 36; i++) {
    const row = Math.floor(i / 12);
    const x = (i % 12) * 0.7 - 4.1 + Math.sin(i * 42.6) * 0.33;
    const z = -2.85 - row * 0.9 + Math.cos(i * 5.3) * 0.26;
    plant(pine, x, z, 0.53 + 0.18 * Math.cos(i * 40.1), i, 'foliage');
  }
  for (const [x, z, scale] of [[-1.18, -0.77, 0.26], [-0.8, -0.88, 0.18], [0.29, -0.97, 0.17], [0.51, -0.84, 0.27], [1.32, -0.84, 0.23], [3.5, -0.83, 0.32]] as const) {
    plant(rock, x, z, scale, x * 6, 'prop');
  }
  // Small scattered leaves hug the foot of the curb. Keep the hero lane clean.
  const leaves = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(worldUnits(0.16), worldUnits(0.075)).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0xffffff }),
    80,
  );
  const leaf = new THREE.Object3D();
  const leafColors = [new THREE.Color(0xbf7145), new THREE.Color(0x8c4537), new THREE.Color(0xe4a454)];
  for (let i = 0; i < leaves.count; i++) {
    leaf.position.set(Math.sin(i * 7.12) * 2.1, GARAGE_ROAD_Y + 0.0005, (i % 3 ? -1 : 1) * (0.31 + 0.08 * Math.abs(Math.cos(i * 1.9))));
    leaf.rotation.y = i * 0.93;
    leaf.updateMatrix();
    leaves.setMatrixAt(i, leaf.matrix);
    leaves.setColorAt(i, leafColors[i % leafColors.length]!);
  }
  leaves.receiveShadow = true;
  scene.add(leaves);
}
