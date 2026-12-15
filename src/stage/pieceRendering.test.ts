import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { getRoadBlockPiece } from '../city/index.js';
import { countKenneyCelEdges, createKenneyEdgeMaterial } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import {
  GHOST_PREVIEW_OPACITY,
  createGhostEdgeMaterial,
  createTranslucentGhostInstance,
  getPieceEdgeKind,
  getPiecePlacementTransform,
  getPieceSeatedTopY,
  isNatureKitPiece,
  prepareLoadedPieceModel,
} from './pieceRendering.js';

describe('Shared piece transforms, material normalization, cel-edges, & ghost cloning', () => {
  it('applies optional groundOffsetY for Nature Kit pieces while keeping road and building pieces at Y = 0', () => {
    const roadTransform = getPiecePlacementTransform('pavement-road-corner', { x: 2, z: -1 }, 90);
    expect(roadTransform).toEqual({
      position: { x: 2, y: 0, z: -1 },
      yawRadians: -Math.PI / 2,
      scale: 1,
    });

    const buildingTransform = getPiecePlacementTransform('building-type-c', { x: -3, z: 4 }, 180);
    expect(buildingTransform).toEqual({
      position: { x: -3, y: 0, z: 4 },
      yawRadians: -Math.PI,
      scale: 1,
    });

    const treePiece = getRoadBlockPiece('tree-oak-fall')!;
    expect(isNatureKitPiece(treePiece)).toBe(true);
    expect(treePiece.textureUrl).toBeNull();
    expect(treePiece.groundOffsetY).toBe(0.05);

    const treeTransform = getPiecePlacementTransform('tree-oak-fall', { x: 1, z: 2 }, 270);
    expect(treeTransform).toEqual({
      position: { x: 1, y: 0.05, z: 2 },
      yawRadians: (-3 * Math.PI) / 2,
      scale: 1,
    });
    expect(getPieceSeatedTopY(treePiece)).toBeCloseTo(treePiece.bounds.max[1] + 0.05, 5);
  });

  it('normalizes untextured Nature Kit materials, styles edges by kit, and enforces external colormaps when required', () => {
    const roadEdgeMat = createKenneyEdgeMaterial('road');
    const foliageEdgeMat = createKenneyEdgeMaterial('foliage');

    try {
      // 1. Nature Kit untextured PBR sRGB mesh (raw glTF metalness = 1, map = null)
      const treePiece = getRoadBlockPiece('tree-oak-fall')!;
      const leafMat = new THREE.MeshStandardMaterial({
        name: 'leafsFall',
        metalness: 1,
        roughness: 1,
      });
      leafMat.color.setRGB(1, 0.572549, 0.254902); // raw UniGLTF sRGB floats (#ff9241)
      const treeGeo = new THREE.BoxGeometry(0.5, 1, 0.5);
      const treeMesh = new THREE.Mesh(treeGeo, leafMat);
      const treeRoot = new THREE.Group();
      treeRoot.add(treeMesh);

      const preparedTree = prepareLoadedPieceModel(treeRoot, treePiece, {
        resolvedModelUrl: treePiece.modelUrl,
        assetBaseUrl: '/',
        roadEdgeMaterial: roadEdgeMat,
        foliageEdgeMaterial: foliageEdgeMat,
        enforceExternalTexture: true,
      });

      expect(preparedTree.edgeKind).toBe('foliage');
      expect(preparedTree.addedEdgeCount).toBe(1);
      expect(countKenneyCelEdges(treeRoot)).toBe(1);
      expect(leafMat.metalness).toBe(0);
      expect(leafMat.roughness).toBe(0.88);
      expect(`#${leafMat.color.getHexString()}`).toBe('#ff9241');

      // 2. Textured Suburban building without loaded colormap throws when enforceExternalTexture = true
      const buildingPiece = getRoadBlockPiece('building-type-a')!;
      const untexturedBuildingRoot = new THREE.Group();
      untexturedBuildingRoot.add(
        new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 1), new THREE.MeshStandardMaterial()),
      );
      expect(() =>
        prepareLoadedPieceModel(untexturedBuildingRoot, buildingPiece, {
          resolvedModelUrl: buildingPiece.modelUrl,
          assetBaseUrl: '/',
          roadEdgeMaterial: roadEdgeMat,
          foliageEdgeMaterial: foliageEdgeMat,
          enforceExternalTexture: true,
        }),
      ).toThrow(/Failed to load shared road colormap texture/);
      disposeObject3DResources([untexturedBuildingRoot, treeRoot]);
    } finally {
      roadEdgeMat.dispose();
      foliageEdgeMat.dispose();
    }
  });

  it('creates non-interactive translucent ghost clones whose material disposal preserves shared template geometry and textures', () => {
    const roadEdgeMat = createKenneyEdgeMaterial('road');
    const foliageEdgeMat = createKenneyEdgeMaterial('foliage');
    const ghostRoadEdgeMat = createGhostEdgeMaterial('road');
    const ghostFoliageEdgeMat = createGhostEdgeMaterial('foliage');

    const piece = getRoadBlockPiece('building-type-a')!;
    const sharedGeo = new THREE.BoxGeometry(1, 0.8, 1);
    const sharedTex = new THREE.Texture();
    const sharedMat = new THREE.MeshStandardMaterial({ map: sharedTex });
    const template = new THREE.Group();
    template.add(new THREE.Mesh(sharedGeo, sharedMat));

    prepareLoadedPieceModel(template, piece, {
      resolvedModelUrl: piece.modelUrl,
      assetBaseUrl: '/',
      roadEdgeMaterial: roadEdgeMat,
      foliageEdgeMaterial: foliageEdgeMat,
    });

    const geoDisposeSpy = vi.spyOn(sharedGeo, 'dispose');
    const texDisposeSpy = vi.spyOn(sharedTex, 'dispose');
    const templateMatDisposeSpy = vi.spyOn(sharedMat, 'dispose');

    const ghost = createTranslucentGhostInstance(
      piece.id,
      template,
      getPieceEdgeKind(piece),
      ghostRoadEdgeMat,
      ghostFoliageEdgeMat,
    );

    expect(ghost.clonedMaterials).toHaveLength(1);
    const ghostMat = ghost.clonedMaterials[0] as THREE.MeshStandardMaterial;
    expect(ghostMat).not.toBe(sharedMat);
    expect(ghostMat.transparent).toBe(true);
    expect(ghostMat.opacity).toBe(GHOST_PREVIEW_OPACITY);
    expect(ghostMat.map).toBe(sharedTex);
    expect(sharedMat.transparent).toBe(false);
    expect(sharedMat.opacity).toBe(1);

    // Raycasting against the ghost must produce zero hits.
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0, 5, 0),
      new THREE.Vector3(0, -1, 0),
    );
    expect(raycaster.intersectObject(ghost.object, true)).toHaveLength(0);

    // Disposing ghost clonedMaterials must NOT dispose shared template geometry, texture, or material.
    const ghostMatDisposeSpy = vi.spyOn(ghostMat, 'dispose');
    for (const mat of ghost.clonedMaterials) {
      mat.dispose();
    }
    expect(ghostMatDisposeSpy).toHaveBeenCalledTimes(1);
    expect(geoDisposeSpy).not.toHaveBeenCalled();
    expect(texDisposeSpy).not.toHaveBeenCalled();
    expect(templateMatDisposeSpy).not.toHaveBeenCalled();

    disposeObject3DResources([template]);
    roadEdgeMat.dispose();
    foliageEdgeMat.dispose();
    ghostRoadEdgeMat.dispose();
    ghostFoliageEdgeMat.dispose();
  });
});
