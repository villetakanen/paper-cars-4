import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { getPlacedGroundPolygons } from '../city/footprints.js';
import { getRoadBlockPiece } from '../city/index.js';
import { createHeightProfile } from '../city/profile.js';
import { STARTER_CITY } from '../city/starterCity.js';
import { createGroundSampler } from '../mode2/surfaces.js';
import { countKenneyCelEdges, createKenneyEdgeMaterial } from '../render/autumnScenery.js';
import { disposeObject3DResources } from '../render/dispose.js';
import { createGraphicStyle, getPieceGraphicRole } from '../render/graphicStyle.js';
import {
  GHOST_PREVIEW_OPACITY,
  createGhostEdgeMaterial,
  createTranslucentGhostInstance,
  getPieceEdgeKind,
  getPiecePlacementTransform,
  getPieceSeatedTopY,
  isNatureKitPiece,
  placeCityPiece,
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

    const buildingTransform = getPiecePlacementTransform('building-corner-house', { x: -3, z: 4 }, 180);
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

  it.each([
    [0, 0.4375, 0.5625],
    [90, -0.5625, 0.4375],
    [180, -0.4375, -0.5625],
    [270, 0.5625, -0.4375],
  ] as const)('rotates a road model offset about its anchor at %i°', (rotation, dx, dz) => {
    const { position } = getPiecePlacementTransform('empty-road-corner-large', { x: 2, z: -1 }, rotation, 2);
    expect(position).toEqual({ x: 4 + dx, y: 0, z: -2 + dz });
  });

  it('seats and centers the start-light gantry with its rotated GLB offset', () => {
    const { position } = getPiecePlacementTransform('overhead-lights', { x: 0, z: 0 }, 90);
    expect(position).toEqual({ x: -0.555, y: 0.01, z: -0.15 });
  });

  it('fits the starter lawn to the driving surface and restores its level transform on flat terrain', () => {
    const { blocks, cellSize } = STARTER_CITY;
    const lawn = blocks.find(({ pieceId }) => pieceId === 'terrain-grass')!;
    const profile = createHeightProfile(STARTER_CITY);
    const ground = createGroundSampler(blocks, cellSize, profile.offset);
    const object = new THREE.Group();
    const top = getPieceSeatedTopY(getRoadBlockPiece('terrain-grass')!);

    placeCityPiece(object, lawn, cellSize, profile);
    for (const localZ of [-0.49, 0, 0.49]) {
      const { x, y, z } = object.localToWorld(new THREE.Vector3(0, top, localZ));
      expect(ground(x, z).surface).toBe('grass');
      expect(y).toBeCloseTo(ground(x, z).y, 10);
    }

    const flat = createHeightProfile({ blocks, cellSize });
    placeCityPiece(object, lawn, cellSize, flat);
    expect(object.localToWorld(new THREE.Vector3(0, top, 0.49)).y).toBeCloseTo(top, 10);
  });

  it.each([
    ['explicit elevation', 3, []],
    ['nonplanar ground', undefined, [{ x: 1, z: -1,
      corners: { northwest: 0, northeast: 1, southeast: 3, southwest: 0 } }]],
  ] as const)('matches a rigid lawn top and driving height with %s', (_case, elevation, terrain) => {
    const lawn = { x: 1, z: -1, pieceId: 'terrain-grass', rotation: 90, elevation } as const;
    const profile = createHeightProfile({ blocks: [lawn], cellSize: 1, terrain });
    const ground = createGroundSampler([lawn], 1, profile.offset);
    const object = new THREE.Group();
    const top = getPieceSeatedTopY(getRoadBlockPiece(lawn.pieceId)!);

    placeCityPiece(object, lawn, 1, profile);
    for (const local of [-0.4, 0, 0.4]) {
      const { x, y, z } = object.localToWorld(new THREE.Vector3(local, top, -local));
      expect(y).toBeCloseTo(top + object.position.y, 10);
      expect(ground(x, z)).toEqual({ surface: 'grass', y });
    }
  });

  it('seats both starter gantry posts along the full depth of the ramp', () => {
    const { blocks, cellSize } = STARTER_CITY;
    const gantry = blocks.find(({ pieceId }) => pieceId === 'overhead-lights')!;
    const profile = createHeightProfile(STARTER_CITY);
    const object = new THREE.Group();
    const { position } = placeCityPiece(object, gantry, cellSize, profile);
    const bottom = getRoadBlockPiece('overhead-lights')!.bounds.min[1];

    expect(position.y).toBe(0.01 + 0.1);
    for (const [x, z] of getPlacedGroundPolygons(gantry).flat()) {
      const foot = object.localToWorld(new THREE.Vector3(x - position.x, bottom, z - position.z));
      expect(foot.y).toBeCloseTo(profile.terrainOffset(x, z), 10);
    }
  });

  it('normalizes Nature Kit colors without adding foliage creases, and enforces external colormaps', () => {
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
      expect(preparedTree.addedEdgeCount).toBe(0);
      expect(countKenneyCelEdges(treeRoot)).toBe(0);
      expect(leafMat.metalness).toBe(0);
      expect(leafMat.roughness).toBe(0.88);
      expect(`#${leafMat.color.getHexString()}`).toBe('#ff9241');

      // 2. A vendored road without its colormap fails when enforceExternalTexture is true.
      const roadPiece = getRoadBlockPiece('pavement-road')!;
      const untexturedRoadRoot = new THREE.Group();
      untexturedRoadRoot.add(
        new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 1), new THREE.MeshStandardMaterial()),
      );
      expect(() =>
        prepareLoadedPieceModel(untexturedRoadRoot, roadPiece, {
          resolvedModelUrl: roadPiece.modelUrl,
          assetBaseUrl: '/',
          roadEdgeMaterial: roadEdgeMat,
          foliageEdgeMaterial: foliageEdgeMat,
          enforceExternalTexture: true,
        }),
      ).toThrow(/Failed to load shared road colormap texture/);
      disposeObject3DResources([untexturedRoadRoot, treeRoot]);
    } finally {
      roadEdgeMat.dispose();
      foliageEdgeMat.dispose();
    }
  });

  it.each([
    ['pavement-road', 'colormap', 'ground', 1, 0],
    ['terrain-grass', 'colormap', 'ground', 0, 0],
    ['dirt-path-straight', 'colormap', 'ground', 0, 0],
    ['tree-pine', 'colormap', 'foliage', 0, 0],
    ['stone-large-a', 'stone', 'prop', 0, 0],
    ['grand-stand-covered', 'red', 'structure', 0, 0],
    ['overhead-lights', 'Red', 'structure', 0, 0],
    ['overhead-lights', 'red', 'structure', 0, 2],
    ['barrier-red', 'red', 'prop', 0, 0],
  ] as const)('styles %s (%s) with catalog roles and preserved color inputs', (id, name, role, grade, glow) => {
    const piece = getRoadBlockPiece(id)!;
    const map = piece.textureUrl ? new THREE.Texture() : null;
    const source = new THREE.MeshStandardMaterial({ name, map });
    source.color.setRGB(232 / 255, 85 / 255, 83 / 255);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), source);
    const template = new THREE.Group().add(mesh);
    const roadEdgeMaterial = createKenneyEdgeMaterial('road');
    const foliageEdgeMaterial = createKenneyEdgeMaterial('foliage');
    const style = createGraphicStyle();
    try {
      prepareLoadedPieceModel(template, piece, {
        resolvedModelUrl: piece.modelUrl, assetBaseUrl: '/', roadEdgeMaterial, foliageEdgeMaterial,
        skipLegacyEdges: true,
      });
      // Race instances clone before styling; Builder templates are styled before cloning.
      const clone = mesh.clone();
      expect(getPieceGraphicRole(piece)).toBe(role);
      style.style(template, role);
      style.style(clone, role);
      const material = clone.material as unknown as THREE.MeshLambertMaterial;
      expect(material).toBe(mesh.material);
      expect(material.color.equals(source.color)).toBe(true);
      if (map) {
        expect(material.map).toBe(map);
        expect(map.colorSpace).toBe(THREE.SRGBColorSpace);
      } else {
        expect(material.color.getHexString()).toBe('e85553');
      }
      const shader = { ...THREE.ShaderLib.lambert, uniforms: {} } as Parameters<THREE.Material['onBeforeCompile']>[0];
      material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      expect(shader.uniforms).toMatchObject({
        uGradePavement: { value: grade },
        uSurfaceFlags: { value: { z: glow } },
      });
      expect(Boolean(mesh.getObjectByName('graphic-hull'))).toBe(role !== 'ground');
      if (role === 'foliage') expect(mesh.getObjectByName('graphic-creases')).toBeUndefined();
    } finally {
      disposeObject3DResources([template]);
      source.dispose();
      style.dispose();
      roadEdgeMaterial.dispose();
      foliageEdgeMaterial.dispose();
    }
  });

  it('creates non-interactive translucent ghost clones whose material disposal preserves shared template geometry and textures', () => {
    const roadEdgeMat = createKenneyEdgeMaterial('road');
    const foliageEdgeMat = createKenneyEdgeMaterial('foliage');
    const ghostRoadEdgeMat = createGhostEdgeMaterial('road');
    const ghostFoliageEdgeMat = createGhostEdgeMaterial('foliage');

    const piece = getRoadBlockPiece('pavement-road-corner')!;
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
