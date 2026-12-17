import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { describe, expect, it, vi } from 'vitest';
import {
  computeGridSceneBounds,
  createGraphicStyle,
  defaultGraphicPreset,
  getPieceGraphicRole,
} from './graphicStyle.js';
import { ROAD_BLOCK_CATALOG, type RoadBlockPieceDefinition } from '../city/catalog.js';

describe('prototype graphic style', () => {
  it.each([
    ['shadowmap_pars_fragment', 'missing Lambert anchor'],
    ['lights_lambert_fragment', 'missing Lambert lighting block'],
    ['envmap_fragment', 'missing Lambert lighting block'],
  ])('fails explicitly when the Lambert %s include is missing', (chunk, diagnostic) => {
    const style = createGraphicStyle();
    const scene = new THREE.Scene();
    style.setupScene(scene, 5);
    const ground = scene.getObjectByName('graphic-ground') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    const shader = {
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader.replace(`#include <${chunk}>`, ''),
      uniforms: {},
    } as Parameters<THREE.Material['onBeforeCompile']>[0];
    try {
      expect(() => ground.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)).toThrow(diagnostic);
    } finally {
      style.dispose();
    }
  });

  it('caches welded hulls and cel materials without altering source colors, maps or normals', () => {
    const style = createGraphicStyle();
    const geometry = new THREE.BoxGeometry(); // separate positions/normals at each face
    const map = new THREE.Texture();
    map.colorSpace = THREE.SRGBColorSpace;
    const source = new THREE.MeshStandardMaterial({ color: '#c67551', map });
    const mesh = new THREE.Mesh(geometry, source);
    const sameRole = mesh.clone();
    const copy = mesh.clone();
    style.style(mesh, 'hero');
    style.style(sameRole, 'hero');
    style.style(copy, 'prop');
    style.style(mesh, 'hero');

    const hull = mesh.getObjectByName('graphic-hull') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const propHull = copy.getObjectByName('graphic-hull') as typeof hull;
    const cel = mesh.material as unknown as THREE.MeshLambertMaterial;
    expect(mesh.children).toHaveLength(2);
    expect(cel).toBe(sameRole.material);
    expect(cel.color.equals(source.color)).toBe(true);
    expect(cel.map).toBe(map);
    expect(cel.map?.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(geometry.hasAttribute('aOutlineNormal')).toBe(false);
    expect(hull.geometry).toBe(propHull.geometry);
    expect(hull.material.side).toBe(THREE.BackSide);
    expect(hull.castShadow || hull.receiveShadow).toBe(false);
    expect(mesh.castShadow && mesh.receiveShadow).toBe(true);
    const normal = hull.geometry.getAttribute('aOutlineNormal');
    expect(normal.count).toBe(8);
    for (let i = 0; i < normal.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(hull.geometry.getAttribute('position'), i);
      const n = new THREE.Vector3().fromBufferAttribute(normal, i);
      expect(n.length()).toBeCloseTo(1);
      expect(p.dot(n)).toBeGreaterThan(0.75);
    }

    style.setViewportSize(251, 360);
    style.setPreset({ ...defaultGraphicPreset, heroWidth: 3.6 });
    expect(hull.material.uniforms.uViewportSize!.value.toArray()).toEqual([251, 360]);
    expect(hull.material.uniforms.uOutlineWidthPx!.value).toBe(3.6);
    expect(propHull.material.uniforms.uOutlineWidthPx!.value).toBe(defaultGraphicPreset.propWidth);
    const releaseHull = vi.fn();
    const releaseMap = vi.fn();
    hull.geometry.addEventListener('dispose', releaseHull);
    map.addEventListener('dispose', releaseMap);
    style.dispose();
    style.dispose();
    expect(releaseHull).toHaveBeenCalledTimes(1);
    expect(releaseMap).not.toHaveBeenCalled();
  });

  it('keeps card boundaries and interior curb creases, without ground hulls or tile perimeter ink', () => {
    const style = createGraphicStyle();
    const material = new THREE.MeshStandardMaterial();
    const card = new THREE.Mesh(new THREE.PlaneGeometry(), material);
    const tile = new THREE.Mesh(mergeGeometries([
      new THREE.BoxGeometry(1, 0.2, 1).translate(0, 0.1, 0),
      new THREE.BoxGeometry(0.6, 0.02, 0.6).translate(0, 0.21, 0),
    ]), material);
    style.style(card, 'prop');
    style.style(tile, 'ground');
    expect(card.getObjectByName('graphic-hull')).toBeUndefined();
    expect(tile.getObjectByName('graphic-hull')).toBeUndefined();
    const creases = (object: THREE.Mesh) =>
      (object.getObjectByName('graphic-creases') as THREE.LineSegments).geometry.getAttribute('position');
    expect(creases(card).count).toBe(8);
    const curb = creases(tile);
    expect(curb.count).toBeGreaterThan(0);
    for (let i = 0; i < curb.count; i++) {
      expect(Math.abs(curb.getX(i))).toBeLessThan(0.5);
      expect(Math.abs(curb.getZ(i))).toBeLessThan(0.5);
    }
    style.dispose();
  });

  it('removes paired reverse-wound ground faces without dropping curb ink or cast shadows', () => {
    const style = createGraphicStyle();
    const geometry = mergeGeometries([
      new THREE.BoxGeometry(1, 0.2, 1).translate(0, 0.1, 0),
      new THREE.BoxGeometry(0.6, 0.02, 0.6).translate(0, 0.21, 0),
    ]);
    const front = Array.from(geometry.getIndex()!.array);
    const paired = front.flatMap((a, i) => i % 3 === 0 ? [a, front[i + 1]!, front[i + 2]!,
      front[i + 1]!, a, front[i + 2]!] : []);
    geometry.setIndex(paired);
    const map = new THREE.Texture();
    const source = new THREE.MeshStandardMaterial({ color: '#333d66', map, side: THREE.DoubleSide });
    const tile = new THREE.Mesh(geometry, source);
    const neighbor = tile.clone();
    const prop = tile.clone();
    style.style(tile, 'ground');
    style.style(neighbor, 'ground');
    style.style(prop, 'prop');

    const material = tile.material as unknown as THREE.MeshLambertMaterial;
    expect(tile.geometry).not.toBe(geometry);
    expect(tile.geometry).toBe(neighbor.geometry);
    expect(Array.from(tile.geometry.getIndex()!.array)).toEqual(front);
    expect(Array.from(geometry.getIndex()!.array)).toEqual(paired);
    expect(Array.from(tile.geometry.getAttribute('uv').array)).toEqual(Array.from(geometry.getAttribute('uv').array));
    expect(material.color.equals(source.color)).toBe(true);
    expect(material.map).toBe(map);
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.shadowSide).toBe(THREE.BackSide);
    expect(material.polygonOffset).toBe(false);
    expect(tile.receiveShadow && tile.castShadow && prop.castShadow).toBe(true);
    expect(tile.getObjectByName('graphic-hull')).toBeUndefined();
    expect(tile.getObjectByName('graphic-creases')).toBeDefined();
    expect(prop.geometry).toBe(geometry);
    expect(prop.material.polygonOffset).toBe(true);
    expect(prop.material.shadowSide).toBeNull();
    style.dispose();
  });

  it('leaves deliberate back-face UVs intact on double-sided ground', () => {
    const style = createGraphicStyle();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0, 0, 0, 1, 1, 0, 0,
      0, 0, 0, 0, 0, 1, 1, 0, 0,
    ], 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0], 2));
    geometry.setIndex([0, 1, 2, 5, 4, 3]);
    const tile = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
    style.style(tile, 'ground');
    expect(tile.geometry).toBe(geometry);
    expect(tile.material.shadowSide).toBeNull();
    style.dispose();
  });

  it('updates existing rigs with the same preset used for renderer parity', () => {
    const style = createGraphicStyle();
    const scene = new THREE.Scene();
    style.setupScene(scene, 5);
    style.setupScene(scene, 5);
    const sun = scene.getObjectByName('graphic-sun') as THREE.DirectionalLight;
    expect(scene.children.filter(o => o instanceof THREE.DirectionalLight)).toEqual([sun]);
    expect(scene.children.filter(o => o instanceof THREE.HemisphereLight)).toHaveLength(1);
    const preset = { ...defaultGraphicPreset, sunElevation: 52, skyHorizon: '#ffddab', toneMapping: 'neutral' as const };
    style.setPreset(preset);
    expect(sun.position.angleTo(new THREE.Vector3(0, 1, 0))).toBeCloseTo(THREE.MathUtils.degToRad(38));
    expect(scene.fog?.color.getHexString()).toBe('ffddab');
    expect(sun.shadow.camera.left).toBeCloseTo(-5.8);
    expect(sun.shadow.mapSize.toArray()).toEqual([2048, 2048]);
    const renderer = { shadowMap: {} } as THREE.WebGLRenderer;
    style.configureRenderer(renderer);
    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(renderer.toneMapping).toBe(THREE.NeutralToneMapping);
    expect(renderer.toneMappingExposure).toBe(1);
    expect(renderer.shadowMap).toEqual({ enabled: true, type: THREE.PCFShadowMap });
    style.dispose();
  });

  it('fits street casters in light space and keeps Builder shadow coverage unchanged', () => {
    const builder = createGraphicStyle();
    const race = createGraphicStyle();
    const overview = new THREE.Scene();
    const chase = new THREE.Scene();
    const center = new THREE.Vector3(18, 0, -11);
    builder.setupScene(overview, 8);
    race.setupScene(chase, 8);
    builder.syncSceneBounds(overview, center, 8);
    race.syncSceneBounds(chase, center, 8);
    const streetBounds = new THREE.Box3(new THREE.Vector3(16, 0, -13), new THREE.Vector3(20, 0.5, -9));
    const offGridTree = new THREE.Box3(new THREE.Vector3(14, 0, -12), new THREE.Vector3(15, 1.5, -11));
    const shadow = (scene: THREE.Scene) => (scene.getObjectByName('graphic-sun') as THREE.DirectionalLight).shadow;
    const coverage = (scene: THREE.Scene) => {
      const ground = scene.getObjectByName('graphic-ground') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
      const shader = {
        vertexShader: THREE.ShaderLib.lambert.vertexShader,
        fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
        uniforms: {},
      } as Parameters<THREE.Material['onBeforeCompile']>[0];
      ground.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      return shader.uniforms.uStreetShadowCoverage!.value;
    };
    try {
      race.fitStreetShadows(chase, [streetBounds, offGridTree]);
      const street = shadow(chase);
      const overviewShadow = shadow(overview);
      expect(street.mapSize).toEqual(overviewShadow.mapSize);
      expect(street.autoUpdate).toBe(true);
      expect(overviewShadow.camera.top).toBeCloseTo(8 * 1.16);
      expect(coverage(overview)).toBe(0);
      expect(coverage(chase)).toBe(1);
      for (const elevation of [22, 38]) {
        race.setPreset({ ...defaultGraphicPreset, sunElevation: elevation });
        const camera = street.camera;
        expect(camera.right - camera.left).toBeLessThan(overviewShadow.camera.right - overviewShadow.camera.left);
        expect(camera.top - camera.bottom).toBeLessThan(overviewShadow.camera.top - overviewShadow.camera.bottom);
        for (const bounds of [streetBounds, offGridTree]) {
          const box = bounds.clone().applyMatrix4(camera.matrixWorldInverse);
          expect(box.min.x).toBeGreaterThan(camera.left);
          expect(box.max.x).toBeLessThan(camera.right);
          expect(box.min.y).toBeGreaterThan(camera.bottom);
          expect(box.max.y).toBeLessThan(camera.top);
        }
      }
    } finally {
      builder.dispose();
      race.dispose();
    }
  });

  it('maps catalog pieces to graphic roles and syncs scene bounds cleanly', () => {
    expect(getPieceGraphicRole(ROAD_BLOCK_CATALOG['pavement-road'])).toBe('ground');
    expect(getPieceGraphicRole(ROAD_BLOCK_CATALOG['terrain-grass'])).toBe('ground');
    expect(getPieceGraphicRole(ROAD_BLOCK_CATALOG['building-rowhouse'])).toBe('structure');
    expect(getPieceGraphicRole(ROAD_BLOCK_CATALOG['tree-oak-fall'])).toBe('foliage');
    const propPiece: RoadBlockPieceDefinition = {
      ...ROAD_BLOCK_CATALOG['terrain-grass'],
      id: 'rocks-grey' as RoadBlockPieceDefinition['id'],
      modelUrl: '/assets/kenney/road-block-kit/rocks-grey.glb',
    };
    expect(getPieceGraphicRole(propPiece)).toBe('prop');

    const computed = computeGridSceneBounds({ minX: -2, maxX: 4, minZ: -1, maxZ: 3 }, 1);
    expect(computed.center.toArray()).toEqual([1, 0, 1]);
    expect(computed.radius).toBeGreaterThan(5);

    const style = createGraphicStyle();
    const scene = new THREE.Scene();
    style.setupScene(scene, 4);
    style.syncSceneBounds(scene, computed.center, computed.radius);

    const ground = scene.getObjectByName('graphic-ground') as THREE.Mesh;
    const sun = scene.getObjectByName('graphic-sun') as THREE.DirectionalLight;
    expect(ground.position.x).toBe(1);
    expect(ground.position.z).toBe(1);
    expect(sun.target.position.toArray()).toEqual([1, 0, 1]);
    expect((scene.fog as THREE.Fog).near).toBeGreaterThanOrEqual(6);
    expect((scene.fog as THREE.Fog).far).toBeGreaterThan((scene.fog as THREE.Fog).near);
    style.dispose();
  });

  it('styles foliage with silhouette hulls and zero interior creases, and preserves no-op raycasting on clones', () => {
    const style = createGraphicStyle();
    const canopy = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.6, 1),
      new THREE.MeshStandardMaterial({ color: '#ff9241' }),
    );
    const treeRoot = new THREE.Group();
    treeRoot.add(canopy);
    style.style(treeRoot, 'foliage');

    expect(canopy.getObjectByName('graphic-hull')).toBeDefined();
    expect(canopy.getObjectByName('graphic-creases')).toBeUndefined();

    const building = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 0.8, 0.8),
      new THREE.MeshStandardMaterial({ color: '#f3efe6' }),
    );
    const houseRoot = new THREE.Group();
    houseRoot.add(building);
    style.style(houseRoot, 'structure');
    expect(building.getObjectByName('graphic-hull')).toBeDefined();
    expect(building.getObjectByName('graphic-creases')).toBeDefined();

    // Cloning styled templates must NOT restore Three.js default raycast on hull/crease overlays.
    const clonedHouse = houseRoot.clone(true);
    const raycaster = new THREE.Raycaster();
    raycaster.set(new THREE.Vector3(0, 0, 3), new THREE.Vector3(0, 0, -1));
    const hits = raycaster.intersectObject(clonedHouse, true);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.object.name !== 'graphic-hull' && hit.object.name !== 'graphic-creases')).toBe(true);

    // Adjacent miss ray within Line.threshold (1.0) must not hit cloned graphic-creases!
    raycaster.set(new THREE.Vector3(0.75, 0, 3), new THREE.Vector3(0, 0, -1));
    expect(raycaster.intersectObject(clonedHouse, true)).toEqual([]);

    style.dispose();
  });
});
