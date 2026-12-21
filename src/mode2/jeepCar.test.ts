import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createGraphicStyle } from '../render/graphicStyle.js';
import { CAR_ARCHETYPES } from './cars.js';
import { createJeepCar } from './jeepCar.js';
import { CAR_PAINTS } from './carPaint.js';

const { width, length, height } = CAR_ARCHETYPES.jeep;
const xScale = width / .180, yScale = height / .191, zScale = length / .380;
const point = (x: number, y: number, z: number) =>
  new THREE.Vector3(x * xScale, (y + .001) * yScale, z * zScale);
const liveries = CAR_PAINTS.jeep.map(paint => paint.color);
type Shell = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
const shell = (car: THREE.Group, name: string) => car.getObjectByName(name) as Shell;
const bounds = (object: THREE.Object3D) => new THREE.Box3().setFromObject(object, true);

function probe(mesh: Shell, origin: THREE.Vector3, direction: THREE.Vector3) {
  const hit = new THREE.Raycaster(origin, direction).intersectObject(mesh, false)[0]!;
  return { point: hit.point, material: mesh.material[hit.face!.materialIndex]! };
}

function shellEdges(mesh: Shell) {
  const index = mesh.geometry.index!;
  const pos = mesh.geometry.getAttribute('position');
  const vertex = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
  const edges = new Map<string, number[]>();
  let volume = 0;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    const p = vertex(a), q = vertex(b), r = vertex(c);
    expect(q.clone().sub(p).cross(r.clone().sub(p)).lengthSq()).toBeGreaterThan(0);
    volume += p.dot(q.cross(r));
    for (const [j, k] of [[a, b], [b, c], [c, a]] as const) {
      const key = `${Math.min(j, k)}:${Math.max(j, k)}`;
      edges.set(key, [...edges.get(key) ?? [], Math.sign(j - k)]);
    }
  }
  expect(volume).toBeGreaterThan(0);
  return edges;
}

