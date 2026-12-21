import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGraphicStyle } from '../render/graphicStyle.js';
import { CAR_PAINTS } from './carPaint.js';
import { CAR_ARCHETYPES } from './cars.js';
import { createFamilyCar } from './familyCar.js';

const { width, length, height } = CAR_ARCHETYPES.family;
const [blue, green] = CAR_PAINTS.family;
const boundsOf = (object: THREE.Object3D) => new THREE.Box3().setFromObject(object, true);
const build = (color = blue.color) => createFamilyCar(color, width, length, height);
const point = (x: number, y: number, z: number) =>
  new THREE.Vector3(x * width / 150, (y + 1) * height / 122, z * length / 375);
type Shell = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
const shell = (car: THREE.Group, part: string) => car.getObjectByName(`folded-${part}`) as Shell;

describe('Family Car card pattern', () => {
  it('fits the collider and tucks all four tires into real cut arches', () => {
    const car = build();
    const bounds = boundsOf(car);
    expect(bounds.min.toArray()).toEqual([expect.closeTo(-width / 2, 6), expect.closeTo(0, 6), expect.closeTo(-length / 2, 6)]);
    expect(bounds.max.x).toBeCloseTo(width / 2, 6);
    expect(bounds.max.z).toBeCloseTo(length / 2, 6);
    const tires = car.children.filter(part => part.name === 'tire');
    expect(tires).toHaveLength(4);
    for (const tire of tires) {
      const { min, max } = boundsOf(tire);
      expect(min.y).toBeCloseTo(0, 6);
      const center = boundsOf(tire).getCenter(new THREE.Vector3());
      const side = Math.sign(center.x);
      const axle = new THREE.Raycaster(new THREE.Vector3(side * width, center.y, center.z), new THREE.Vector3(-side, 0, 0));
      const tireHit = axle.intersectObject(tire, false)[0]!;
      expect(tireHit.point.x * side).toBeGreaterThan(.4 * width);
      expect(axle.intersectObject(shell(car, 'chassis'), false)[0]!.point.x * side).toBeLessThan(.3 * width);
      axle.ray.origin.y = max.y + 4 * height / 122;
      expect(axle.intersectObject(shell(car, 'chassis'), false)[0]!.point.x * side).toBeGreaterThan(tireHit.point.x * side);
    }
  });

  it.each(['chassis', 'cabin'])('keeps the %s a closed, outward-wound indexed shell', part => {
    const mesh = shell(build(), part);
    const index = mesh.geometry.getIndex()!;
    const position = mesh.geometry.getAttribute('position');
    const edges = new Map<string, number[]>();
    let volume = 0;
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      const [a, b, c] = ids.map(j => new THREE.Vector3().fromBufferAttribute(position, j));
      expect(b!.clone().sub(a!).cross(c!.clone().sub(a!)).lengthSq()).toBeGreaterThan(0);
      volume += a!.dot(b!.clone().cross(c!)) / 6;
      for (let j = 0; j < 3; j++) {
        const u = ids[j]!, v = ids[(j + 1) % 3]!;
        const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
        const uses = edges.get(key) ?? [];
        uses.push(Math.sign(v - u));
        edges.set(key, uses);
      }
    }
    expect([...edges].filter(([, uses]) => uses.length !== 2 || uses[0] === uses[1])).toEqual([]);
    expect(volume).toBeGreaterThan(0);
    expect((mesh.getObjectByName('ink-creases') as THREE.LineSegments).geometry.getAttribute('position').count)
      .toBeGreaterThan(0);
  });

  it('keeps the saloon profile, straight flanks and a low boot lip', () => {
    const car = build();
    const roof = boundsOf(shell(car, 'cabin')).max.y;
    const wheels = car.children.filter(part => part.name === 'tire');
    const centres = wheels.map(wheel => boundsOf(wheel).getCenter(new THREE.Vector3()).z / length + .5);
    expect(Math.min(...centres)).toBeCloseTo(.16, 2);
    expect(Math.max(...centres)).toBeCloseTo(.78, 2);
    expect(roof).toBeCloseTo(height, 6);
    const down = new THREE.Raycaster(point(0, 200, 178), new THREE.Vector3(0, -1, 0));
    const lip = down.intersectObject(car.getObjectByName('family-hardware')!, false)[0]!.point.y;
    const boot = down.intersectObject(shell(car, 'chassis'), false)[0]!.point.y;
    expect(lip - boot).toBeGreaterThan(0);
    expect(lip - boot).toBeLessThan(5 * height / 122);
    const flank = (z: number) => new THREE.Raycaster(point(150, 61, z), new THREE.Vector3(-1, 0, 0))
      .intersectObject(shell(car, 'chassis'), false)[0]!.point.x;
    for (const z of [-127, 104]) expect(Math.abs(flank(z) - flank(0))).toBeLessThan(.01 * width);
  });

  it('keeps the boot and twin rear light clusters distinct from a low chase view', () => {
    const car = build();
    const hardware = car.getObjectByName('family-hardware') as Shell;
    const ray = new THREE.Raycaster(point(0, 52, 280), new THREE.Vector3(0, 0, -1));
    for (const [x, material] of [[-42, 'crimson lens'], [0, 'silver enamel'], [42, 'crimson lens']] as const) {
      ray.ray.origin.x = x * width / 150;
      const hit = ray.intersectObject(hardware, false)[0]!;
      expect(hardware.material[hit.face!.materialIndex]!.name).toBe(material);
      expect(hit.point.z).toBeLessThan(length / 2);
    }
  });

  it.each(CAR_PAINTS.family)('covers the body panels in $name and retains silver trim and charcoal bumpers', ({ color }) => {
    const car = build(color);
    const body = shell(car, 'chassis'), cabin = shell(car, 'cabin');
    const hardware = car.getObjectByName('family-hardware') as Shell;
    const materialAt = (mesh: Shell, origin: [number, number, number], direction: [number, number, number]) => {
      const [x, y, z] = origin;
      const ray = new THREE.Raycaster(point(x, y, z), new THREE.Vector3(...direction));
      const hit = ray.intersectObject(mesh, false)[0]!;
      return mesh.material[hit.face!.materialIndex]!;
    };
    for (const [panel, mesh, origin, direction] of [
      ['hood', body, [0, 200, -130], [0, -1, 0]],
      ['shoulder', body, [68, 200, 0], [0, -1, 0]],
      ['boot lid', body, [0, 200, 148], [0, -1, 0]],
      ['roof', cabin, [0, 200, 0], [0, -1, 0]],
      ['front door', body, [100, 45, -40], [-1, 0, 0]],
      ['rear door', body, [-100, 45, 50], [1, 0, 0]],
      ['front fascia', body, [0, 66, -230], [0, 0, 1]],
      ['rear fascia', body, [0, 67, 230], [0, 0, -1]],
    ] satisfies [string, Shell, [number, number, number], [number, number, number]][]) {
      const mat = materialAt(mesh, origin, direction);
      expect(mat.color.getHex(), panel).toBe(color);
      expect(mat.roughness, panel).toBeGreaterThanOrEqual(.8);
    }
    expect(materialAt(body, [100, 73.2, 0], [-1, 0, 0]).name).toBe('silver enamel');
    for (const end of [-1, 1]) {
      expect(materialAt(hardware, [0, 33, end * 230], [0, 0, -end]).name).toBe('graphite trim');
    }
  });

  it.each(CAR_PAINTS.family)('carries paired coachlines on both sides of the $name saloon', ({ color }) => {
    const car = build(color);
    const lines = car.getObjectByName('family-panel-lines') as Shell;
    for (const side of [-1, 1]) {
      const probe = (y: number) => {
        const ray = new THREE.Raycaster(point(side * 150, y, 0), new THREE.Vector3(-side, 0, 0));
        const hit = ray.intersectObjects([shell(car, 'chassis'), lines], false)[0]!;
        return (hit.object as Shell).material[hit.face!.materialIndex]!;
      };
      const upper = probe(69.9);
      expect(upper.name).toBe('coachline');
      expect(upper.color.getHex()).toBe(0xd7b675);
      expect(probe(68.9).name).toBe('player paint');
      expect(probe(67.6)).toBe(upper);
    }
  });

  it('uses shared cel/ink for the shell, glazing and tail lights', () => {
    const car = build(green.color);
    const style = createGraphicStyle();
    try {
      style.style(car, 'hero');
      const body = shell(car, 'chassis'), cabin = shell(car, 'cabin');
      expect(body.getObjectByName('graphic-hull')).toBeDefined();
      expect(body.getObjectByName('graphic-creases')).toBeDefined();
      const glass = cabin.material.find(mat => mat.name === 'smoked glazing')!;
      expect(glass).toBeInstanceOf(THREE.MeshLambertMaterial);
      expect(glass.transparent).toBe(true);
      expect(glass.depthWrite).toBe(false);
      expect(glass.opacity).toBeLessThan(1);
      const hardware = car.getObjectByName('family-hardware') as Shell;
      expect(hardware.material.find(mat => mat.name === 'crimson lens')?.customProgramCacheKey()).toContain('-glow-');
    } finally {
      style.dispose();
    }
  });
});
