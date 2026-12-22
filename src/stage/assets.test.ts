import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  STARTER_CITY,
  getBlockAt,
  getBlockWorldTransform,
  getGridBounds,
  getRoadBlockPiece,
  listCityMarkers,
} from '../city/index.js';
import { createHeightProfile, HEIGHT_STEP, roadHeightOffset } from '../city/profile.js';
import {
  computeTabletopCameraFrame,
  computeWorkingGridBounds,
  getTabletopPlinthBounds,
  projectGridCellToViewport,
  projectWorldPointToViewport,
  resolveAssetUrl,
  snapWorldPointToGridCell,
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
    expect(resolveAssetUrl(piece.textureUrl!, '/paper-cars-4/')).toBe(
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

  it('keeps the tabletop plinth, starter city blocks, and projected marker badges inside the Stage frustum across desktop, mobile portrait, and short viewports', () => {
    const bounds = getGridBounds(STARTER_CITY.blocks);
    const plinth = getTabletopPlinthBounds(bounds, STARTER_CITY.cellSize);
    const profile = createHeightProfile(STARTER_CITY);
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
        const height = block.elevation === undefined
          ? profile.terrainOffset(transform.position.x, transform.position.z)
          : block.elevation * HEIGHT_STEP;
        const [minLx, minLy, minLz] = piece.bounds.min;
        const [maxLx, maxLy, maxLz] = piece.bounds.max;

        for (const lx of [minLx, maxLx]) {
          for (const ly of [minLy, maxLy]) {
            for (const lz of [minLz, maxLz]) {
              projectPoint
                .set(
                  transform.position.x + lx,
                  transform.position.y + ly + (piece.drivable
                    ? roadHeightOffset(block, STARTER_CITY.cellSize, transform.position.x + lx, transform.position.z + lz)
                    : height),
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
          .set(entry.worldPosition.x, entry.worldPosition.y, entry.worldPosition.z)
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

  it('computes a steady 7x7 working grid for empty/early layouts and expands 1 cell beyond existing outer roads', () => {
    expect(computeWorkingGridBounds([])).toEqual({
      minX: -3,
      maxX: 3,
      minZ: -3,
      maxZ: 3,
      width: 7,
      depth: 7,
    });

    expect(
      computeWorkingGridBounds([
        { x: 0, z: 0, pieceId: 'pavement-road', rotation: 0 },
        { x: -2, z: 2, pieceId: 'pavement-road', rotation: 90 },
      ]),
    ).toEqual({
      minX: -3,
      maxX: 3,
      minZ: -3,
      maxZ: 3,
      width: 7,
      depth: 7,
    });

    // Placing a road on the eastern border x = 3 exposes x = 4 while keeping minX anchored at -3.
    expect(
      computeWorkingGridBounds([{ x: 3, z: 0, pieceId: 'pavement-road', rotation: 90 }]),
    ).toEqual({
      minX: -3,
      maxX: 4,
      minZ: -3,
      maxZ: 3,
      width: 8,
      depth: 7,
    });

    // Include the terrain around the west loop when exposing the editable margin.
    expect(computeWorkingGridBounds(STARTER_CITY.blocks, 1, STARTER_CITY.terrain)).toEqual({
      minX: -14,
      maxX: 11,
      minZ: -6,
      maxZ: 7,
      width: 26,
      depth: 14,
    });

    // Far off-origin layouts stay compact (7x7 around the placed block) without stretching back to origin.
    expect(
      computeWorkingGridBounds([{ x: 20, z: -15, pieceId: 'pavement-road', rotation: 0 }]),
    ).toEqual({
      minX: 17,
      maxX: 23,
      minZ: -18,
      maxZ: -12,
      width: 7,
      depth: 7,
    });
  });

  it('expands monotonically without dropping default [-3..3] columns/rows or shrinking when streets extend past +/-4', () => {
    // Extending east from origin past +4 (+5, +6) keeps minX anchored at -3 and grows width monotonically.
    const eastBlocks = [];
    let prevEastBounds = computeWorkingGridBounds([]);
    for (let x = 0; x <= 6; x += 1) {
      eastBlocks.push({ x, z: 0, pieceId: 'pavement-road' as const, rotation: 90 as const });
      const nextBounds = computeWorkingGridBounds(eastBlocks);
      expect(nextBounds.minX).toBe(-3);
      expect(nextBounds.maxX).toBe(Math.max(3, x + 1));
      expect(nextBounds.minZ).toBe(-3);
      expect(nextBounds.maxZ).toBe(3);
      expect(nextBounds.width).toBeGreaterThanOrEqual(prevEastBounds.width);
      prevEastBounds = nextBounds;
    }
    expect(prevEastBounds).toEqual({
      minX: -3,
      maxX: 7,
      minZ: -3,
      maxZ: 3,
      width: 11,
      depth: 7,
    });

    // Extending west past -4 and south past +4 keeps maxX = 3 and minZ = -3 intact without shrinking.
    const westSouthBlocks = [];
    let prevWestSouthBounds = computeWorkingGridBounds([]);
    for (let step = 0; step <= 6; step += 1) {
      westSouthBlocks.push(
        { x: -step, z: 0, pieceId: 'pavement-road' as const, rotation: 90 as const },
        { x: 0, z: step, pieceId: 'pavement-road' as const, rotation: 0 as const },
      );
      const nextBounds = computeWorkingGridBounds(westSouthBlocks);
      expect(nextBounds.maxX).toBe(3);
      expect(nextBounds.minX).toBe(Math.min(-3, -step - 1));
      expect(nextBounds.minZ).toBe(-3);
      expect(nextBounds.maxZ).toBe(Math.max(3, step + 1));
      expect(nextBounds.width).toBeGreaterThanOrEqual(prevWestSouthBounds.width);
      expect(nextBounds.depth).toBeGreaterThanOrEqual(prevWestSouthBounds.depth);
      prevWestSouthBounds = nextBounds;
    }
    expect(prevWestSouthBounds).toEqual({
      minX: -7,
      maxX: 3,
      minZ: -3,
      maxZ: 7,
      width: 11,
      depth: 11,
    });

    // Extending north from a border block (3, -3) past z = -4 to (3, -6) preserves [-3..4] x [-7..3].
    expect(
      computeWorkingGridBounds([
        { x: 3, z: -3, pieceId: 'pavement-road', rotation: 0 },
        { x: 3, z: -4, pieceId: 'pavement-road', rotation: 0 },
        { x: 3, z: -5, pieceId: 'pavement-road', rotation: 0 },
        { x: 3, z: -6, pieceId: 'pavement-road', rotation: 0 },
      ]),
    ).toEqual({
      minX: -3,
      maxX: 4,
      minZ: -7,
      maxZ: 3,
      width: 8,
      depth: 11,
    });
  });

  it('snaps world tabletop coordinates to integer cells within working bounds and rejects off-grid hits', () => {
    const working = computeWorkingGridBounds([]);

    expect(snapWorldPointToGridCell(0.01, -0.02, working)).toEqual({ x: 0, z: 0 });
    expect(snapWorldPointToGridCell(-0.2, -0.1, working)).toEqual({ x: 0, z: 0 });
    expect(Object.is(snapWorldPointToGridCell(-0.2, -0.1, working)!.x, -0)).toBe(false);
    expect(snapWorldPointToGridCell(-2.61, 3.48, working)).toEqual({ x: -3, z: 3 });
    expect(snapWorldPointToGridCell(3.5, -3.5, working)).toEqual({ x: 3, z: -3 });

    expect(snapWorldPointToGridCell(3.51, 0, working)).toBeNull();
    expect(snapWorldPointToGridCell(-3.51, 0, working)).toBeNull();
    expect(snapWorldPointToGridCell(0, 3.51, working)).toBeNull();
    expect(snapWorldPointToGridCell(0, -3.51, working)).toBeNull();
    expect(snapWorldPointToGridCell(Number.NaN, 0, working)).toBeNull();
  });

  it('projects working grid cell centers inside viewport bounds across desktop and mobile aspect ratios', () => {
    const working = computeWorkingGridBounds(STARTER_CITY.blocks);
    const viewports = [
      { width: 1280, height: 690 },
      { width: 375, height: 667 },
      { width: 844, height: 390 },
    ] as const;

    for (const vp of viewports) {
      const frame = computeTabletopCameraFrame(
        working,
        STARTER_CITY.cellSize,
        vp.width,
        vp.height,
      );
      const context = {
        viewport: vp,
        cameraPosition: frame.position,
        cameraTarget: frame.target,
      };

      const center = projectGridCellToViewport(context, { x: 0, z: 0 });
      expect(center).toEqual(projectWorldPointToViewport(context, { x: 0, y: 0, z: 0 }));

      for (let gz = working.minZ; gz <= working.maxZ; gz += 1) {
        for (let gx = working.minX; gx <= working.maxX; gx += 1) {
          const pt = projectGridCellToViewport(context, { x: gx, z: gz });
          expect(pt.x).toBeGreaterThan(12);
          expect(pt.x).toBeLessThan(vp.width - 12);
          expect(pt.y).toBeGreaterThan(12);
          expect(pt.y).toBeLessThan(vp.height - 12);
        }
      }
    }
  });
});