describe('folded Jeep card model', () => {
  it.each([[width, length], [.12, .27]])('fits a %f × %f footprint and grounds all four road tires', (w, l) => {
    const car = createJeepCar(liveries[0]!, w, l, height);
    const { min, max } = bounds(car);
    expect(min.toArray()).toEqual([expect.closeTo(-w / 2, 6), expect.closeTo(0, 6), expect.closeTo(-l / 2, 6)]);
    expect(max.x).toBeCloseTo(w / 2, 6);
    expect(max.z).toBeCloseTo(l / 2, 6);
    const tires = car.children.filter(tire => tire.name === 'tire');
    expect(tires).toHaveLength(4);
    for (const tire of tires) expect(bounds(tire).min.y).toBeCloseTo(min.y, 6);
  });

  it('closes both primary card shells and leaves real tire clearance below all four flares', () => {
    const car = createJeepCar(liveries[0]!, width, length, height);
    const body = shell(car, 'folded-chassis');
    for (const mesh of [body, shell(car, 'folded-cabin')]) {
      for (const [edge, directions] of shellEdges(mesh)) {
        expect(directions, `${mesh.name} edge ${edge}`).toHaveLength(2);
        expect(directions[0]).toBe(-directions[1]!);
      }
      const ink = mesh.getObjectByName('ink-creases') as THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
      expect(ink.geometry.getAttribute('position').count).toBeGreaterThan(0);
      expect(ink.material.depthTest).toBe(true);
    }
    for (const tire of car.children.filter(tire => tire.name === 'tire')) {
      const { min, max } = bounds(tire);
      const side = Math.sign(max.x + min.x), z = (min.z + max.z) / 2;
      const tireEdge = side > 0 ? max.x : -min.x;
      const at = (y: number) => probe(body, new THREE.Vector3(side * width, y, z), new THREE.Vector3(-side, 0, 0));
      expect(max.y - min.y).toBeCloseTo(.086 * yScale, 5);
      expect(at(max.y + .008 * yScale).point.x * side).toBeLessThan(tireEdge - .025 * xScale);
      expect(at(max.y + .013 * yScale).point.x * side).toBeGreaterThan(tireEdge);
    }
  });

  it('lifts the tub and bonnet without stretching the wheelbase', () => {
    const car = createJeepCar(liveries[0]!, width, length, height);
    const centres = car.children.filter(t => t.name === 'tire').map(t => bounds(t).getCenter(new THREE.Vector3()));
    const z = centres.map(p => p.z);
    expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(.221 * zScale, 5);
    expect(bounds(shell(car, 'folded-chassis')).min.y).toBeGreaterThan(.035 * yScale);
    const axles = bounds(shell(car, 'live-axles'));
    for (const centre of centres) expect(axles.getCenter(new THREE.Vector3()).y).toBeCloseTo(centre.y, 5);
    const bonnet = shell(car, 'raised-bonnet');
    const bonnetHeight = (x: number) => probe(bonnet, point(x, .25, -.13), new THREE.Vector3(0, -1, 0)).point.y;
    expect(bonnetHeight(0)).toBeCloseTo(bonnetHeight(.02), 5);
    for (const side of [-1, 1]) expect(bonnetHeight(0) - bonnetHeight(side * .048)).toBeGreaterThan(.006 * yScale);
  });

  it('sets the amber indicators on the fenders above the paired round lamps', () => {
    const car = createJeepCar(liveries[0]!, width, length, height);
    const fittings = shell(car, 'jeep-fittings');
    for (const side of [-1, 1]) {
      const x = side * .056;
      const marker = probe(fittings, point(x, .2, -.172), new THREE.Vector3(0, -1, 0));
      expect(marker.material.name).toBe('amber fender beacon');
      expect(marker.point.y).toBeGreaterThan(bounds(shell(car, 'folded-chassis')).max.y);
      const lamp = probe(fittings, point(x, .093, -.3), new THREE.Vector3(0, 0, 1));
      expect(lamp.material.name).toBe('warm round headlamp');
    }
  });

  it.each(liveries)('matches the hardtop, painted collar and rear livery with shared ink and cel (%d)', color => {
    const car = createJeepCar(color, width, length, height);
    const cabin = shell(car, 'folded-cabin'), body = shell(car, 'folded-chassis');
    const at = (mesh: Shell, x: number, y: number) => probe(mesh, point(x, y, .3), new THREE.Vector3(0, 0, -1)).material;
    expect(probe(cabin, point(0, .3, 0), new THREE.Vector3(0, -1, 0)).material.color.getHex()).toBe(color);
    expect(at(cabin, .040, .118).color.getHex()).toBe(color);
    expect(at(body, .044, .079).color.getHex()).toBe(color);
    const window = at(cabin, 0, .140);
    expect(window.userData.cabinGlass).toBe(true);
    expect(window.transparent).toBe(true);
    expect(at(cabin, .068, .14).color.getHex()).toBe(color);
    for (const x of [-.063, .063]) expect(at(shell(car, 'jeep-fittings'), x, .076).userData.celSurface).toBe('glow');
    expect(bounds(car.getObjectByName('tailgate-spare')!).max.z).toBeCloseTo(length / 2, 6);
    const style = createGraphicStyle();
    try {
      for (const ink of car.getObjectsByProperty('name', 'ink-creases')) ink.removeFromParent();
      style.style(car, 'hero');
      expect(body.getObjectByName('graphic-hull')).toBeDefined();
      expect(body.getObjectByName('graphic-creases')).toBeDefined();
      expect(cabin.getObjectByName('graphic-creases')).toBeDefined();
      const pane = cabin.material.find(mat => mat.name === 'smoked glazing')!;
      expect(pane).toBeInstanceOf(THREE.MeshLambertMaterial);
      expect(pane.transparent).toBe(true);
      expect(pane.depthWrite).toBe(false);
      expect(shell(car, 'jeep-fittings').material.find(mat => mat.name === 'upright crimson lens')?.customProgramCacheKey()).toContain('-glow-');
    } finally {
      style.dispose();
    }
  });
});
