import * as THREE from 'three';
import {
  GRID_CELL_SIZE,
  getBlockWorldTransform,
  getRoadBlockPiece,
  rotateLocalPointXZ,
  type BlockRotation,
  type BlockWorldTransform,
  type GridCoord,
  type RoadBlockPieceDefinition,
  type RoadBlockPieceId,
} from '../city/index.js';
import {
  AUTUMN_SCENE_PALETTE,
  applyKenneyCelEdgeStyling,
  disableObjectRaycasting,
  type ApplyKenneyCelEdgeOptions,
} from '../render/autumnScenery.js';
import { getPieceGraphicRole } from '../render/graphicStyle.js';
import { resolveAssetUrl } from './assets.js';
import {
  NATURE_KIT_ASSET_BASE_URL,
  RACING_KIT_ASSET_BASE_URL,
  normalizeNatureKitMaterials,
} from './kenneyKits.js';

export const GHOST_PREVIEW_OPACITY = 0.58;
export const GHOST_EDGE_OPACITY = 0.18;

export type PieceEdgeKind = 'road' | 'foliage';

export function isNatureKitPiece(piece: RoadBlockPieceDefinition): boolean {
  return piece.modelUrl.startsWith(`${NATURE_KIT_ASSET_BASE_URL}/`);
}

export function getPieceGroundOffsetY(
  piece: RoadBlockPieceDefinition | undefined,
  scale: number = 1,
): number {
  const raw = (piece?.groundOffsetY ?? 0) * scale;
  return Object.is(raw, -0) ? 0 : raw;
}

export function getPieceSeatedTopY(piece: RoadBlockPieceDefinition): number {
  return piece.bounds.max[1] + (piece.groundOffsetY ?? 0);
}

/**
 * Computes the model transform for Builder blocks, placement previews and race blocks.
 * Rotate the GLB's local XZ offset about the grid anchor, then scale it in model units
 * like the seating offset. The catalog footprint and openings are already anchor-relative.
 */
export function getPiecePlacementTransform(
  pieceId: RoadBlockPieceId,
  coord: GridCoord,
  rotation: BlockRotation,
  cellSize: number = GRID_CELL_SIZE,
): BlockWorldTransform {
  const base = getBlockWorldTransform(
    { x: coord.x, z: coord.z, rotation },
    cellSize,
  );
  const piece = getRoadBlockPiece(pieceId);
  const [offsetX, offsetZ] = piece?.modelOffsetXZ ?? [0, 0];
  const offset = rotateLocalPointXZ({ x: offsetX, z: offsetZ }, rotation);
  const offsetY = getPieceGroundOffsetY(piece, base.scale);
  const rawY = base.position.y !== 0 ? base.position.y : offsetY;
  const y = Object.is(rawY, -0) ? 0 : rawY;
  return {
    position: {
      x: base.position.x + offset.x * base.scale,
      y,
      z: base.position.z + offset.z * base.scale,
    },
    yawRadians: base.yawRadians,
    scale: base.scale,
  };
}

export function getPieceEdgeKind(piece: RoadBlockPieceDefinition): PieceEdgeKind {
  return getPieceGraphicRole(piece) === 'foliage' ? 'foliage' : 'road';
}

export function getPieceCelEdgeOptions(
  piece: RoadBlockPieceDefinition,
): ApplyKenneyCelEdgeOptions {
  if (getPieceGraphicRole(piece) !== 'ground') {
    return {
      thresholdAngle: 32,
      minSegmentLength: 0.05,
      skipFoundationVerticalSeam: false,
    };
  }
  return {
    thresholdAngle: 32,
    minSegmentLength: 0.14,
    skipFoundationVerticalSeam: true,
  };
}

export interface PrepareLoadedPieceModelOptions {
  readonly resolvedModelUrl: string;
  readonly assetBaseUrl: string;
  readonly roadEdgeMaterial: THREE.LineBasicMaterial;
  readonly foliageEdgeMaterial: THREE.LineBasicMaterial;
  readonly enforceExternalTexture?: boolean;
  readonly skipLegacyEdges?: boolean;
}

export interface PreparedPieceModelResult {
  readonly edgeKind: PieceEdgeKind;
  readonly addedEdgeCount: number;
}

/**
 * Shared post-GLTF processing for catalog pieces across City Builder Stage and Mode 2 Scene:
 * - Validates renderable mesh presence.
 * - Normalizes untextured Nature Kit materials (`metalness = 0`, matte roughness, sRGB -> linear).
 * - Enforces & configures sRGB `colormap.png` textures on external-colormap kits (Road Block & Suburban).
 * - Supplies catalog-specific surface tags to the shared graphic style.
 */
