import * as THREE from 'three';
import {
  GRID_CELL_SIZE,
  getGridBounds,
  gridCoordToWorldPosition,
  type GridBounds,
  type GridCoord,
  type PlacedRoadBlock,
  type WorldPoint3D,
} from '../city/index.js';

export interface TabletopCameraFrame {
  readonly fovDegrees: number;
  readonly aspect: number;
  readonly near: number;
  readonly far: number;
  /** Full-canvas projection shift in CSS pixels; positive moves the scene up. */
  readonly viewOffsetY: number;
  readonly position: WorldPoint3D;
  readonly target: WorldPoint3D;
}

export interface StageProjectionContext {
  readonly viewport: {
    readonly width: number;
    readonly height: number;
  };
  readonly cameraPosition: WorldPoint3D;
  readonly cameraTarget: WorldPoint3D;
  readonly viewOffsetY?: number;
}

export interface TabletopSafeArea {
  readonly top: number;
  readonly bottom: number;
}

export function tabletopViewInsets(height: number, safeArea?: TabletopSafeArea) {
  const top = Math.min(Math.max(0, safeArea?.top ?? 0), height - 1);
  const bottom = Math.min(Math.max(0, safeArea?.bottom ?? 0), height - top - 1);
  return { top, bottom, viewOffsetY: (bottom - top) / 2 };
}

export function applyTabletopCameraFrame(
  camera: THREE.PerspectiveCamera,
  frame: TabletopCameraFrame,
  viewport: StageProjectionContext['viewport'],
): void {
  camera.fov = frame.fovDegrees;
  camera.aspect = frame.aspect;
  camera.near = frame.near;
  camera.far = frame.far;
  camera.position.set(frame.position.x, frame.position.y, frame.position.z);
  camera.lookAt(frame.target.x, frame.target.y, frame.target.z);
  if (frame.viewOffsetY !== 0) {
    camera.setViewOffset(viewport.width, viewport.height, 0, frame.viewOffsetY, viewport.width, viewport.height);
  } else {
    camera.clearViewOffset();
  }
  camera.updateMatrixWorld(true);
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

const TABLETOP_CAMERA_FOV_DEGREES = 36;
const TABLETOP_CAMERA_NEAR = 0.1;
const MIN_WORKING_GRID_SPAN = 7;

/**
 * Computes the finite visible working grid bounds for road placement mode.
 *
 * - Completely empty cities start with a 7x7 working grid (`[-3..3] x [-3..3]`).
 * - Existing layouts receive at least `margin` (default `1`) free grid cells beyond
 *   their outermost placed blocks on every side so players can extend streets outward
 *   (for example, the 7x7 starter city exposes a 9x9 `[-4..4] x [-4..4]` working grid).
 * - Layouts whose expanded working grid overlaps the `[-3..3]` origin board preserve
 *   that `[-3..3]` base span on the overlapping axis so extending streets outward past
 *   `±4` never drops opposite default columns/rows or causes the tabletop to jump/shrink.
 */
export function computeWorkingGridBounds(
  blocks: readonly PlacedRoadBlock[],
  margin: number = 1,
  terrain: readonly GridCoord[] = [],
): GridBounds {
  const safeMargin = Math.max(1, Math.trunc(margin));
  const blockBounds = getGridBounds([...blocks, ...terrain]);
  if (!blockBounds) {
    return DEFAULT_GRID_BOUNDS;
  }

  let minX = blockBounds.minX - safeMargin;
  let maxX = blockBounds.maxX + safeMargin;
  let minZ = blockBounds.minZ - safeMargin;
  let maxZ = blockBounds.maxZ + safeMargin;

  const overlapsDefaultX =
    minX <= DEFAULT_GRID_BOUNDS.maxX && maxX >= DEFAULT_GRID_BOUNDS.minX;
  const overlapsDefaultZ =
    minZ <= DEFAULT_GRID_BOUNDS.maxZ && maxZ >= DEFAULT_GRID_BOUNDS.minZ;

  if (overlapsDefaultX) {
    minX = Math.min(DEFAULT_GRID_BOUNDS.minX, minX);
    maxX = Math.max(DEFAULT_GRID_BOUNDS.maxX, maxX);
  } else if (maxX - minX + 1 < MIN_WORKING_GRID_SPAN) {
    const deficitX = MIN_WORKING_GRID_SPAN - (maxX - minX + 1);
    minX -= Math.floor(deficitX / 2);
    maxX += Math.ceil(deficitX / 2);
  }

  if (overlapsDefaultZ) {
    minZ = Math.min(DEFAULT_GRID_BOUNDS.minZ, minZ);
    maxZ = Math.max(DEFAULT_GRID_BOUNDS.maxZ, maxZ);
  } else if (maxZ - minZ + 1 < MIN_WORKING_GRID_SPAN) {
    const deficitZ = MIN_WORKING_GRID_SPAN - (maxZ - minZ + 1);
    minZ -= Math.floor(deficitZ / 2);
    maxZ += Math.ceil(deficitZ / 2);
  }

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    width: maxX - minX + 1,
    depth: maxZ - minZ + 1,
  };
}

