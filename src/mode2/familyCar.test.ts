import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGraphicStyle } from '../render/graphicStyle.js';
import { CAR_PAINTS } from './carPaint.js';
import { CAR_ARCHETYPES } from './cars.js';
import { createFamilyCar } from './familyCar.js';

const { width, length } = CAR_ARCHETYPES.family;
const [silver, navy] = CAR_PAINTS.family;
const boundsOf = (object: THREE.Object3D) => new THREE.Box3().setFromObject(object, true);
const build = (color = silver.color) => createFamilyCar(color, width, length);
type Shell = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
const shell = (car: THREE.Group, part: string) => car.getObjectByName(`folded-${part}`) as Shell;

describe('Family Car card pattern', () => {
  it('fits the collider and tucks all four tires into real cut arches', () => {
    const car = build();
    const bounds = boundsOf(car);
    expect(bounds.min.toArray()).toEqual([expect.closeTo(-width / 2, 6), expect.closeTo(-.001, 6), expect.closeTo(-length / 2, 6)]);
    expect(bounds.max.x).toBeCloseTo(width / 2, 6);
    expect(bounds.max.z).toBeCloseTo(length / 2, 6);
    const tires = car.children.filter(part => part.name === 'tire');
    expect(tires).toHaveLength(4);
    for (const tire of tires) {
      const { min, max } = boundsOf(tire);
      expect(min.y).toBeCloseTo(-.001, 6);
      const center = boundsOf(tire).getCenter(new THREE.Vector3());
      const side = Math.sign(center.x);
      const axle = new THREE.Raycaster(new THREE.Vector3(side * width, center.y, center.z), new THREE.Vector3(-side, 0, 0));
      const tireHit = axle.intersectObject(tire, false)[0]!;
      expect(tireHit.point.x * side).toBeGreaterThan(.06);
      expect(axle.intersectObject(shell(car, 'chassis'), false)[0]!.point.x * side).toBeLessThan(.045);
      axle.ray.origin.y = max.y + .004;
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

  it('keeps the boot and twin rear light clusters distinct from a low chase view', () => {
    const car = build();
    const hardware = car.getObjectByName('family-hardware') as Shell;
    const ray = new THREE.Raycaster(new THREE.Vector3(0, .052, .28), new THREE.Vector3(0, 0, -1));
    for (const [x, material] of [[-.042, 'crimson lens'], [0, 'silver enamel'], [.042, 'crimson lens']] as const) {
      ray.ray.origin.x = x;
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
      const ray = new THREE.Raycaster(new THREE.Vector3(x * width / 150, y * .001, z * length / 375), new THREE.Vector3(...direction));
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

  it.each([{ ...silver, side: -1 }, { ...navy, side: 1 }])('offsets the $name boot stripe to side $side', ({ color, side }) => {
    const lines = build(color).getObjectByName('family-panel-lines') as Shell;
    const deck = new THREE.Raycaster(new THREE.Vector3(side * 28 * width / 150, .24, 148 * length / 375), new THREE.Vector3(0, -1, 0));
    const stripe = deck.intersectObject(lines, false)[0]!;
    expect(lines.material[stripe.face!.materialIndex]!.name).toBe('bone coach stripe');
    deck.ray.origin.x *= -1;
    expect(deck.intersectObject(lines, false)).toHaveLength(0);
  });

  it('uses shared cel/ink for the shell, glazing and tail lights', () => {
    const car = build(navy.color);
    const style = createGraphicStyle();
    try {
      style.style(car, 'hero');
      const body = shell(car, 'chassis'), cabin = shell(car, 'cabin');
      expect(body.getObjectByName('graphic-hull')).toBeDefined();
      expect(body.getObjectByName('graphic-creases')).toBeDefined();
      expect(cabin.material.find(mat => mat.name === 'smoked glazing')?.customProgramCacheKey()).toContain('-glass-');
      const hardware = car.getObjectByName('family-hardware') as Shell;
      expect(hardware.material.find(mat => mat.name === 'crimson lens')?.customProgramCacheKey()).toContain('-glow-');
    } finally {
      style.dispose();
    }
  });
});