export function prepareLoadedPieceModel(
  model: THREE.Object3D,
  piece: RoadBlockPieceDefinition,
  options: PrepareLoadedPieceModelOptions,
): PreparedPieceModelResult {
  let meshCount = 0;
  let missingTexture = false;
  const naturePiece = isNatureKitPiece(piece);
  const racingPiece = piece.modelUrl.startsWith(`${RACING_KIT_ASSET_BASE_URL}/`);
  const preserveGroundColor = piece.id === 'terrain-grass' || piece.surface === 'dirt';

  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) {
      return;
    }
    meshCount += 1;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of materials) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.map) {
        mat.map.colorSpace = THREE.SRGBColorSpace;
      } else if (piece.textureUrl !== null) {
        missingTexture = true;
      } else if (racingPiece && mat.userData.kenneyRacingSrgbNormalized !== true) {
        // Racing Kit's UniGLTF exporter stores the authored sRGB palette as factors.
        mat.color.convertSRGBToLinear();
        mat.userData.kenneyRacingSrgbNormalized = true;
      }
      if (preserveGroundColor) mat.userData.preserveGroundColor = true;
      if (mat.name === piece.glowMaterial) mat.userData.celSurface = 'glow';
    }
  });

  if (meshCount === 0) {
    throw new Error(`Loaded GLB "${options.resolvedModelUrl}" contained no renderable meshes.`);
  }

  if (naturePiece) {
    normalizeNatureKitMaterials(model);
  } else if (
    missingTexture &&
    (options.enforceExternalTexture ?? true) &&
    piece.textureUrl !== null
  ) {
    const expectedTextureUrl = resolveAssetUrl(piece.textureUrl, options.assetBaseUrl);
    throw new Error(
      `Failed to load shared road colormap texture "${expectedTextureUrl}" for "${piece.id}".`,
    );
  }

  const edgeKind = getPieceEdgeKind(piece);
  // Foliage ink is silhouette-only in the shared graphic style, never legacy creases.
  if (options.skipLegacyEdges || edgeKind === 'foliage') {
    return {
      edgeKind,
      addedEdgeCount: 0,
    };
  }
  const addedEdgeCount = applyKenneyCelEdgeStyling(
    model,
    options.roadEdgeMaterial,
    getPieceCelEdgeOptions(piece),
  );

  return {
    edgeKind,
    addedEdgeCount,
  };
}

export function createGhostEdgeMaterial(kind: PieceEdgeKind): THREE.LineBasicMaterial {
  const isFoliage = kind === 'foliage';
  return new THREE.LineBasicMaterial({
    color: isFoliage
      ? AUTUMN_SCENE_PALETTE.foliageEdgeColor
      : AUTUMN_SCENE_PALETTE.roadEdgeColor,
    transparent: true,
    opacity: GHOST_EDGE_OPACITY,
    depthWrite: false,
  });
}

export interface TranslucentGhostInstance {
  readonly pieceId: RoadBlockPieceId;
  readonly object: THREE.Object3D;
  readonly clonedMaterials: readonly THREE.Material[];
}

/**
 * Clones a loaded piece template into a non-interactive, translucent 3D placement ghost.
 * Mesh `Material` instances are cloned per ghost (sharing the template's `BufferGeometry` and
 * `Texture` lifetimes without mutating opaque placed-block materials) so ghost disposal only
 * needs to `.dispose()` `clonedMaterials`.
 */
export function createTranslucentGhostInstance(
  pieceId: RoadBlockPieceId,
  template: THREE.Object3D,
  edgeKind: PieceEdgeKind,
  ghostRoadEdgeMaterial: THREE.LineBasicMaterial,
  ghostFoliageEdgeMaterial: THREE.LineBasicMaterial,
): TranslucentGhostInstance {
  const ghostRoot = template.clone(true);
  ghostRoot.name = `placement-ghost-${pieceId}`;

  const clonedBySource = new Map<THREE.Material, THREE.Material>();
  const clonedMaterials: THREE.Material[] = [];
  const targetEdgeMaterial =
    edgeKind === 'foliage' ? ghostFoliageEdgeMaterial : ghostRoadEdgeMaterial;

  const cloneMeshMaterial = (src: THREE.Material): THREE.Material => {
    const existing = clonedBySource.get(src);
    if (existing) {
      return existing;
    }
    const ghostMat = src.clone();
    ghostMat.onBeforeRender = src.onBeforeRender;
    if (src.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      ghostMat.onBeforeCompile = src.onBeforeCompile;
      ghostMat.customProgramCacheKey = src.customProgramCacheKey;
    }
    ghostMat.transparent = true;
    ghostMat.opacity = GHOST_PREVIEW_OPACITY;
    ghostMat.depthTest = true;
    ghostMat.depthWrite = true;
    ghostMat.polygonOffset = true;
    ghostMat.polygonOffsetFactor = -2;
    ghostMat.polygonOffsetUnits = -2;
    ghostMat.needsUpdate = true;
    clonedBySource.set(src, ghostMat);
    clonedMaterials.push(ghostMat);
    return ghostMat;
  };

  const hullsToRemove: THREE.Object3D[] = [];
  ghostRoot.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (child.name === 'graphic-hull') {
        hullsToRemove.push(child);
        return;
      }
      if (Array.isArray(child.material)) {
        child.material = child.material.map((mat) => cloneMeshMaterial(mat));
      } else if (child.material instanceof THREE.Material) {
        child.material = cloneMeshMaterial(child.material);
      }
      child.castShadow = false;
      child.receiveShadow = false;
      child.renderOrder = 6;
    } else if (child instanceof THREE.LineSegments) {
      child.material = targetEdgeMaterial;
      child.renderOrder = 7;
    }
  });
  for (const hull of hullsToRemove) {
    hull.removeFromParent();
  }

  ghostRoot.userData = {
    kind: 'placement-ghost',
    pieceId,
    interactive: false,
  };
  disableObjectRaycasting(ghostRoot);

  return {
    pieceId,
    object: ghostRoot,
    clonedMaterials,
  };
}