/**
 * Maps a `Y = 0` world-space tabletop hit point to an integer `GridCoord` within
 * `workingBounds`, or returns `null` when the hit falls outside the outer cell borders.
 */
export function snapWorldPointToGridCell(
  worldX: number,
  worldZ: number,
  workingBounds: GridBounds,
  cellSize: number = GRID_CELL_SIZE,
): GridCoord | null {
  if (
    !Number.isFinite(worldX) ||
    !Number.isFinite(worldZ) ||
    !Number.isFinite(cellSize) ||
    cellSize <= 0
  ) {
    return null;
  }

  const scaledX = worldX / cellSize;
  const scaledZ = worldZ / cellSize;

  if (
    scaledX < workingBounds.minX - 0.5 ||
    scaledX > workingBounds.maxX + 0.5 ||
    scaledZ < workingBounds.minZ - 0.5 ||
    scaledZ > workingBounds.maxZ + 0.5
  ) {
    return null;
  }

  const clampedX = Math.min(workingBounds.maxX, Math.max(workingBounds.minX, Math.round(scaledX)));
  const clampedZ = Math.min(workingBounds.maxZ, Math.max(workingBounds.minZ, Math.round(scaledZ)));

  return {
    x: Object.is(clampedX, -0) ? 0 : clampedX,
    z: Object.is(clampedZ, -0) ? 0 : clampedZ,
  };
}

/**
 * Projects a 3D world-space point into Stage viewport-relative CSS pixel coordinates
 * (`{ x, y }` from the top-left of `city-stage-canvas` / `city-stage-viewport`) using
 * the active camera pose from `CityStageSnapshot`.
 */
export function projectWorldPointToViewport(
  context: StageProjectionContext,
  worldPoint: WorldPoint3D,
): { readonly x: number; readonly y: number } {
  const safeWidth = Math.max(1, context.viewport.width);
  const safeHeight = Math.max(1, context.viewport.height);
  const distance = Math.hypot(
    context.cameraPosition.x - context.cameraTarget.x,
    context.cameraPosition.y - context.cameraTarget.y,
    context.cameraPosition.z - context.cameraTarget.z,
  );

  const camera = new THREE.PerspectiveCamera();
  applyTabletopCameraFrame(camera, {
    fovDegrees: TABLETOP_CAMERA_FOV_DEGREES,
    aspect: safeWidth / safeHeight,
    near: TABLETOP_CAMERA_NEAR,
    far: Math.max(100, distance * 4),
    position: context.cameraPosition,
    target: context.cameraTarget,
    viewOffsetY: context.viewOffsetY ?? 0,
  }, { width: safeWidth, height: safeHeight });

  const projected = new THREE.Vector3(worldPoint.x, worldPoint.y, worldPoint.z).project(camera);
  const x = Number(((projected.x * 0.5 + 0.5) * safeWidth).toFixed(2));
  const y = Number(((-projected.y * 0.5 + 0.5) * safeHeight).toFixed(2));
  return {
    x: Object.is(x, -0) ? 0 : x,
    y: Object.is(y, -0) ? 0 : y,
  };
}

