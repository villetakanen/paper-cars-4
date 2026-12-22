import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BUILDING_BLOCK_PIECES } from '../city/catalog.js';
import { generateBuildingDescriptor } from '../city/buildings.js';
import { disposeObject3DResources } from './dispose.js';
import { createGraphicStyle } from './graphicStyle.js';
import { createProceduralBuilding, styleProceduralBuilding } from './proceduralBuilding.js';

const sample = generateBuildingDescriptor('visual-test', { x: 7, z: 2 }, 'building-rowhouse');

function mesh(root: THREE.Group, name: string) {
  const child = root.getObjectByName(name);
  if (!(child instanceof THREE.Mesh)) throw new Error(`Missing mesh: ${name}`);
  return child as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

describe('shared procedural building visual', () => {
  it.each(BUILDING_BLOCK_PIECES)('keeps $label grounded on its own offset lot with batched ink', piece => {
    const descriptor = generateBuildingDescriptor('harbor', { x: -3, z: 1 }, piece.generatedBuildingStyle!);
    const root = createProceduralBuilding(descriptor);
    const walls = mesh(root, 'building-walls');
    const baseVertices = walls.geometry.getAttribute('position');
    const foundation = new THREE.Box3();
    for (let i = 0; i < baseVertices.count; i++) {
      if (baseVertices.getY(i) === 0) foundation.expandByPoint(new THREE.Vector3().fromBufferAttribute(baseVertices, i));
    }
    const { minX, maxX, minZ, maxZ } = descriptor.footprint;
    expect(foundation.min.x).toBeCloseTo(minX);
    expect(foundation.min.z).toBeCloseTo(minZ);
    expect(foundation.max.x).toBeCloseTo(maxX);
    expect(foundation.max.z).toBeCloseTo(maxZ);
    expect(root.children.length).toBeLessThanOrEqual(5);
    expect(new THREE.Box3().setFromObject(root).min.y).toBe(0);
    const roof = mesh(root, 'building-roof');
    expect(new THREE.Box3().setFromObject(roof).max.y).toBeGreaterThan(descriptor.wallHeight);
    // Weld the hard-normal splits by position. Every triangle edge in a closed
    // cap must have exactly one oppositely wound neighbour, including the ridge.
    const positions = roof.geometry.getAttribute('position');
    const index = roof.geometry.getIndex()!;
    const vertex = (i: number) => new THREE.Vector3().fromBufferAttribute(positions, index.getX(i)).toArray().join(',');
    const edges = new Map<string, number[]>();
    for (let i = 0; i < index.count; i += 3) {
      const corners = [vertex(i), vertex(i + 1), vertex(i + 2)];
      for (let j = 0; j < 3; j++) {
        const a = corners[j]!, b = corners[(j + 1) % 3]!;
        expect(a).not.toBe(b);
        const forward = a < b;
        const key = forward ? `${a}/${b}` : `${b}/${a}`;
        const uses = edges.get(key) ?? [];
        uses.push(forward ? 1 : -1);
        edges.set(key, uses);
      }
    }
    for (const uses of edges.values()) expect(uses.sort()).toEqual([-1, 1]);

    const style = createGraphicStyle();
    styleProceduralBuilding(root, style);
    for (const structure of [walls, roof]) {
      expect(structure.getObjectByName('graphic-hull')).toBeDefined();
      expect(structure.getObjectByName('graphic-creases')).toBeDefined();
    }
    expect(mesh(root, 'building-frames').children).toHaveLength(0);
    disposeObject3DResources([root]);
    style.dispose();
  });

  it('balances paint separately from pavement, glazing and illuminated transoms', () => {
    const root = createProceduralBuilding(generateBuildingDescriptor('harbor', { x: 1, z: -1 }, 'building-shopfront'));
    const style = createGraphicStyle();
    for (const part of styleProceduralBuilding(root, style)) {
      const shader = {
        vertexShader: THREE.ShaderLib.lambert.vertexShader,
        fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
        uniforms: {},
      } as Parameters<THREE.Material['onBeforeCompile']>[0];
      (part.material as THREE.Material).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      const painted = ['building-walls', 'building-roof', 'building-frames'].includes(part.name);
      expect(shader.uniforms.uBalanceBuildingLight!.value).toBe(painted ? 1 : 0);
      expect(shader.uniforms.uGradePavement!.value).toBe(0);
    }
    disposeObject3DResources([root]);
    style.dispose();
  });

  it('keeps the contact shading alive through cel styling', () => {
    const root = createProceduralBuilding(sample);
    const repeat = createProceduralBuilding(sample);
    const wall = mesh(root, 'building-walls');
    const map = wall.material.map as THREE.DataTexture;
    expect(map).toBeInstanceOf(THREE.DataTexture);
    expect(map.colorSpace).toBe(THREE.NoColorSpace);
    const { data, width, height } = map.image;
    if (!data) throw new Error('Missing wall bake pixels');
    const albedo = (x: number, y: number) => Number(data[(y * width + x) * 4]);
    expect(albedo(0, 0)).toBeLessThan(albedo(0, height - 1));
    expect(wall.geometry.getAttribute('uv').count).toBe(wall.geometry.getAttribute('position').count);
    expect((mesh(repeat, 'building-walls').material.map as THREE.DataTexture).image.data).toEqual(data);
    expect(mesh(repeat, 'building-walls').material.map).not.toBe(map);
    const style = createGraphicStyle();
    const sourceDisposed = vi.spyOn(wall.material, 'dispose');
    const mapDisposed = vi.spyOn(map, 'dispose');
    styleProceduralBuilding(root, style);
    expect(wall.material).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(wall.material.map).toBe(map);
    expect(sourceDisposed).toHaveBeenCalledOnce();
    expect(mapDisposed).not.toHaveBeenCalled();
    disposeObject3DResources([root, repeat]);
    style.dispose();
    expect(mapDisposed).toHaveBeenCalledTimes(1);
  });

  it('wraps the market glazing around both side streets with lit transoms under the awning', () => {
    const descriptor = generateBuildingDescriptor('visual-test', { x: 7, z: 2 }, 'building-shopfront');
    const { minX, maxX, minZ, maxZ } = descriptor.footprint;
    const root = createProceduralBuilding(descriptor);
    const glass = mesh(root, 'building-glass');
    const glow = mesh(root, 'building-warm-light');
    for (const side of [-1, 1]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(side, .09, (minZ + maxZ) / 2 + .05), new THREE.Vector3(-side, 0, 0));
      expect(ray.intersectObject(glass, false)[0]?.point.x).toBeCloseTo(side > 0 ? maxX + .007 : minX - .007);
    }
    const x = maxX - (.3 + ((maxX - minX) * 16 - .6) / descriptor.windowBays / 2) / 16;
    const front = new THREE.Raycaster(new THREE.Vector3(x, .07, minZ - 1), new THREE.Vector3(0, 0, 1));
    expect(front.intersectObject(glass, false)).not.toHaveLength(0);
    expect(front.intersectObject(glow, false)).toHaveLength(0);
    front.ray.origin.y = .14;
    expect(front.intersectObject(glow, false)).not.toHaveLength(0);
    disposeObject3DResources([root]);
  });

  it('batches unstyled detail and creates reproducible but independently disposable resources', () => {
    const a = createProceduralBuilding(sample);
    const b = createProceduralBuilding(sample);
    expect(a.position.toArray()).toEqual([0, 0, 0]);
    expect(a.scale.toArray()).toEqual([1, 1, 1]);
    expect(a.children.length).toBeLessThanOrEqual(8);
    expect(a.children.map(x => x.name)).toEqual(b.children.map(x => x.name));
    const aDisposals = vi.fn(), bDisposals = vi.fn();
    for (const { name } of a.children) {
      const first = mesh(a, name), second = mesh(b, name);
      expect(first.children).toHaveLength(0);
      expect(first.geometry).not.toBe(second.geometry);
      expect(first.geometry.getAttribute('position').array).toEqual(second.geometry.getAttribute('position').array);
      expect(first.geometry.getIndex()?.array).toEqual(second.geometry.getIndex()?.array);
      expect(first.material).not.toBe(second.material);
      expect(first.material.color.toArray()).toEqual(second.material.color.toArray());
      if (name !== 'building-walls' && name !== 'building-roof') expect(first.userData.noHull).toBe(true);
      for (const resource of [first.geometry, first.material]) resource.addEventListener('dispose', aDisposals);
      for (const resource of [second.geometry, second.material]) resource.addEventListener('dispose', bDisposals);
    }
    disposeObject3DResources([a]);
    expect(aDisposals).toHaveBeenCalledTimes(a.children.length * 2);
    expect(bDisposals).not.toHaveBeenCalled();
    disposeObject3DResources([b]);
  });
});
