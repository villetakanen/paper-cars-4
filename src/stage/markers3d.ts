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
import { getPieceSeatedTopY } from './pieceRendering.js';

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

interface StaticPartSpec {
  readonly geometry: THREE.BufferGeometry;
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly rx?: number;
}

function mergeStaticMarkerParts(parts: readonly StaticPartSpec[]): THREE.BufferGeometry {
  let totalVertices = 0;
  let totalIndices = 0;
  for (const part of parts) {
    const pos = part.geometry.getAttribute('position');
    const idx = part.geometry.getIndex();
    totalVertices += pos.count;
    totalIndices += idx ? idx.count : pos.count;
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const indices =
    totalVertices > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  const mat4 = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const posVec = new THREE.Vector3();
  const normVec = new THREE.Vector3();

  let vertexOffset = 0;
  let indexOffset = 0;

  for (const part of parts) {
    if (part.rx !== undefined) {
      mat4.makeRotationX(part.rx);
    } else {
      mat4.identity();
    }
    mat4.setPosition(part.x ?? 0, part.y ?? 0, part.z ?? 0);
    normalMat.getNormalMatrix(mat4);

    const posAttr = part.geometry.getAttribute('position');
    const normAttr = part.geometry.getAttribute('normal');
    const idxAttr = part.geometry.getIndex();

    for (let i = 0; i < posAttr.count; i += 1) {
      posVec.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(mat4);
      const outBase = (vertexOffset + i) * 3;
      positions[outBase] = posVec.x;
      positions[outBase + 1] = posVec.y;
      positions[outBase + 2] = posVec.z;

      if (normAttr) {
        normVec
          .set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i))
          .applyMatrix3(normalMat)
          .normalize();
        normals[outBase] = normVec.x;
        normals[outBase + 1] = normVec.y;
        normals[outBase + 2] = normVec.z;
      } else {
        normals[outBase + 1] = 1;
      }
    }

    if (idxAttr) {
      for (let i = 0; i < idxAttr.count; i += 1) {
        indices[indexOffset + i] = vertexOffset + idxAttr.getX(i);
      }
      indexOffset += idxAttr.count;
    } else {
      for (let i = 0; i < posAttr.count; i += 1) {
        indices[indexOffset + i] = vertexOffset + i;
      }
      indexOffset += posAttr.count;
    }

    vertexOffset += posAttr.count;
    part.geometry.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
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

  const lightParts: StaticPartSpec[] = [];
  const darkParts: StaticPartSpec[] = [];
  const redParts: StaticPartSpec[] = [];
  const goldParts: StaticPartSpec[] = [];

  // Checkered road threshold line across asphalt (X spans [-0.24, +0.24] in unrotated N-S channel).
  const roadDeltaY = 0.008;
  const tileCount = 6;
  const stripWidth = 0.46;
  const tileWidth = stripWidth / tileCount;

  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < tileCount; col += 1) {
      const target = (row + col) % 2 === 0 ? lightParts : darkParts;
      target.push({
        geometry: new THREE.BoxGeometry(tileWidth, 0.012, 0.075),
        x: -stripWidth / 2 + tileWidth * (col + 0.5),
        y: roadDeltaY,
        z: (row - 0.5) * 0.075,
      });
    }
  }

  // Twin gantry posts resting on the sidewalk curbs (CURB_SURFACE_Y - ROAD_SURFACE_Y).
  const curbOffset = CURB_SURFACE_Y - ROAD_SURFACE_Y;
  const postHeight = 0.36;

  for (const side of [-1, 1] as const) {
    const postX = side * 0.29;
    goldParts.push({
      geometry: new THREE.CylinderGeometry(0.055, 0.06, 0.025, 12),
      x: postX,
      y: curbOffset + 0.0125,
    });
    redParts.push({
      geometry: new THREE.CylinderGeometry(0.032, 0.038, postHeight, 12),
      x: postX,
      y: curbOffset + postHeight / 2,
    });
  }

  // Overhead Start / Finish banner beam with checkered cells.
  const beamY = curbOffset + postHeight + 0.04;
  redParts.push({
    geometry: new THREE.BoxGeometry(0.66, 0.095, 0.055),
    y: beamY,
  });

  const bannerCells = 6;
  const bannerWidth = 0.56;
  const cellW = bannerWidth / bannerCells;
  for (let i = 0; i < bannerCells; i += 1) {
    const target = i % 2 === 0 ? lightParts : darkParts;
    target.push({
      geometry: new THREE.BoxGeometry(cellW, 0.062, 0.064),
      x: -bannerWidth / 2 + cellW * (i + 0.5),
      y: beamY,
    });
  }

  group.add(
    new THREE.Mesh(mergeStaticMarkerParts(lightParts), lightCheckMat),
    new THREE.Mesh(mergeStaticMarkerParts(darkParts), darkCheckMat),
    new THREE.Mesh(mergeStaticMarkerParts(goldParts), goldMat),
    new THREE.Mesh(mergeStaticMarkerParts(redParts), redMat),
  );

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

  const blueParts: StaticPartSpec[] = [
    {
      geometry: new THREE.RingGeometry(0.14, 0.215, 28),
      y: 0.008,
      rx: -Math.PI / 2,
    },
  ];
  const skyParts: StaticPartSpec[] = [
    {
      geometry: new THREE.RingGeometry(0.085, 0.135, 28),
      y: 0.009,
      rx: -Math.PI / 2,
    },
  ];
  const whiteParts: StaticPartSpec[] = [];

  // Twin side pylons on the curbs so the checkpoint gate reads clearly in 3D profile.
  const curbOffset = CURB_SURFACE_Y - ROAD_SURFACE_Y;
  const pylonHeight = 0.26;

  for (const side of [-1, 1] as const) {
    const pylonX = side * 0.285;
    blueParts.push({
      geometry: new THREE.CylinderGeometry(0.026, 0.036, pylonHeight, 12),
      x: pylonX,
      y: curbOffset + pylonHeight / 2,
    });
    whiteParts.push({
      geometry: new THREE.CylinderGeometry(0.031, 0.033, 0.045, 12),
      x: pylonX,
      y: curbOffset + pylonHeight * 0.58,
    });
    skyParts.push({
      geometry: new THREE.SphereGeometry(0.038, 12, 10),
      x: pylonX,
      y: curbOffset + pylonHeight + 0.02,
    });
  }

  group.add(
    new THREE.Mesh(mergeStaticMarkerParts(blueParts), blueMat),
    new THREE.Mesh(mergeStaticMarkerParts(skyParts), skyMat),
    new THREE.Mesh(mergeStaticMarkerParts(whiteParts), whiteMat),
  );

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

  const greenParts: StaticPartSpec[] = [
    { geometry: new THREE.BoxGeometry(0.35, 0.012, 0.45), y: 0.008 },
  ];
  const creamParts: StaticPartSpec[] = [
    { geometry: new THREE.BoxGeometry(0.2, 0.014, 0.065), y: 0.011 },
    { geometry: new THREE.BoxGeometry(0.065, 0.014, 0.2), y: 0.011 },
  ];
  const amberParts: StaticPartSpec[] = [];

  // Four corner pit bollards with amber safety tops.
  const curbOffset = CURB_SURFACE_Y - ROAD_SURFACE_Y;
  const bollardHeight = 0.19;

  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const bx = sx * 0.27;
      const bz = sz * 0.25;
      greenParts.push({
        geometry: new THREE.CylinderGeometry(0.024, 0.028, bollardHeight, 10),
        x: bx,
        y: curbOffset + bollardHeight / 2,
        z: bz,
      });
      amberParts.push({
        geometry: new THREE.CylinderGeometry(0.028, 0.028, 0.04, 10),
        x: bx,
        y: curbOffset + bollardHeight + 0.018,
        z: bz,
      });
    }
  }

  group.add(
    padBorder,
    new THREE.Mesh(mergeStaticMarkerParts(greenParts), greenMat),
    new THREE.Mesh(mergeStaticMarkerParts(creamParts), creamMat),
    new THREE.Mesh(mergeStaticMarkerParts(amberParts), amberMat),
  );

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
      y: Math.max(
        worldPosition.y + built.labelOffsetY,
        (tile ? getPieceSeatedTopY(tile) : 0) + 0.12,
      ),
      z: worldPosition.z,
    },
  };
}
