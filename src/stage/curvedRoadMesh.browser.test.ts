// @module-tag gameplay-driving

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, test } from 'vitest';
import { BLOCK_ROTATIONS, DRIVABLE_ROAD_BLOCK_PIECES, GRID_CELL_SIZE } from '../city/catalog.js';
import { isLargeBend } from '../city/elevation.js';
import { rotateCardinalDirection, rotateLocalPointXZ } from '../city/footprints.js';
import { createHeightProfile } from '../city/profile.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { extractRoadSurface } from '../render/roadSurface.js';
import { placeCityPiece } from './pieceRendering.js';

test('real bend meshes meet driving contact across both directions and all rotations', async () => {
  const loader = new GLTFLoader();
  const direction = new THREE.Vector3(0, -1, 0);
  for (const piece of DRIVABLE_ROAD_BLOCK_PIECES.filter(isLargeBend)) {
    const pieceId = piece.id;
    const { scene: template } = await loader.loadAsync(piece.modelUrl);
    try {
      extractRoadSurface(template, piece);
      const instance = template.clone(true);
      for (const rotation of BLOCK_ROTATIONS) {
        for (const higher of ['south', 'west'] as const) {
          const block = { x: -2, z: 3, pieceId, rotation, elevation: 4, slope: {
            uphill: rotateCardinalDirection(higher, rotation), highElevation: 7,
          } };
          const cellSize = GRID_CELL_SIZE;
          const profile = createHeightProfile({ blocks: [block], cellSize });
          placeCityPiece(instance, block, cellSize, profile);
          instance.updateMatrixWorld(true);
          for (const fraction of [0.0001, 0.13, 0.29, 0.45, 0.61, 0.77, 0.94, 0.9999]) {
            const angle = fraction * Math.PI / 2;
            for (const radius of [1.32, 1.66]) {
              const { x, z } = rotateLocalPointXZ({
                x: -0.5 + radius * Math.sin(angle), z: 1.5 - radius * Math.cos(angle),
              }, rotation);
              const worldX = (block.x + x) * cellSize, worldZ = (block.z + z) * cellSize;
              const ray = new THREE.Raycaster(new THREE.Vector3(worldX, 2, worldZ), direction);
              expect(ray.intersectObject(instance, true)[0]?.point.y, `${pieceId} ${rotation}° ${higher} ${fraction} ${radius}`)
                .toBeCloseTo(profile.sampleGround(worldX, worldZ).y, 3);
            }
          }
        }
      }
      const flat = { x: 0, z: 0, pieceId, rotation: 0, elevation: 0 } as const;
      placeCityPiece(instance, flat, 1, createHeightProfile({ blocks: [flat], cellSize: 1 }));
      instance.updateMatrixWorld(true);
      const flatRay = new THREE.Raycaster(new THREE.Vector3(0.55, 2, 0.44), direction);
      expect(flatRay.intersectObject(instance, true)[0]?.point.y).toBeCloseTo(0, 8);
    } finally {
      disposeObject3DResources([template]);
    }
  }
}, 20_000);
