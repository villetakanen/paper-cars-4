import { GRID_CELL_SIZE, type GridBounds, type WorldPoint3D } from '../city/index.js';

export interface TabletopCameraFrame {
  readonly fovDegrees: number;
  readonly aspect: number;
  readonly near: number;
  readonly far: number;
  readonly position: WorldPoint3D;
  readonly target: WorldPoint3D;
}

export interface TabletopPlinthBounds {
  readonly centerX: number;
  readonly centerZ: number;
  readonly topWidth: number;
  readonly topDepth: number;
  readonly topHeight: number;
  readonly topCenterY: number;
  readonly rimWidth: number;
  readonly rimDepth: number;
  readonly rimHeight: number;
  readonly rimCenterY: number;
  readonly minY: number;
  readonly maxY: number;
}

const DEFAULT_GRID_BOUNDS: GridBounds = Object.freeze({
  minX: -3,
  maxX: 3,
  minZ: -3,
  maxZ: 3,
  width: 7,
  depth: 7,
});

const EXTERNAL_OR_DATA_URL_PATTERN = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

export function getTabletopPlinthBounds(
  bounds: GridBounds | null,
  cellSize: number = GRID_CELL_SIZE,
): TabletopPlinthBounds {
  const effectiveBounds = bounds ?? DEFAULT_GRID_BOUNDS;
  const centerX = ((effectiveBounds.minX + effectiveBounds.maxX) / 2) * cellSize;
  const centerZ = ((effectiveBounds.minZ + effectiveBounds.maxZ) / 2) * cellSize;
  const topWidth = (effectiveBounds.width + 0.72) * cellSize;
  const topDepth = (effectiveBounds.depth + 0.72) * cellSize;
  const topHeight = 0.1 * cellSize;
  const topCenterY = -0.052 * cellSize;
  const rimWidth = topWidth + 0.18 * cellSize;
  const rimDepth = topDepth + 0.18 * cellSize;
  const rimHeight = 0.08 * cellSize;
  const rimCenterY = -0.11 * cellSize;

  return {
    centerX,
    centerZ,
    topWidth,
    topDepth,
    topHeight,
    topCenterY,
    rimWidth,
    rimDepth,
    rimHeight,
    rimCenterY,
    minY: rimCenterY - rimHeight * 0.5,
    maxY: 0,
  };
}

/**
 * Resolves a root-relative catalog asset URL (such as `/assets/kenney/road-block-kit/pavement-road.glb`)
 * against Vite's configured `BASE_URL` (`'/'`, `'/subpath/'`, or `'./'`), preserving directory structure
 * so GLB-relative external textures (`Textures/colormap.png`) resolve from the same base path.
 */
export function resolveAssetUrl(
  catalogUrl: string,
  baseUrl: string = import.meta.env.BASE_URL,
): string {
  if (EXTERNAL_OR_DATA_URL_PATTERN.test(catalogUrl)) {
    return catalogUrl;
  }

  const normalizedBase = baseUrl.length === 0 ? '/' : baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const strippedAssetPath = catalogUrl.replace(/^\/+/, '');

  if (
    normalizedBase !== '/' &&
    normalizedBase !== './' &&
    catalogUrl.startsWith(normalizedBase)
  ) {
    return catalogUrl;
  }

  return `${normalizedBase}${strippedAssetPath}`;
}

/**
 * Computes a fixed-angle overhead tabletop camera frame that fits the entire city grid,
 * cardboard plinth rim (accounting for perspective near-edge amplification and azimuthal skew),
 * 3D block/marker height, and projected HTML callout badge margins across desktop, narrow
 * portrait, and short landscape container sizes.
 */
