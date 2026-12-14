import * as THREE from 'three';
import {
  CURB_SURFACE_Y,
  GRID_CELL_SIZE,
  ROAD_SURFACE_Y,
  getPlacedBlockConnections,
  getRoadBlockPiece,
  gridCoordToWorldPosition,
  rotationToYawRadians,
  type PlacedRaceMarker,
  type PlacedRoadBlock,
  type WorldPoint3D,
} from '../city/index.js';

export interface RaceMarker3DEntry {
  readonly marker: PlacedRaceMarker;
  readonly object: THREE.Group;
  readonly worldPosition: WorldPoint3D;
  readonly labelAnchor: WorldPoint3D;
}

function computeRoadChannelYaw(underlyingBlock: PlacedRoadBlock | undefined): number {
  if (!underlyingBlock) {
    return 0;
  }
  const openings = getPlacedBlockConnections(underlyingBlock);
  const hasEastWest = openings.includes('east') || openings.includes('west');
  const hasNorthSouth = openings.includes('north') || openings.includes('south');
  if (hasEastWest && !hasNorthSouth) {
    return rotationToYawRadians(90);
  }
  return 0;
}

function buildStartFinishGroup(): { group: THREE.Group; labelOffsetY: number } {
  const group = new THREE.Group();

  const redMat = new THREE.MeshStandardMaterial({
    color: 0xd93829,
    roughness: 0.45,
    metalness: 0.08,
  });
  const darkCheckMat = new THREE.MeshStandardMaterial({
    color: 0x1c1917,
    roughness: 0.55,
    metalness: 0.05,
  });
  const lightCheckMat = new THREE.MeshStandardMaterial({
    color: 0xfafaf9,
    roughness: 0.45,
    metalness: 0.05,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.4,
    metalness: 0.15,
  });

  // Checkered road threshold line across asphalt (X spans [-0.24, +0.24] in unrotated N-S channel).
  const roadDeltaY = 0.008;
  const tileCount = 6;
  const stripWidth = 0.46;
  const tileWidth = stripWidth / tileCount;
  const tileGeo = new THREE.BoxGeometry(tileWidth, 0.012, 0.075);

  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < tileCount; col += 1) {
      const mat = (row + col) % 2 === 0 ? lightCheckMat : darkCheckMat;
      const cellMesh = new THREE.Mesh(tileGeo, mat);
      cellMesh.position.set(
        -stripWidth / 2 + tileWidth * (col + 0.5),
        roadDeltaY,
        (row - 0.5) * 0.075,
      );
      cellMesh.receiveShadow = true;
      group.add(cellMesh);
    }
  }

  // Twin gantry posts resting on the sidewalk curbs (CURB_SURFACE_Y - ROAD_SURFACE_Y).
  const curbOffset = CURB_SURFACE_Y - ROAD_SURFACE_Y;
  const postHeight = 0.36;
  const postGeo = new THREE.CylinderGeometry(0.032, 0.038, postHeight, 12);
  const footGeo = new THREE.CylinderGeometry(0.055, 0.06, 0.025, 12);

  for (const side of [-1, 1] as const) {
    const postX = side * 0.29;
    const foot = new THREE.Mesh(footGeo, goldMat);
    foot.position.set(postX, curbOffset + 0.0125, 0);
    foot.castShadow = true;
    foot.receiveShadow = true;
    group.add(foot);

    const post = new THREE.Mesh(postGeo, redMat);
    post.position.set(postX, curbOffset + postHeight / 2, 0);
    post.castShadow = true;
    group.add(post);
  }

  // Overhead Start / Finish banner beam with checkered cells.
  const beamY = curbOffset + postHeight + 0.04;
  const beamFrame = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.095, 0.055), redMat);
  beamFrame.position.set(0, beamY, 0);
  beamFrame.castShadow = true;
  group.add(beamFrame);

  const bannerCells = 6;
  const bannerWidth = 0.56;
  const cellW = bannerWidth / bannerCells;
  const bannerCellGeo = new THREE.BoxGeometry(cellW, 0.062, 0.064);
  for (let i = 0; i < bannerCells; i += 1) {
    const cell = new THREE.Mesh(bannerCellGeo, i % 2 === 0 ? lightCheckMat : darkCheckMat);
    cell.position.set(-bannerWidth / 2 + cellW * (i + 0.5), beamY, 0);
    group.add(cell);
  }

  return { group, labelOffsetY: beamY + 0.13 };
}

