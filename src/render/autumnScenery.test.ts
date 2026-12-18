import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  STARTER_CITY,
  getGridBounds,
} from '../city/index.js';
import {
  createFollowCameraState,
  getFollowCameraPose,
} from '../mode2/camera.js';
import {
  createRaceState,
  prepareRaceCourse,
} from '../mode2/race.js';
import {
  computeTabletopCameraFrame,
  computeWorkingGridBounds,
} from '../stage/assets.js';
import {
  KENNEY_NATURE_KIT_PROVENANCE,
  NATURE_KIT_CATALOG,
  type NatureAutumnTreeAssetId,
} from '../stage/kenneyKits.js';
import {
  AUTUMN_GROUND_Y_FACTOR,
  AUTUMN_SCENE_PALETTE,
  MAX_AUTUMN_FOLIAGE_INSTANCES,
  applyAutumnSkyBackdrop,
  applyKenneyCelEdgeStyling,
  buildCleanCreaseEdgesGeometry,
  clearAutumnFoliageBinaryCache,
  clearCreaseEdgesCache,
  countKenneyCelEdges,
  createAutumnGround,
  createAutumnSceneLighting,
  createKenneyEdgeMaterial,
  loadAutumnFoliageTemplates,
  planAutumnFoliagePlacements,
  populateAutumnFoliageGroup,
} from './autumnScenery.js';
import { disposeObject3DResources } from './dispose.js';

interface NodeFsPromises {
  readFile(path: string): Promise<Uint8Array>;
}

interface NodePathModule {
  dirname(path: string): string;
  resolve(...segments: string[]): string;
}

interface NodeUrlModule {
  fileURLToPath(url: string): string;
}

async function dynamicImport<T>(specifier: string): Promise<T> {
  return (await import(/* @vite-ignore */ specifier)) as T;
}

