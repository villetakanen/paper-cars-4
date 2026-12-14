import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  ROAD_SURFACE_Y,
  STARTER_CITY,
  getBlockAt,
  getBlockWorldTransform,
  getGridBounds,
  getRoadBlockPiece,
  listCityMarkers,
} from '../city/index.js';
import {
  computeTabletopCameraFrame,
  getTabletopPlinthBounds,
  resolveAssetUrl,
} from './assets.js';
import { createRaceMarker3D } from './markers3d.js';

describe('Stage asset URL resolution & responsive tabletop camera framing', () => {
  it('resolves catalog GLB and shared texture URLs across root, subpath, and relative Vite base paths', () => {
    const piece = getRoadBlockPiece('pavement-road-crossing')!;
    expect(resolveAssetUrl(piece.modelUrl, '/')).toBe(
      '/assets/kenney/road-block-kit/pavement-road-crossing.glb',
    );
    expect(resolveAssetUrl(piece.modelUrl, '/paper-cars-4/')).toBe(
      '/paper-cars-4/assets/kenney/road-block-kit/pavement-road-crossing.glb',
    );
    expect(resolveAssetUrl(piece.modelUrl, '/paper-cars-4')).toBe(
      '/paper-cars-4/assets/kenney/road-block-kit/pavement-road-crossing.glb',
    );
    expect(resolveAssetUrl(piece.modelUrl, './')).toBe(
      './assets/kenney/road-block-kit/pavement-road-crossing.glb',
    );
    expect(resolveAssetUrl(piece.textureUrl, '/paper-cars-4/')).toBe(
      '/paper-cars-4/assets/kenney/road-block-kit/Textures/colormap.png',
    );
    expect(resolveAssetUrl('https://example.com/model.glb', '/paper-cars-4/')).toBe(
      'https://example.com/model.glb',
    );
  });

  it('frames STARTER_CITY from an elevated southern tabletop vantage and pulls back on narrow viewports', () => {
    const bounds = getGridBounds(STARTER_CITY.blocks);
    const wideFrame = computeTabletopCameraFrame(bounds, STARTER_CITY.cellSize, 1280, 800);
    const narrowFrame = computeTabletopCameraFrame(bounds, STARTER_CITY.cellSize, 420, 840);

    expect(wideFrame.position.y).toBeGreaterThan(8);
    expect(wideFrame.position.z).toBeGreaterThan(wideFrame.target.z);

    const wideDistance = Math.hypot(
      wideFrame.position.x - wideFrame.target.x,
      wideFrame.position.y - wideFrame.target.y,
      wideFrame.position.z - wideFrame.target.z,
    );
    const narrowDistance = Math.hypot(
      narrowFrame.position.x - narrowFrame.target.x,
      narrowFrame.position.y - narrowFrame.target.y,
      narrowFrame.position.z - narrowFrame.target.z,
    );
    expect(narrowDistance).toBeGreaterThan(wideDistance);
  });

  it('keeps the tabletop plinth, all 49 starter city tiles, and projected marker badges inside the Stage frustum across desktop, mobile portrait, and short viewports', () => {
    const bounds = getGridBounds(STARTER_CITY.blocks);
    const plinth = getTabletopPlinthBounds(bounds, STARTER_CITY.cellSize);
    const markers = listCityMarkers(STARTER_CITY.markers).map((marker) =>
      createRaceMarker3D(
        marker,
        getBlockAt(STARTER_CITY.blocks, marker),
        STARTER_CITY.cellSize,
      ),
    );

    const viewports = [
      { width: 1280, height: 800, label: 'desktop 1280x800' },
      { width: 1280, height: 690, label: 'desktop stage 1280x690' },
      { width: 390, height: 665, label: 'mobile portrait 390x665' },
      { width: 375, height: 488, label: 'mobile portrait 375x488' },
      { width: 320, height: 360, label: 'small mobile 320x360' },
      { width: 844, height: 360, label: 'short landscape 844x360' },
    ] as const;

    const projectPoint = new THREE.Vector3();

    for (const vp of viewports) {
      const frame = computeTabletopCameraFrame(bounds, STARTER_CITY.cellSize, vp.width, vp.height);
      const camera = new THREE.PerspectiveCamera(
        frame.fovDegrees,
        frame.aspect,
        frame.near,
        frame.far,
      );
      camera.position.set(frame.position.x, frame.position.y, frame.position.z);
      camera.lookAt(frame.target.x, frame.target.y, frame.target.z);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);

      // 1. Plinth rim corners (specifically guarding near-edge perspective amplification).
      const halfRimX = plinth.rimWidth * 0.5;
      const halfRimZ = plinth.rimDepth * 0.5;
      for (const x of [plinth.centerX - halfRimX, plinth.centerX + halfRimX]) {
        for (const y of [plinth.minY, plinth.maxY]) {
          for (const z of [plinth.centerZ - halfRimZ, plinth.centerZ + halfRimZ]) {
            projectPoint.set(x, y, z).project(camera);
            expect(Math.abs(projectPoint.x), `${vp.label} plinth ndcX`).toBeLessThanOrEqual(0.95);
            expect(Math.abs(projectPoint.y), `${vp.label} plinth ndcY`).toBeLessThanOrEqual(0.95);
            expect(projectPoint.z, `${vp.label} plinth ndcZ`).toBeGreaterThan(-1);
            expect(projectPoint.z, `${vp.label} plinth ndcZ`).toBeLessThan(1);
          }
        }
      }

      // 2. Every placed block's 3D bounding box corners.
      for (const block of STARTER_CITY.blocks) {
        const piece = getRoadBlockPiece(block.pieceId)!;
        const transform = getBlockWorldTransform(block, STARTER_CITY.cellSize);
        const [minLx, minLy, minLz] = piece.bounds.min;
        const [maxLx, maxLy, maxLz] = piece.bounds.max;

        for (const lx of [minLx, maxLx]) {
          for (const ly of [minLy, maxLy]) {
            for (const lz of [minLz, maxLz]) {
              projectPoint
                .set(
                  transform.position.x + lx,
                  transform.position.y + ly,
                  transform.position.z + lz,
                )
                .project(camera);
              expect(Math.abs(projectPoint.x), `${vp.label} tile ndcX`).toBeLessThanOrEqual(0.95);
              expect(Math.abs(projectPoint.y), `${vp.label} tile ndcY`).toBeLessThanOrEqual(0.95);
            }
          }
        }
      }

      // 3. Every marker's road anchor and overhead callout badge footprint in viewport pixels.
      for (const entry of markers) {
        projectPoint
          .set(entry.worldPosition.x, ROAD_SURFACE_Y, entry.worldPosition.z)
          .project(camera);
        expect(Math.abs(projectPoint.x), `${vp.label} marker base ndcX`).toBeLessThan(0.92);
        expect(Math.abs(projectPoint.y), `${vp.label} marker base ndcY`).toBeLessThan(0.92);

        projectPoint
          .set(entry.labelAnchor.x, entry.labelAnchor.y, entry.labelAnchor.z)
          .project(camera);
        const sx = (projectPoint.x * 0.5 + 0.5) * vp.width;
        const sy = (-projectPoint.y * 0.5 + 0.5) * vp.height;

        expect(sx - 32, `${vp.label} badge left`).toBeGreaterThanOrEqual(0);
        expect(sx + 32, `${vp.label} badge right`).toBeLessThanOrEqual(vp.width);
        expect(sy - 32, `${vp.label} badge top`).toBeGreaterThanOrEqual(0);
        expect(sy + 10, `${vp.label} badge bottom`).toBeLessThanOrEqual(vp.height);
      }
    }
  });
});