function buildRouteCheckpointGroup(): { group: THREE.Group; labelOffsetY: number } {
  const group = new THREE.Group();

  const blueMat = new THREE.MeshStandardMaterial({
    color: 0x1d6fdc,
    roughness: 0.38,
    metalness: 0.1,
  });
  const skyMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.35,
    roughness: 0.32,
    metalness: 0.08,
  });
  const whiteMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.45,
    metalness: 0.05,
  });

  // Circular checkpoint ring & inner disc flat on the road asphalt.
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.215, 28), blueMat);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.008;
  group.add(outerRing);

  const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.135, 28), skyMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.009;
  group.add(innerRing);

  // Twin side pylons on the curbs so the checkpoint gate reads clearly in 3D profile.
  const curbOffset = CURB_SURFACE_Y - ROAD_SURFACE_Y;
  const pylonHeight = 0.26;
  const pylonGeo = new THREE.CylinderGeometry(0.026, 0.036, pylonHeight, 12);
  const bandGeo = new THREE.CylinderGeometry(0.031, 0.033, 0.045, 12);
  const capGeo = new THREE.SphereGeometry(0.038, 12, 10);

  for (const side of [-1, 1] as const) {
    const pylonX = side * 0.285;
    const pylon = new THREE.Mesh(pylonGeo, blueMat);
    pylon.position.set(pylonX, curbOffset + pylonHeight / 2, 0);
    pylon.castShadow = true;
    group.add(pylon);

    const band = new THREE.Mesh(bandGeo, whiteMat);
    band.position.set(pylonX, curbOffset + pylonHeight * 0.58, 0);
    group.add(band);

    const cap = new THREE.Mesh(capGeo, skyMat);
    cap.position.set(pylonX, curbOffset + pylonHeight + 0.02, 0);
    cap.castShadow = true;
    group.add(cap);
  }

  return { group, labelOffsetY: curbOffset + pylonHeight + 0.14 };
}

function buildRepairSlotGroup(): { group: THREE.Group; labelOffsetY: number } {
  const group = new THREE.Group();

  const greenMat = new THREE.MeshStandardMaterial({
    color: 0x15803d,
    roughness: 0.45,
    metalness: 0.08,
  });
  const brightGreenMat = new THREE.MeshStandardMaterial({
    color: 0x4ade80,
    emissive: 0x14532d,
    emissiveIntensity: 0.3,
    roughness: 0.38,
    metalness: 0.06,
  });
  const creamMat = new THREE.MeshStandardMaterial({
    color: 0xfefce8,
    roughness: 0.45,
    metalness: 0.05,
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.4,
    metalness: 0.12,
  });

  // Painted pit bay pad on the road asphalt.
  const padBorder = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.01, 0.52), brightGreenMat);
  padBorder.position.y = 0.006;
  padBorder.receiveShadow = true;
  group.add(padBorder);

  const padInner = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.012, 0.45), greenMat);
  padInner.position.y = 0.008;
  padInner.receiveShadow = true;
  group.add(padInner);

  // Repair cross emblem on the pit bay floor.
  const crossArmA = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.014, 0.065), creamMat);
  crossArmA.position.y = 0.011;
  group.add(crossArmA);

  const crossArmB = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.014, 0.2), creamMat);
  crossArmB.position.y = 0.011;
  group.add(crossArmB);

  // Four corner pit bollards with amber safety tops.
  const curbOffset = CURB_SURFACE_Y - ROAD_SURFACE_Y;
  const bollardHeight = 0.19;
  const bollardGeo = new THREE.CylinderGeometry(0.024, 0.028, bollardHeight, 10);
  const topGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.04, 10);

  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const bx = sx * 0.27;
      const bz = sz * 0.25;
      const bollard = new THREE.Mesh(bollardGeo, greenMat);
      bollard.position.set(bx, curbOffset + bollardHeight / 2, bz);
      bollard.castShadow = true;
      group.add(bollard);

      const top = new THREE.Mesh(topGeo, amberMat);
      top.position.set(bx, curbOffset + bollardHeight + 0.018, bz);
      top.castShadow = true;
      group.add(top);
    }
  }

  return { group, labelOffsetY: curbOffset + bollardHeight + 0.14 };
}

export function createRaceMarker3D(
  marker: PlacedRaceMarker,
  underlyingBlock: PlacedRoadBlock | undefined,
  cellSize: number = GRID_CELL_SIZE,
): RaceMarker3DEntry {
  const worldPosition = gridCoordToWorldPosition(marker, cellSize, ROAD_SURFACE_Y);
  const yaw = computeRoadChannelYaw(underlyingBlock);

  const built =
    marker.type === 'start-finish'
      ? buildStartFinishGroup()
      : marker.type === 'route-checkpoint'
        ? buildRouteCheckpointGroup()
        : buildRepairSlotGroup();

  built.group.position.set(worldPosition.x, worldPosition.y, worldPosition.z);
  built.group.rotation.set(0, yaw, 0);
  built.group.userData = {
    kind: 'race-marker',
    markerType: marker.type,
    x: marker.x,
    z: marker.z,
    order: marker.type === 'route-checkpoint' ? marker.order : undefined,
  };

  // Keep the callout above a covered road tile while the marker stays on the road.
  const tile = underlyingBlock ? getRoadBlockPiece(underlyingBlock.pieceId) : undefined;
  return {
    marker,
    object: built.group,
    worldPosition,
    labelAnchor: {
      x: worldPosition.x,
      y: Math.max(worldPosition.y + built.labelOffsetY, (tile?.bounds.max[1] ?? 0) + 0.12),
      z: worldPosition.z,
    },
  };
}