export function computeTabletopCameraFrame(
  bounds: GridBounds | null,
  cellSize: number = GRID_CELL_SIZE,
  viewportWidth: number = 1280,
  viewportHeight: number = 800,
): TabletopCameraFrame {
  const safeWidth = Math.max(1, viewportWidth);
  const safeHeight = Math.max(1, viewportHeight);
  const aspect = safeWidth / safeHeight;

  const effectiveBounds = bounds ?? DEFAULT_GRID_BOUNDS;
  const plinth = getTabletopPlinthBounds(effectiveBounds, cellSize);
  const centerX = plinth.centerX;
  const centerZ = plinth.centerZ;

  // Enforce a comfortable minimum 3x3-cell framing envelope even for tiny 1x1 test layouts.
  const halfPlinthX = Math.max(plinth.rimWidth, 3.9 * cellSize) * 0.5;
  const halfPlinthZ = Math.max(plinth.rimDepth, 3.9 * cellSize) * 0.5;
  const halfMarkerGridX = Math.max(effectiveBounds.width - 1, 2) * cellSize * 0.5;
  const halfMarkerGridZ = Math.max(effectiveBounds.depth - 1, 2) * cellSize * 0.5;

  const fovDegrees = 36;
  const halfVerticalFovRad = (fovDegrees * Math.PI) / 360;
  const tanHalfVerticalFov = Math.tan(halfVerticalFovRad);
  const tanHalfHorizontalFov = Math.max(aspect, 0.15) * tanHalfVerticalFov;

  // Unit view offset from target: high southern tabletop angle with subtle parallax.
  const dirX = -0.065;
  const dirY = 0.805;
  const dirZ = 0.59;
  const dirLength = Math.hypot(dirX, dirY, dirZ);
  const ux = dirX / dirLength;
  const uy = dirY / dirLength;
  const uz = dirZ / dirLength;

  // Camera basis vectors matching THREE.PerspectiveCamera.lookAt(..., worldUp = (0, 1, 0)).
  const fx = -ux;
  const fy = -uy;
  const fz = -uz;
  const rightLength = Math.hypot(-fz, fx);
  const rx = -fz / rightLength;
  const ry = 0;
  const rz = fx / rightLength;
  const vx = -rz * fy;
  const vy = rz * fx - rx * fz;
  const vz = rx * fy;

  const widthScale = Math.max(effectiveBounds.width, 3) / 7;
  const depthScale = Math.max(effectiveBounds.depth, 3) / 7;

  const target: WorldPoint3D = {
    x: centerX + cellSize * 0.06 * widthScale,
    y: 0.16 * cellSize,
    z: centerZ + cellSize * 0.34 * depthScale,
  };

  // Safe NDC limits (< 1) providing pixel breathing room for 3D plinth/tiles and HTML marker badges.
  const geomMarginX = Math.max(0.25, Math.min(0.92, 1 - (2 * 16) / safeWidth));
  const geomMarginTop = Math.max(0.25, Math.min(0.92, 1 - (2 * 18) / safeHeight));
  const geomMarginBottom = Math.max(0.25, Math.min(0.92, 1 - (2 * 18) / safeHeight));

  const labelMarginX = Math.max(0.2, Math.min(0.92, 1 - (2 * 44) / safeWidth));
  const labelMarginTop = Math.max(0.2, Math.min(0.92, 1 - (2 * 44) / safeHeight));
  const labelMarginBottom = Math.max(0.2, Math.min(0.92, 1 - (2 * 22) / safeHeight));

  let distance = cellSize * 4;

  const requirePointInFrustum = (
    px: number,
    py: number,
    pz: number,
    maxAbsNdcX: number,
    maxNdcTop: number,
    maxNdcBottom: number,
  ): void => {
    const dx = px - target.x;
    const dy = py - target.y;
    const dz = pz - target.z;
    const xCam = dx * rx + dy * ry + dz * rz;
    const yCam = dx * vx + dy * vy + dz * vz;
    const zDotForward = dx * fx + dy * fy + dz * fz;

    const minDepthDistance = cellSize - zDotForward;
    const horizontalDistance = Math.abs(xCam) / (maxAbsNdcX * tanHalfHorizontalFov) - zDotForward;
    const verticalDistance =
      yCam >= 0
        ? yCam / (maxNdcTop * tanHalfVerticalFov) - zDotForward
        : -yCam / (maxNdcBottom * tanHalfVerticalFov) - zDotForward;

    distance = Math.max(distance, minDepthDistance, horizontalDistance, verticalDistance);
  };

  // 1. Full 3D tabletop plinth rim (down to plinth.minY) and tallest 3D blocks/gantries (up to 0.68).
  for (const x of [centerX - halfPlinthX, centerX + halfPlinthX]) {
    for (const y of [plinth.minY - 0.01 * cellSize, 0.68 * cellSize]) {
      for (const z of [centerZ - halfPlinthZ, centerZ + halfPlinthZ]) {
        requirePointInFrustum(x, y, z, geomMarginX, geomMarginTop, geomMarginBottom);
      }
    }
  }

  // 2. Overhead marker callout anchors across all grid cell centers (up to Start/Finish gantry anchor).
  for (const x of [centerX - halfMarkerGridX, centerX + halfMarkerGridX]) {
    for (const y of [0.2 * cellSize, 0.76 * cellSize]) {
      for (const z of [centerZ - halfMarkerGridZ, centerZ + halfMarkerGridZ]) {
        requirePointInFrustum(x, y, z, labelMarginX, labelMarginTop, labelMarginBottom);
      }
    }
  }

  const position: WorldPoint3D = {
    x: target.x + ux * distance,
    y: target.y + uy * distance,
    z: target.z + uz * distance,
  };

  return {
    fovDegrees,
    aspect,
    near: 0.1,
    far: Math.max(100, distance * 4),
    position,
    target,
  };
}