/**
 * Projects an integer `GridCoord` center on the tabletop (`y = 0` by default) into
 * Stage viewport-relative CSS pixels (`{ x, y }`). Suitable for deterministic pointer/click
 * targeting in browser tests (e.g. `canvasLocator.click({ position: pt })`).
 */
export function projectGridCellToViewport(
  context: StageProjectionContext,
  coord: GridCoord,
  cellSize: number = GRID_CELL_SIZE,
  y: number = 0,
): { readonly x: number; readonly y: number } {
  return projectWorldPointToViewport(context, gridCoordToWorldPosition(coord, cellSize, y));
}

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
 * Resolves a root-relative catalog asset URL (such as `/assets/kenney/city-kit-roads/road-straight.glb`)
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
 * portrait, and short landscape container sizes. Optional overlay insets shift the fit
 * inside the full canvas without resizing the viewport or changing the camera angle.
 */
export function computeTabletopCameraFrame(
  bounds: GridBounds | null,
  cellSize: number = GRID_CELL_SIZE,
  viewportWidth: number = 1280,
  viewportHeight: number = 800,
  safeArea?: TabletopSafeArea,
): TabletopCameraFrame {
  const safeWidth = Math.max(1, viewportWidth);
  const safeHeight = Math.max(1, viewportHeight);
  const aspect = safeWidth / safeHeight;
  const { top, bottom, viewOffsetY } = tabletopViewInsets(safeHeight, safeArea);
  const visibleHeight = safeHeight - top - bottom;

  const effectiveBounds = bounds ?? DEFAULT_GRID_BOUNDS;
  const plinth = getTabletopPlinthBounds(effectiveBounds, cellSize);
  const centerX = plinth.centerX;
  const centerZ = plinth.centerZ;

  // Enforce a comfortable minimum 3x3-cell framing envelope even for tiny 1x1 test layouts.
  const halfPlinthX = Math.max(plinth.rimWidth, 3.9 * cellSize) * 0.5;
  const halfPlinthZ = Math.max(plinth.rimDepth, 3.9 * cellSize) * 0.5;
  const halfMarkerGridX = Math.max(effectiveBounds.width - 1, 2) * cellSize * 0.5;
  const halfMarkerGridZ = Math.max(effectiveBounds.depth - 1, 2) * cellSize * 0.5;

  const fovDegrees = TABLETOP_CAMERA_FOV_DEGREES;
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
  const visibleHeightRatio = visibleHeight / safeHeight;
  const geomYPadding = top || bottom ? Math.min(18, visibleHeight * 0.085) : 18;
  const geomMarginY = Math.max(0.25, Math.min(0.92, 1 - (2 * geomYPadding) / visibleHeight)) * visibleHeightRatio;

  const labelMarginX = Math.max(0.2, Math.min(0.92, 1 - (2 * 44) / safeWidth));
  // Use a tighter callout margin below the Builder header than at the bare canvas edge.
  const labelTopPadding = top > 0 ? 20 : 44;
  const labelMarginTop = Math.max(0.2, Math.min(0.92, 1 - (2 * labelTopPadding) / visibleHeight)) * visibleHeightRatio;
  const labelMarginBottom = Math.max(0.2, Math.min(0.92, 1 - (2 * 22) / visibleHeight)) * visibleHeightRatio;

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
        requirePointInFrustum(x, y, z, geomMarginX, geomMarginY, geomMarginY);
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
    near: TABLETOP_CAMERA_NEAR,
    far: Math.max(100, distance * 4),
    viewOffsetY,
    position,
    target,
  };
}
