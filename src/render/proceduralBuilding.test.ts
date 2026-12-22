import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { generateBuildingDescriptor, type BuildingDescriptor } from '../city/buildings.js';
import { disposeObject3DResources } from './dispose.js';
import { createGraphicStyle } from './graphicStyle.js';
import { createProceduralBuilding, styleProceduralBuilding } from './proceduralBuilding.js';

const sample: BuildingDescriptor = {
  ...generateBuildingDescriptor('visual-test', { x: 7, z: 2 }, 'building-rowhouse'),
  footprint: { minX: -0.29, maxX: 0.35, minZ: -0.41, maxZ: 0.35 },
  wallHeight: 0.72,
  storeys: 2,
  windowBays: 3,
  streetDetail: 'awning',
};

function mesh(root: THREE.Group, name: string) {
  const child = root.getObjectByName(name);
  if (!(child instanceof THREE.Mesh)) throw new Error(`Missing mesh: ${name}`);
  return child as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

describe('shared procedural building visual', () => {
  it.each(['gable', 'hip', 'parapet'] as const)('builds a closed %s cap at the offset wall extents', form => {
    const overhang = form === 'parapet' ? 0.02 : 0.058;
    const height = form === 'parapet' ? 0.072 : 0.21;
    const root = createProceduralBuilding({ ...sample, roof: { form, overhang, height } });
    const walls = new THREE.Box3().setFromObject(mesh(root, 'building-walls'));
    const roof = mesh(root, 'building-roof');
    const cap = new THREE.Box3().setFromObject(roof);
    expect(walls.min.y).toBe(0);
    expect(walls.min.x).toBeCloseTo(sample.footprint.minX);
    expect(walls.max.x).toBeCloseTo(sample.footprint.maxX);
    expect(walls.min.z).toBeCloseTo(sample.footprint.minZ);
    expect(walls.max.z).toBeCloseTo(sample.footprint.maxZ);
    expect(cap.min.x).toBeCloseTo(walls.min.x - overhang);
    expect(cap.max.x).toBeCloseTo(walls.max.x + overhang);
    expect(cap.min.z).toBeCloseTo(walls.min.z - overhang);
    expect(cap.max.z).toBeCloseTo(walls.max.z + overhang);
    expect(cap.max.y).toBeCloseTo(sample.wallHeight + height);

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
    for (const structure of [mesh(root, 'building-walls'), roof]) {
      expect(structure.getObjectByName('graphic-hull')).toBeDefined();
      expect(structure.getObjectByName('graphic-creases')).toBeDefined();
    }
    expect(mesh(root, 'building-frames').children).toHaveLength(0);
    disposeObject3DResources([root]);
    style.dispose();
  });

  it('cuts the entry and upper windows into the -Z wall rather than placing them on a solid facade', () => {
    const root = createProceduralBuilding(sample);
    const walls = mesh(root, 'building-walls');
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, 1));
    const { minX, maxX, minZ } = sample.footprint;
    const width = maxX - minX;
    const cx = (minX + maxX) / 2;
    const hit = (x: number, y: number) => {
      ray.ray.origin.set(x, y, minZ - 1);
      return ray.intersectObject(walls, false)[0]?.point.z;
    };
    const floor = sample.wallHeight / sample.storeys;
    expect(hit(cx + width * 0.43, floor * 0.38)).toBeCloseTo(minZ);
    expect(hit(cx + width * 0.28, floor * 0.38)).toBeCloseTo(minZ + 0.046);
    expect(hit(cx, floor * 1.55)).toBeCloseTo(minZ + 0.023);
    expect(hit(cx, floor * 1.88)).toBeCloseTo(minZ);
    expect(mesh(root, 'building-warm-light').material.userData.celSurface).toBe('glow');
    disposeObject3DResources([root]);
  });

  it('bakes crevices and lifts accents by default, keeping the bake alive through cel styling', () => {
    const descriptor = { ...sample, palette: { ...sample.palette, accent: 0xa34e50 } };
    const root = createProceduralBuilding(descriptor);
    const repeat = createProceduralBuilding(descriptor);
    expect(mesh(root, 'building-accents').material.color.getHex()).toBe(0xce543e);
    const wall = mesh(root, 'building-walls');
    const map = wall.material.map as THREE.DataTexture;
    expect(map).toBeInstanceOf(THREE.DataTexture);
    expect(map.colorSpace).toBe(THREE.NoColorSpace);
    const { data, width, height } = map.image;
    if (!data) throw new Error('Missing wall bake pixels');
    const albedo = (x: number, y: number) => Number(data[(y * width + x) * 4]);
    const openWall = albedo(0, Math.floor(height / 2));
    expect(openWall).toBe(255);
    expect(albedo(0, 0)).toBeLessThan(openWall);         // Base
    expect(albedo(0, height - 1)).toBeLessThan(openWall); // Eave
    expect(albedo(3, height / 2)).toBeLessThan(openWall); // Recessed jamb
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

  it('continues a recessed corner shop around the street-facing side', () => {
    const descriptor: BuildingDescriptor = {
      ...generateBuildingDescriptor('visual-test', { x: 7, z: 2 }, 'building-corner-house'),
      streetDetail: 'lit-storefront',
    };
    const { footprint: { maxX, minZ, maxZ }, wallHeight, storeys } = descriptor;
    const floor = wallHeight / storeys;
    const root = createProceduralBuilding(descriptor);
    const sideRay = new THREE.Raycaster(
      new THREE.Vector3(maxX + 1, floor * 0.38, (minZ + maxZ) / 2),
      new THREE.Vector3(-1, 0, 0),
    );
    const glass = mesh(root, 'building-glass');
    const glow = mesh(root, 'building-warm-light');
    expect(sideRay.intersectObject(glass, false)[0]?.point.x).toBeCloseTo(maxX - 0.037);

    const { minX } = descriptor.footprint;
    const x = (minX + maxX) / 2 + (maxX - minX) * 0.28;
    const frontRay = new THREE.Raycaster(new THREE.Vector3(x, floor * 0.38, minZ - 1), new THREE.Vector3(0, 0, 1));
    expect(frontRay.intersectObject(glass, false)[0]?.point.z).toBeCloseTo(minZ + 0.037);
    // The front remains reflective at eye level, with the light in its transom.
    const firstGlow = () => frontRay.intersectObject(glow, false)[0]?.point.z ?? Infinity;
    expect(firstGlow()).toBeGreaterThan(minZ + 0.037);
    frontRay.ray.origin.y = floor * 0.615;
    expect(firstGlow()).toBeCloseTo(minZ + 0.035);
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