describe('Shared autumn scenery layout, plinth-free ground, & cel/edge styling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearAutumnFoliageBinaryCache();
    clearCreaseEdgesCache();
  });

  it('builds a plinth-free feathered autumn ground below Y = 0 with no BoxGeometry or raycast interference', () => {
    const bounds = getGridBounds(STARTER_CITY.blocks);
    const ground = createAutumnGround(bounds, STARTER_CITY.cellSize);

    expect(ground.name).toBe('autumn-ground');

    const meshes: THREE.Mesh[] = [];
    ground.traverse((obj) => {
      expect(obj.name).not.toBe('tabletop-plinth');
      if (obj instanceof THREE.Mesh) {
        expect(obj.geometry).not.toBeInstanceOf(THREE.BoxGeometry);
        meshes.push(obj);
      }
    });
    expect(meshes.length).toBe(2);

    // Every ground vertex sits strictly at AUTUMN_GROUND_Y_FACTOR * cellSize (< 0) so Y = 0 tiles sit flush.
    const expectedY = AUTUMN_GROUND_Y_FACTOR * STARTER_CITY.cellSize;
    for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 1) {
        expect(pos.getY(i)).toBeCloseTo(expectedY, 5);
      }
    }

    // Outer skirt feathers vertex alpha smoothly from 1.0 down to 0.0 into skyMistColor.
    const skirt = ground.getObjectByName('autumn-ground-skirt') as THREE.Mesh;
    expect(skirt).toBeInstanceOf(THREE.Mesh);
    const colorAttr = skirt.geometry.getAttribute('color');
    expect(colorAttr.itemSize).toBe(4);
    let minAlpha = 1;
    let maxAlpha = 0;
    for (let i = 0; i < colorAttr.count; i += 1) {
      const a = colorAttr.getW(i);
      if (a < minAlpha) minAlpha = a;
      if (a > maxAlpha) maxAlpha = a;
    }
    expect(maxAlpha).toBeCloseTo(1, 5);
    expect(minAlpha).toBeCloseTo(0, 5);

    // Ground must never intercept downward picking raycasts.
    ground.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0, 5, 0),
      new THREE.Vector3(0, -1, 0),
    );
    expect(raycaster.intersectObject(ground, true)).toEqual([]);

    // Shared backdrop & lighting configuration applies warm autumn palette cleanly.
    const scene = new THREE.Scene();
    applyAutumnSkyBackdrop(scene, { enableHorizonFog: true });
    expect((scene.background as THREE.Color).getHex()).toBe(AUTUMN_SCENE_PALETTE.skyMistColor);
    expect(scene.fog).toBeInstanceOf(THREE.Fog);
    const lighting = createAutumnSceneLighting({ castShadows: true });
    expect(lighting.sunLight.castShadow).toBe(true);
    expect(lighting.hemisphereLight.color.getHex()).toBe(AUTUMN_SCENE_PALETTE.hemisphereSkyColor);
    disposeObject3DResources([ground]);
  });

  it('plans deterministic, bounded, strictly off-grid official fall tree placements seated with Nature Kit groundOffsetY', () => {
    const starterBounds = getGridBounds(STARTER_CITY.blocks)!;
    const placementsA = planAutumnFoliagePlacements(starterBounds, STARTER_CITY.cellSize);
    const placementsB = planAutumnFoliagePlacements(starterBounds, STARTER_CITY.cellSize);

    expect(placementsA).toEqual(placementsB);
    expect(placementsA.length).toBeGreaterThanOrEqual(16);
    expect(placementsA.length).toBeLessThanOrEqual(MAX_AUTUMN_FOLIAGE_INSTANCES);

    const westGridBorder = (starterBounds.minX - 0.5) * STARTER_CITY.cellSize;
    const eastGridBorder = (starterBounds.maxX + 0.5) * STARTER_CITY.cellSize;
    const northGridBorder = (starterBounds.minZ - 0.5) * STARTER_CITY.cellSize;
    const southGridBorder = (starterBounds.maxZ + 0.5) * STARTER_CITY.cellSize;

    const distinctAssets = new Set<string>();
    for (const p of placementsA) {
      const def = NATURE_KIT_CATALOG[p.assetId];
      expect(def).toBeDefined();
      expect(def.kitId).toBe('nature-kit');
      expect(def.kind).toBe('autumn-tree');
      expect(def.fileName).toMatch(/_fall\.glb$/);
      distinctAssets.add(p.assetId);

      // Verify Nature Kit groundOffsetY (0.05) seats the scaled model base flush on the autumn ground.
      const expectedY =
        AUTUMN_GROUND_Y_FACTOR * STARTER_CITY.cellSize +
        KENNEY_NATURE_KIT_PROVENANCE.groundOffsetY * p.scale;
      expect(p.y).toBeCloseTo(expectedY, 4);
      expect(p.y + def.bounds.min[1] * p.scale).toBeCloseTo(
        AUTUMN_GROUND_Y_FACTOR * STARTER_CITY.cellSize,
        4,
      );

      // Scaled XZ canopy bounding box must never intrude into the city grid footprint.
      const canopyRadius = Math.max(
        Math.abs(def.bounds.min[0]),
        Math.abs(def.bounds.max[0]),
        Math.abs(def.bounds.min[2]),
        Math.abs(def.bounds.max[2]),
      ) * p.scale;

      const outsideX =
        p.x + canopyRadius < westGridBorder || p.x - canopyRadius > eastGridBorder;
      const outsideZ =
        p.z + canopyRadius < northGridBorder || p.z - canopyRadius > southGridBorder;
      expect(outsideX || outsideZ).toBe(true);

      // Trunk centers also stay outside Mode 2's +/-0.75 car travel boundary.
      const outsideRaceClamp =
        p.x < starterBounds.minX - 0.75 ||
        p.x > starterBounds.maxX + 0.75 ||
        p.z < starterBounds.minZ - 0.75 ||
        p.z > starterBounds.maxZ + 0.75;
      expect(outsideRaceClamp).toBe(true);
    }

    expect(distinctAssets.size).toBeGreaterThanOrEqual(5);

    // Working-grid expansion (9x9 [-4..4]) shifts every tree outside [-4.5, +4.5] so placement cells stay unobstructed.
    const workingBounds = computeWorkingGridBounds(STARTER_CITY.blocks);
    const workingPlacements = planAutumnFoliagePlacements(workingBounds, STARTER_CITY.cellSize);
    for (const p of workingPlacements) {
      const def = NATURE_KIT_CATALOG[p.assetId];
      const radius = Math.max(Math.abs(def.bounds.max[0]), Math.abs(def.bounds.max[2])) * p.scale;
      const clearOfWorkingGrid =
        p.x + radius < workingBounds.minX - 0.5 ||
        p.x - radius > workingBounds.maxX + 0.5 ||
        p.z + radius < workingBounds.minZ - 0.5 ||
        p.z - radius > workingBounds.maxZ + 0.5;
      expect(clearOfWorkingGrid).toBe(true);
    }

    // Oversized custom cities remain strictly capped at MAX_AUTUMN_FOLIAGE_INSTANCES.
    const hugePlacements = planAutumnFoliagePlacements(
      { minX: -20, maxX: 20, minZ: -20, maxZ: 20, width: 41, depth: 41 },
      1,
    );
    expect(hugePlacements.length).toBeLessThanOrEqual(MAX_AUTUMN_FOLIAGE_INSTANCES);
  });

  it('places visible off-grid fall trees inside the Stage camera frustum and both Mode 2 split-screen race panes on STARTER_CITY', () => {
    const starterBounds = getGridBounds(STARTER_CITY.blocks)!;
    const placements = planAutumnFoliagePlacements(starterBounds, STARTER_CITY.cellSize);

    // 1. City Builder Stage desktop viewport (1280x690)
    const stageFrame = computeTabletopCameraFrame(starterBounds, STARTER_CITY.cellSize, 1280, 690);
    const stageCam = new THREE.PerspectiveCamera(
      stageFrame.fovDegrees,
      stageFrame.aspect,
      stageFrame.near,
      stageFrame.far,
    );
    stageCam.position.set(stageFrame.position.x, stageFrame.position.y, stageFrame.position.z);
    stageCam.lookAt(stageFrame.target.x, stageFrame.target.y, stageFrame.target.z);
    stageCam.updateProjectionMatrix();
    stageCam.updateMatrixWorld(true);

    const proj = new THREE.Vector3();
    const visibleInStage = placements.filter((p) => {
      proj.set(p.x, p.y + 0.45 * p.scale, p.z).project(stageCam);
      return Math.abs(proj.x) < 0.94 && Math.abs(proj.y) < 0.94 && proj.z > -1 && proj.z < 1;
    });
    expect(visibleInStage.length).toBeGreaterThanOrEqual(10);

    // 2. Mode 2 split-screen Player 1 and Player 2 panes (640x745 each) at starter spawn
    const course = prepareRaceCourse(STARTER_CITY);
    const race = createRaceState(course);
    for (const player of [0, 1] as const) {
      const camState = createFollowCameraState(race.cars[player]);
      const pose = getFollowCameraPose(camState, race.cars[player]);
      const paneCam = new THREE.PerspectiveCamera(40, 640 / 745, 0.1, 80);
      paneCam.position.set(pose.position.x, pose.position.y, pose.position.z);
      paneCam.lookAt(pose.target.x, pose.target.y, pose.target.z);
      paneCam.updateProjectionMatrix();
      paneCam.updateMatrixWorld(true);

      const visibleInPane = placements.filter((p) => {
        proj.set(p.x, p.y + 0.45 * p.scale, p.z).project(paneCam);
        return Math.abs(proj.x) < 0.96 && Math.abs(proj.y) < 0.96 && proj.z > -1 && proj.z < 1;
      });
      expect(
        visibleInPane.length,
        `Mode 2 Player ${player + 1} visible fall trees`,
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it('deduplicates double-sided coplanar triangles in cel/edge extraction, shares geometry/material across clones, and survives rebuilds without premature disposal', () => {
    // Construct a double-sided box geometry (mimicking UnityGLTF double-sided faces)
    const singleBox = new THREE.BoxGeometry(1, 0.55, 1);
    const pos = singleBox.getAttribute('position');
    const idx = singleBox.getIndex()!;
    const doubleIndices: number[] = [];
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      const b = idx.getX(i + 1);
      const c = idx.getX(i + 2);
      doubleIndices.push(a, b, c, c, b, a);
    }
    const doubleBox = new THREE.BufferGeometry();
    doubleBox.setAttribute('position', pos);
    doubleBox.setIndex(doubleIndices);

    // Full box crease count is strictly 12 edges (24 vertices) with zero coplanar diagonals.
    const cleanEdges = buildCleanCreaseEdgesGeometry(doubleBox, 32, 0.035, false);
    expect(cleanEdges.getAttribute('position').count).toBe(24);
    cleanEdges.dispose();

    const edgeMat = createKenneyEdgeMaterial('road');
    expect(edgeMat.color.getHex()).toBe(AUTUMN_SCENE_PALETTE.roadEdgeColor);

    const meshMat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
    const templateMesh = new THREE.Mesh(doubleBox, meshMat);
    const templateGroup = new THREE.Group();
    templateGroup.add(templateMesh);

    expect(applyKenneyCelEdgeStyling(templateGroup, edgeMat)).toBe(1);
    // Idempotent when called again on the same template
    expect(applyKenneyCelEdgeStyling(templateGroup, edgeMat)).toBe(0);
    expect(countKenneyCelEdges(templateGroup)).toBe(1);
    expect(meshMat.polygonOffset).toBe(true);

    // Cloned instances share the exact BufferGeometry, crease BufferGeometry, and Materials,
    // and cloned edge LineSegments never intercept Raycaster hits even with threshold = 1.
    const cloneA = templateGroup.clone(true);
    const cloneB = templateGroup.clone(true);
    expect(countKenneyCelEdges(cloneA)).toBe(1);

    const templateEdge = templateMesh.children[0] as THREE.LineSegments;
    const clonedEdge = (cloneA.children[0] as THREE.Mesh).children[0] as THREE.LineSegments;
    expect(clonedEdge.geometry).toBe(templateEdge.geometry);
    expect(clonedEdge.material).toBe(edgeMat);

    const edgeContainer = new THREE.Group();
    edgeContainer.add(clonedEdge.clone(true));
    edgeContainer.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0.5, 2, 0.5),
      new THREE.Vector3(0, -1, 0),
    );
    raycaster.params.Line.threshold = 2;
    expect(raycaster.intersectObject(edgeContainer, true)).toEqual([]);

    // Verify shared foliage template geometry/material lifetime across group rebuilds & final disposal.
    const geoDisposeSpy = vi.spyOn(doubleBox, 'dispose');
    const edgeGeoDisposeSpy = vi.spyOn(templateEdge.geometry, 'dispose');
    const matDisposeSpy = vi.spyOn(meshMat, 'dispose');

    const templates = new Map<NatureAutumnTreeAssetId, THREE.Object3D>([
      ['tree-oak-fall', templateGroup],
    ]);
    const foliageGroup = new THREE.Group();
    const initialPlacements = planAutumnFoliagePlacements(null, 1);
    expect(populateAutumnFoliageGroup(foliageGroup, initialPlacements, templates)).toBe(
      initialPlacements.length,
    );

    // Rebuild for expanded bounds: clears instances without disposing shared template resources.
    const expandedPlacements = planAutumnFoliagePlacements(
      { minX: -5, maxX: 5, minZ: -4, maxZ: 4, width: 11, depth: 9 },
      1,
    );
    expect(populateAutumnFoliageGroup(foliageGroup, expandedPlacements, templates)).toBe(
      expandedPlacements.length,
    );
    expect(geoDisposeSpy).not.toHaveBeenCalled();
    expect(edgeGeoDisposeSpy).not.toHaveBeenCalled();
    expect(matDisposeSpy).not.toHaveBeenCalled();

    // Final teardown of owned template roots disposes shared geometries and materials exactly once.
    disposeObject3DResources([templateGroup, cloneB]);
    edgeMat.dispose();
    expect(geoDisposeSpy).toHaveBeenCalledTimes(1);
    expect(edgeGeoDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it('loads all 8 real vendored Nature Kit fall tree GLBs with normalized non-metallic materials, cel outlines, and resilient async fallback/abandonment', async () => {
    const fs = await dynamicImport<NodeFsPromises>('node:fs/promises');
    const path = await dynamicImport<NodePathModule>('node:path');
    const urlMod = await dynamicImport<NodeUrlModule>('node:url');
    const here = path.dirname(urlMod.fileURLToPath(import.meta.url));
    const publicDir = path.resolve(here, '../../public');

    let failMode: 'none' | 'http-503' | 'html-fallback' = 'none';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const reqUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (failMode === 'http-503') {
        return new Response('Unavailable', { status: 503 });
      }
      if (failMode === 'html-fallback') {
        return new Response('<!DOCTYPE html><html></html>', { status: 200 });
      }
      const raw = await fs.readFile(path.resolve(publicDir, reqUrl.replace(/^\/+/, '')));
      const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
      return new Response(ab, { status: 200 });
    });

    // 1. Resilient degradation on HTTP 503 and SPA HTML fallback (evicts failed entries so subsequent retry succeeds!)
    const edgeMat = createKenneyEdgeMaterial('foliage');
    failMode = 'http-503';
    const failedHttp = await loadAutumnFoliageTemplates({ assetBaseUrl: '/', edgeMaterial: edgeMat });
    expect(failedHttp.templates.size).toBe(0);

    failMode = 'html-fallback';
    const failedHtml = await loadAutumnFoliageTemplates({ assetBaseUrl: '/', edgeMaterial: edgeMat });
    expect(failedHtml.templates.size).toBe(0);

    // 2. Recovery once valid GLB bytes are served: all 8 fall trees parse, normalize metalness=0, and attach cel edges.
    failMode = 'none';
    const loaded = await loadAutumnFoliageTemplates({
      assetBaseUrl: '/',
      edgeMaterial: edgeMat,
      castShadow: true,
    });
    expect(loaded.templates.size).toBe(8);
    for (const [assetId, root] of loaded.templates) {
      expect(assetId).toMatch(/-fall$/);
      expect(countKenneyCelEdges(root)).toBeGreaterThan(0);
      let meshes = 0;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          meshes += 1;
          const std = obj.material as THREE.MeshStandardMaterial;
          expect(std).toBeInstanceOf(THREE.MeshStandardMaterial);
          expect(std.metalness).toBe(0);
          expect(std.roughness).toBeCloseTo(0.88, 2);
          expect(std.polygonOffset).toBe(true);
        }
      });
      expect(meshes).toBeGreaterThan(0);
    }

    // 3. Second scene mount instantiates independent disposable BufferGeometries/Materials from cached prototypes.
    const secondEdgeMat = createKenneyEdgeMaterial('foliage');
    const secondLoaded = await loadAutumnFoliageTemplates({
      assetBaseUrl: '/',
      assetIds: ['tree-oak-fall'],
      edgeMaterial: secondEdgeMat,
    });
    expect(secondLoaded.templates.size).toBe(1);
    const firstOakMesh = loaded.templates.get('tree-oak-fall')!.children[0] as THREE.Mesh;
    const secondOakMesh = secondLoaded.templates.get('tree-oak-fall')!.children[0] as THREE.Mesh;
    expect(secondOakMesh.geometry).not.toBe(firstOakMesh.geometry);
    expect(secondOakMesh.material).not.toBe(firstOakMesh.material);

    disposeObject3DResources(loaded.templateRoots);
    disposeObject3DResources(secondLoaded.templateRoots);
    edgeMat.dispose();
    secondEdgeMat.dispose();

    // 4. Mid-load abandonment returns empty without leaking resources.
    let abandoned = false;
    const thirdEdgeMat = createKenneyEdgeMaterial('foliage');
    const pendingAbandoned = loadAutumnFoliageTemplates({
      assetBaseUrl: '/',
      edgeMaterial: thirdEdgeMat,
      isAbandoned: () => abandoned,
    });
    abandoned = true;
    const abandonedResult = await pendingAbandoned;
    expect(abandonedResult.templates.size).toBe(0);
    expect(abandonedResult.templateRoots).toHaveLength(0);
    thirdEdgeMat.dispose();
  });

  it('never falsely reuses cached crease edges across taller vs shorter geometries whose vertex counts and sampled endpoints collide', async () => {
    const fs = await dynamicImport<NodeFsPromises>('node:fs/promises');
    const path = await dynamicImport<NodePathModule>('node:path');
    const urlMod = await dynamicImport<NodeUrlModule>('node:url');
    const here = path.dirname(urlMod.fileURLToPath(import.meta.url));
    const roadKitDir = path.resolve(here, '../../public/assets/kenney/road-block-kit');

    const loadGlbPrimaryGeometry = async (fileName: string): Promise<THREE.BufferGeometry> => {
      const raw = await fs.readFile(path.resolve(roadKitDir, fileName));
      const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const jsonByteLength = view.getUint32(12, true);
      const gltfJson = JSON.parse(
        new TextDecoder().decode(raw.subarray(20, 20 + jsonByteLength)),
      ) as {
        readonly meshes: ReadonlyArray<{
          readonly primitives: ReadonlyArray<{
            readonly attributes: { readonly POSITION: number };
            readonly indices: number;
          }>;
        }>;
        readonly accessors: ReadonlyArray<{
          readonly bufferView: number;
          readonly byteOffset?: number;
          readonly componentType: number;
          readonly count: number;
        }>;
        readonly bufferViews: ReadonlyArray<{
          readonly byteOffset?: number;
        }>;
      };
      const binStart = 20 + jsonByteLength + 8;
      const prim = gltfJson.meshes[0]!.primitives[0]!;
      const posAcc = gltfJson.accessors[prim.attributes.POSITION]!;
      const posBv = gltfJson.bufferViews[posAcc.bufferView]!;
      const posOffset = binStart + (posBv.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
      const positions = new Float32Array(posAcc.count * 3);
      positions.set(
        new Float32Array(raw.buffer, raw.byteOffset + posOffset, posAcc.count * 3),
      );

      const idxAcc = gltfJson.accessors[prim.indices]!;
      const idxBv = gltfJson.bufferViews[idxAcc.bufferView]!;
      const idxOffset = binStart + (idxBv.byteOffset ?? 0) + (idxAcc.byteOffset ?? 0);
      const indices =
        idxAcc.componentType === 5125
          ? new Uint32Array(
              raw.buffer.slice(
                raw.byteOffset + idxOffset,
                raw.byteOffset + idxOffset + idxAcc.count * 4,
              ),
            )
          : idxAcc.componentType === 5123
            ? new Uint16Array(
                raw.buffer.slice(
                  raw.byteOffset + idxOffset,
                  raw.byteOffset + idxOffset + idxAcc.count * 2,
                ),
              )
            : new Uint8Array(
                raw.buffer.slice(
                  raw.byteOffset + idxOffset,
                  raw.byteOffset + idxOffset + idxAcc.count,
                ),
              );

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      return geometry;
    };

    const maxYOfPositions = (geo: THREE.BufferGeometry): number => {
      const pos = geo.getAttribute('position');
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < pos.count; i += 1) {
        maxY = Math.max(maxY, pos.getY(i));
      }
      return maxY;
    };

    const terrainGrass = await loadGlbPrimaryGeometry('terrain-grass.glb');
    const terrainGrassBlock = await loadGlbPrimaryGeometry('terrain-grass-block.glb');
    const terrainSandBlock = await loadGlbPrimaryGeometry('terrain-sand-block.glb');

    // Prove the exact collision precondition: identical vertex count (48), index count (72),
    // and identical coordinates at vertices 0, mid (24), and last (47), while maxY differs (0.1833 vs 0.55).
    for (const candidate of [terrainGrassBlock, terrainSandBlock]) {
      const pA = terrainGrass.getAttribute('position');
      const pB = candidate.getAttribute('position');
      expect(pA.count).toBe(48);
      expect(pB.count).toBe(pA.count);
      expect(candidate.getIndex()!.count).toBe(terrainGrass.getIndex()!.count);
      for (const sampleIdx of [0, pA.count >> 1, pA.count - 1]) {
        expect(pB.getX(sampleIdx)).toBeCloseTo(pA.getX(sampleIdx), 6);
        expect(pB.getY(sampleIdx)).toBeCloseTo(pA.getY(sampleIdx), 6);
        expect(pB.getZ(sampleIdx)).toBeCloseTo(pA.getZ(sampleIdx), 6);
      }
    }
    expect(maxYOfPositions(terrainGrass)).toBeCloseTo(0.1833, 3);
    expect(maxYOfPositions(terrainGrassBlock)).toBeCloseTo(0.55, 3);
    expect(maxYOfPositions(terrainSandBlock)).toBeCloseTo(0.55, 3);

    // Order 1: shorter (0.1833) cached BEFORE taller (0.55) with Stage/Mode 2 road options.
    clearCreaseEdgesCache();
    const shortFirstGrassEdges = buildCleanCreaseEdgesGeometry(terrainGrass, 32, 0.14, true);
    const shortFirstBlockEdges = buildCleanCreaseEdgesGeometry(terrainGrassBlock, 32, 0.14, true);
    const shortFirstSandEdges = buildCleanCreaseEdgesGeometry(terrainSandBlock, 32, 0.14, true);

    // terrain-grass (0.1833 <= 0.225): 4 top perimeter edges (8 vertices) at Y ~= 0.1833; vertical foundation seams skipped.
    expect(shortFirstGrassEdges.getAttribute('position').count).toBe(8);
    expect(maxYOfPositions(shortFirstGrassEdges)).toBeCloseTo(0.1833, 3);

    // terrain-grass-block & terrain-sand-block (0.55 > 0.225): 4 top edges + 4 vertical corner edges (16 vertices) reaching Y = 0.55.
    expect(shortFirstBlockEdges.getAttribute('position').count).toBe(16);
    expect(maxYOfPositions(shortFirstBlockEdges)).toBeCloseTo(0.55, 3);
    expect(shortFirstSandEdges.getAttribute('position').count).toBe(16);
    expect(maxYOfPositions(shortFirstSandEdges)).toBeCloseTo(0.55, 3);
    expect(
      Array.from(shortFirstSandEdges.getAttribute('position').array as Float32Array),
    ).toEqual(Array.from(shortFirstBlockEdges.getAttribute('position').array as Float32Array));

    // Order 2: taller (0.55) cached BEFORE shorter (0.1833).
    clearCreaseEdgesCache();
    const tallFirstBlockEdges = buildCleanCreaseEdgesGeometry(terrainGrassBlock, 32, 0.14, true);
    const tallFirstGrassEdges = buildCleanCreaseEdgesGeometry(terrainGrass, 32, 0.14, true);
    expect(tallFirstBlockEdges.getAttribute('position').count).toBe(16);
    expect(maxYOfPositions(tallFirstBlockEdges)).toBeCloseTo(0.55, 3);
    expect(tallFirstGrassEdges.getAttribute('position').count).toBe(8);
    expect(maxYOfPositions(tallFirstGrassEdges)).toBeCloseTo(0.1833, 3);

    // Option variants on the exact same geometry object must also never cross-contaminate.
    const fullBoxEdges = buildCleanCreaseEdgesGeometry(terrainGrassBlock, 32, 0.14, false);
    const longOnlyEdges = buildCleanCreaseEdgesGeometry(terrainGrassBlock, 32, 0.6, false);
    expect(fullBoxEdges.getAttribute('position').count).toBe(24);
    expect(longOnlyEdges.getAttribute('position').count).toBe(16);

    // Identical position buffer with different index connectivity must also never falsely reuse.
    const truncatedIndexGeo = new THREE.BufferGeometry();
    truncatedIndexGeo.setAttribute('position', terrainGrassBlock.getAttribute('position'));
    const fullIndices = terrainGrassBlock.getIndex()!;
    const rewired = new Uint16Array(fullIndices.count);
    rewired.set(fullIndices.array as ArrayLike<number>);
    // Collapse the last 6 faces into degenerate triangles while preserving index count & endpoints.
    for (let i = 18; i < rewired.length; i += 1) {
      rewired[i] = 0;
    }
    truncatedIndexGeo.setIndex(new THREE.BufferAttribute(rewired, 1));
    const rewiredEdges = buildCleanCreaseEdgesGeometry(truncatedIndexGeo, 32, 0.14, false);
    expect(rewiredEdges.getAttribute('position').count).toBeLessThan(
      fullBoxEdges.getAttribute('position').count,
    );

    disposeObject3DResources([
      new THREE.LineSegments(shortFirstGrassEdges),
      new THREE.LineSegments(shortFirstBlockEdges),
      new THREE.LineSegments(shortFirstSandEdges),
      new THREE.LineSegments(tallFirstBlockEdges),
      new THREE.LineSegments(tallFirstGrassEdges),
      new THREE.LineSegments(fullBoxEdges),
      new THREE.LineSegments(longOnlyEdges),
      new THREE.LineSegments(rewiredEdges),
    ]);
    terrainGrass.dispose();
    terrainGrassBlock.dispose();
    terrainSandBlock.dispose();
    truncatedIndexGeo.dispose();
  });
});
