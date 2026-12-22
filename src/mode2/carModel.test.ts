import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { metres } from '../city/scale.js';
import { CAR_ARCHETYPES, CAR_IDS, type CarId } from './cars.js';
import { CAR_PAINTS } from './carPaint.js';
import { CAR_COLORS, createCarModel } from './scene.js';
import { createGraphicStyle } from '../render/graphicStyle.js';

const boundsOf = (object: THREE.Object3D) => new THREE.Box3().setFromObject(object, true);
const tiresOf = (object: THREE.Object3D) => {
  const tires: THREE.Object3D[] = [];
  object.traverse(child => { if (child.name === 'tire') tires.push(child); });
  return tires;
};

const expectedMetres = {
  truck: [2.19, 5.59, 2.32],
  sports: [1.625, 4.20, 1.335],
  family: [1.70, 4.40, 1.43],
  jeep: [1.80, 4.10, 2.00],
  rally: [1.70, 3.90, 1.45],
} as const;

// Probe the same features in the sports card pattern after scaling.
const sportsScale = new THREE.Vector3(
  CAR_ARCHETYPES.sports.width / .150,
  CAR_ARCHETYPES.sports.height / (.307 * .380 + .001),
  CAR_ARCHETYPES.sports.length / .380,
);
const sportsPoint = (x: number, y: number, z: number) =>
  new THREE.Vector3(x, y + .001, z).multiply(sportsScale);

function pointsOf(mesh: THREE.Mesh): THREE.Vector3[] {
  const positions = mesh.geometry.getAttribute('position');
  return Array.from({ length: positions.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(positions, i));
}

function readProfile(id: CarId) {
  const car = createCarModel(CAR_COLORS[0], id);
  const cabin = pointsOf(car.getObjectByName('folded-cabin') as THREE.Mesh);
  const { length } = CAR_ARCHETYPES[id];
  const roofY = Math.max(...cabin.map(({ y }) => y));
  const roof = cabin.filter(({ y }) => y === roofY);
  const roofStart = Math.min(...roof.map(({ z }) => z));
  const roofEnd = Math.max(...roof.map(({ z }) => z));
  return {
    roofY,
    roofLength: (roofEnd - roofStart) / length,
    windshieldRake: (roofStart - Math.min(...cabin.map(({ z }) => z))) / length,

    tireDiameter: boundsOf(car.getObjectByName('tire')!).getSize(new THREE.Vector3()).y,
  };
}

// Closed, outward-wound shells leave real vertices to deform in a future version.
function expectCleanShell(mesh: THREE.Mesh) {
  const points = pointsOf(mesh);
  const index = mesh.geometry.getIndex()!;
  const edgeUse = new Map<string, { count: number; direction: number }>();
  let signedVolume = 0;
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    expect(q.clone().sub(p).cross(r.clone().sub(p)).lengthSq()).toBeGreaterThan(0);
    signedVolume += p.dot(q.clone().cross(r)) / 6;
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      const edge = edgeUse.get(key) ?? { count: 0, direction: 0 };
      edge.count++;
      edge.direction += from < to ? 1 : -1;
      edgeUse.set(key, edge);
    }
  }
  expect(signedVolume).toBeGreaterThan(0);
  expect([...edgeUse.values()].every(({ count, direction }) => count === 2 && direction === 0)).toBe(true);
}

describe('Mode 2 folded car models', () => {
  it.each(CAR_IDS)('fits the %s collider envelope including tires, ink and trim', (id) => {
    const model = createCarModel(CAR_COLORS[0], id);
    const { width, length, height } = CAR_ARCHETYPES[id];
    const bounds = boundsOf(model);
    expect(bounds.min.x).toBeCloseTo(-width / 2, 6);
    expect(bounds.max.x).toBeCloseTo(width / 2, 6);
    expect(bounds.min.z).toBeCloseTo(-length / 2, 6);
    expect(bounds.max.z).toBeCloseTo(length / 2, 6);
    expect(bounds.min.y).toBeCloseTo(0, 6);
    expect(bounds.max.y).toBeCloseTo(height, 6);
    expect(model.scale.toArray()).toEqual([1, 1, 1]);
    const size = bounds.getSize(new THREE.Vector3()).multiplyScalar(16);
    [size.x, size.z, size.y]
      .forEach((dimension, axis) => expect(dimension).toBeCloseTo(expectedMetres[id][axis]!, 5));
    const tires = tiresOf(model);
    expect(tires).toHaveLength(4);
    for (const tire of tires) expect(boundsOf(tire).min.y).toBeCloseTo(bounds.min.y, 6);
  });

  it('clears 40 cm under the lifted truck, including its skid plate and axles', () => {
    const truck = createCarModel(CAR_COLORS[0], 'truck');
    const underbody = new THREE.Box3();
    truck.traverse(part => {
      if (part instanceof THREE.Mesh && part.name !== 'tire') underbody.union(boundsOf(part));
    });
    expect(metres(underbody.min.y)).toBeCloseTo(.40, 5);
    for (const tire of tiresOf(truck)) {
      const bounds = boundsOf(tire);
      expect(metres(bounds.max.y - bounds.min.y)).toBeCloseTo(1.02, 5);
      const crown = bounds.getCenter(new THREE.Vector3()).setY(bounds.max.y);
      const arch = new THREE.Raycaster(crown, new THREE.Vector3(0, 1, 0)).intersectObject(truck)[0]!;
      expect(metres(arch.distance)).toBeCloseTo(.17, 5);
    }
  });

  it.each(['family', 'jeep'] as const)('makes %s from closed card shells with depth-tested ink creases', (id) => {
    const model = createCarModel(CAR_COLORS[0], id);
    for (const name of ['folded-chassis', 'folded-cabin']) {
      const shell = model.getObjectByName(name) as THREE.Mesh;
      expectCleanShell(shell);
      const ink = shell.getObjectByName('ink-creases') as THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
      expect(ink.geometry.getAttribute('position').count).toBeGreaterThan(0);
      expect(ink.material.depthTest).toBe(true);
    }
  });

  it('clears all four Rally tyres under the box flares and carries a roof wing and four driving lamps', () => {
    const rally = createCarModel(CAR_COLORS[0], 'rally');
    const family = createCarModel(CAR_COLORS[0], 'family');
    const clearance = (car: THREE.Group) => boundsOf(car.getObjectByName('folded-chassis')!).min.y;
    expect(clearance(rally)).toBeGreaterThan(clearance(family) + 0.006);
    expect(readProfile('rally').tireDiameter).toBeGreaterThan(readProfile('family').tireDiameter);
    const hardware = rally.getObjectByName('rally-hardware') as THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>;
    for (const x of [-35, -12, 12, 35]) {
      const start = new THREE.Vector3(x, 36, -210).multiplyScalar(1 / 1600);
      const lens = new THREE.Raycaster(start, new THREE.Vector3(0, 0, 1)).intersectObject(hardware)[0]!;
      expect(hardware.material[lens.face!.materialIndex]!.name).toBe('prismatic glass');
    }
    const wing = boundsOf(rally.getObjectByName('wing')!);
    expect(wing.min.z).toBeGreaterThan(0);
    expect(wing.max.y).toBeGreaterThan(readProfile('rally').roofY);
    const shell = rally.getObjectByName('folded-chassis')!;
    for (const tire of tiresOf(rally)) {
      const bounds = boundsOf(tire);
      const crown = bounds.getCenter(new THREE.Vector3()).setY(bounds.max.y);
      const rim = new THREE.Raycaster(crown, new THREE.Vector3(0, 1, 0)).intersectObject(shell)[0]!;
      expect(metres(rim.distance)).toBeCloseTo(.05, 5);
      const side = new THREE.Vector3(Math.sign(crown.x), 0, 0);
      const fromOutside = crown.clone().addScaledVector(side, .025);
      expect(new THREE.Raycaster(fromOutside, side.negate(), 0, .025).intersectObject(shell)).toHaveLength(0);
    }
  });

  it('distinguishes the hatchback from the longer-roof saloon and upright Jeep', () => {
    const sports = readProfile('sports');
    const family = readProfile('family');
    const jeep = readProfile('jeep');
    expect(sports.roofY).toBeLessThan(family.roofY);
    expect(sports.roofLength).toBeLessThan(family.roofLength);
    expect(family.roofY).toBeLessThan(jeep.roofY - 0.025);
    expect(family.roofLength).toBeLessThan(jeep.roofLength - 0.1);
    expect(jeep.windshieldRake).toBeLessThan(family.windshieldRake * 0.5);
    expect(jeep.tireDiameter).toBeGreaterThan(family.tireDiameter * 1.2);
  });

  it.each(CAR_IDS)('keeps player colors on both of the %s primary card surfaces', (id) => {
    for (const color of CAR_COLORS) {
      const car = createCarModel(color, id);
      for (const name of ['folded-chassis', 'folded-cabin']) {
        const { material } = car.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
        expect(material.some((paper) => paper.color.getHex() === color && paper.roughness >= 0.8)).toBe(true);
      }
    }
  });

  it('keeps the sports side-elevation hardpoints inside the collision envelope', () => {
    const car = createCarModel(CAR_PAINTS.sports[0].color, 'sports');
    const { length, width } = CAR_ARCHETYPES.sports;
    const fromFront = (z: number) => z / length + .5;
    const cabin = pointsOf(car.getObjectByName('folded-cabin') as THREE.Mesh);
    const crown = Math.max(...cabin.map(p => p.y));
    const roof = cabin.filter(p => p.y === crown);
    expect(crown).toBeCloseTo(CAR_ARCHETYPES.sports.height, 6);
    expect(fromFront(Math.min(...cabin.map(p => p.z)))).toBeCloseTo(.32, 3);
    expect(fromFront(Math.min(...roof.map(p => p.z)))).toBeCloseTo(.46, 3);
    expect(fromFront(Math.max(...roof.map(p => p.z)))).toBeCloseTo(.69, 3);
    const eave = cabin.filter(p => p.y > crown - .004 * sportsScale.y);
    expect(Math.max(...eave.map(p => p.x))).toBeLessThan(width * .38);
    const body = car.getObjectByName('folded-chassis')!;
    expect(boundsOf(body).min.y).toBeCloseTo(sportsPoint(0, .0185, 0).y, 6);
    const wheels = tiresOf(car).map(wheel => boundsOf(wheel));
    wheels.sort((a, b) => a.min.z - b.min.z).forEach(({ min, max }, i) => {
      expect(metres((min.z + max.z + length) / 2)).toBeCloseTo(i < 2 ? .82 : 3.22, 3);
      expect(max.y - min.y).toBeCloseTo(.055 * sportsScale.y, 6);
    });
  });

  it('leaves real wheel openings below the sports fenders on both axles and sides', () => {
    const car = createCarModel(CAR_COLORS[0], 'sports');
    const body = car.getObjectByName('folded-chassis')!;
    for (const tire of tiresOf(car)) {
      const { min, max } = boundsOf(tire);
      const side = Math.sign(max.x + min.x);
      const axleZ = (max.z + min.z) / 2;
      const tireEdge = side > 0 ? max.x : -min.x;
      const probe = (y: number) => new THREE.Raycaster(
        new THREE.Vector3(side * CAR_ARCHETYPES.sports.width, y, axleZ), new THREE.Vector3(-side, 0, 0),
      );
      const axle = probe((max.y + min.y) / 2);
      expect(axle.intersectObject(tire, false)[0]!.point.x * side).toBeGreaterThan(tireEdge - .003 * sportsScale.x);
      expect(axle.intersectObject(body, false)[0]!.point.x * side).toBeLessThan(tireEdge - .01 * sportsScale.x);
      const fender = probe(max.y + .006 * sportsScale.y).intersectObject(body, false)[0]!;
      expect(fender.point.x * side).toBeGreaterThan(tireEdge);
    }
  });

  it('folds the shoulder into a tucked black sill and crowns the bonnet over the fenders', () => {
    const car = createCarModel(CAR_PAINTS.sports[0].color, 'sports');
    const body = car.getObjectByName('folded-chassis') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
    const flank = (y: number) => new THREE.Raycaster(sportsPoint(.2, y, 0), new THREE.Vector3(-1, 0, 0))
      .intersectObject(body, false)[0]!;
    const sill = flank(.02), shoulder = flank(.069), upper = flank(.0739);
    expect(body.material[sill.face!.materialIndex]!.name).toBe('black bumpers and belt trim');
    expect(body.material[flank(.0425).face!.materialIndex]!.name).toBe('player paint');
    expect(body.material[flank(.047).face!.materialIndex]!.name).toBe('black bumpers and belt trim');
    expect(shoulder.point.x - sill.point.x).toBeGreaterThan(.005 * sportsScale.x);
    expect(shoulder.point.x - upper.point.x).toBeGreaterThan(.002 * sportsScale.x);
    const height = (x: number, z: number) => new THREE.Raycaster(sportsPoint(x, .2, z), new THREE.Vector3(0, -1, 0))
      .intersectObject(body, false)[0]!.point.y;
    expect(height(0, -.163) - height(.060, -.163)).toBeGreaterThan(.001 * sportsScale.y);
    expect(height(0, -.09) - height(0, -.163)).toBeGreaterThan(.01 * sportsScale.y);
  });

  it('exposes paired raised headlamps and auxiliary lights, with daylight under the supported wing', () => {
    const car = createCarModel(CAR_PAINTS.sports[0].color, 'sports');
    const kit = car.getObjectByName('sports-gravel-kit') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
    const front = (x: number, y: number) => {
      const ray = new THREE.Raycaster(sportsPoint(x, y, -.3), new THREE.Vector3(0, 0, 1));
      const hit = ray.intersectObject(car)[0]!;
      expect(hit.object).toBe(kit);
      return kit.material[hit.face!.materialIndex]!.name;
    };
    const wing = (x: number, y: number) => new THREE.Raycaster(sportsPoint(x, y, .3),
      new THREE.Vector3(0, 0, -1), 0, .14 * sportsScale.z).intersectObject(kit, false);
    for (const side of [-1, 1]) {
      expect(front(side * .042, .075)).toBe('ivory pop-up lens');
      expect(front(side * .042, .026)).toBe('warm auxiliary lens');
      expect(wing(side * .043, .09).length).toBeGreaterThan(0);
    }
    expect(wing(0, .094).length).toBeGreaterThan(0);
    expect(wing(0, .087)).toHaveLength(0);
  });

  it('sets off both projecting bumpers and wraps amber around the front corners', () => {
    const car = createCarModel(CAR_PAINTS.sports[0].color, 'sports');
    const body = car.getObjectByName('folded-chassis') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
    const trim = car.getObjectByName('sports-panel-details') as typeof body;
    const bumpers = car.getObjectByName('sports-wrap-bumpers') as typeof body;
    for (const end of [-1, 1]) {
      const trace = (y: number) => new THREE.Raycaster(sportsPoint(0, y, end * .3), new THREE.Vector3(0, 0, -end))
        .intersectObjects([body, bumpers], false)[0]!;
      const fascia = trace(.051), bumper = trace(.033);
      expect(bumper.object.name).toBe(bumpers.name);
      expect((bumper.point.z - fascia.point.z) * end).toBeGreaterThan(.004 * sportsScale.z);
    }
    for (const side of [-1, 1]) {
      for (const ray of [
        new THREE.Raycaster(sportsPoint(side * .056, .051, -.25), new THREE.Vector3(0, 0, 1)),
        new THREE.Raycaster(sportsPoint(side * .15, .051, -.175), new THREE.Vector3(-side, 0, 0)),
      ]) {
        const hit = ray.intersectObjects([body, trim, bumpers], false)[0]!;
        expect((hit.object as typeof body).material[hit.face!.materialIndex]!.name).toBe('amber marker');
      }
    }
  });

  it('frames a sloping hatch and two low side windows with a narrow painted post', () => {
    const car = createCarModel(CAR_PAINTS.sports[0].color, 'sports');
    const cabin = car.getObjectByName('folded-cabin')!;
    const glass = car.getObjectByName('sports-glazing')!;
    const topAt = (z: number) => new THREE.Raycaster(sportsPoint(0, .2, z), new THREE.Vector3(0, -1, 0))
      .intersectObjects([cabin, glass], false)[0]!;
    const high = topAt(.084), low = topAt(.143);
    expect(high.object).toBe(glass);
    expect(low.object).toBe(glass);
    expect(high.point.y - low.point.y).toBeGreaterThan(.02 * sportsScale.y);
    expect(high.face!.normal.dot(low.face!.normal)).toBeCloseTo(1);
    const normals = (glass as THREE.Mesh).geometry.getAttribute('normal');
    const quarterEnd = Math.max(...pointsOf(glass as THREE.Mesh).filter((_, i) => normals.getX(i) > .8).map(p => p.z));
    expect(quarterEnd / CAR_ARCHETYPES.sports.length + .5).toBeCloseTo(.88, 2);
    for (const side of [-1, 1]) {
      const fromSide = (z: number, y: number) => {
        const ray = new THREE.Raycaster(sportsPoint(side * .18, y, z), new THREE.Vector3(-side, 0, 0));
        return ray.intersectObjects([cabin, glass], false)[0]?.object;
      };
      expect(fromSide(-.015, .08)).toBe(glass);
      expect(fromSide(.088, .08)).toBe(glass);
      expect(fromSide(.048, .094)).toBe(cabin);
      expect(fromSide(.139, .081)).toBe(glass);
      expect(fromSide(.150, .079)).toBe(cabin);
      expect(fromSide(.118, .108)).toBeUndefined();
    }
  });

  it('uses shared cel and ink with painted rear panels and two recessed lamps around a plate', () => {
    const style = createGraphicStyle();
    try {
      for (const { color } of CAR_PAINTS.sports) {
        const car = createCarModel(color, 'sports');
        const body = car.getObjectByName('folded-chassis') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
        const trim = car.getObjectByName('sports-panel-details') as typeof body;
        const tail = (x: number, y: number) => {
          const ray = new THREE.Raycaster(sportsPoint(x, y, .3), new THREE.Vector3(0, 0, -1));
          const hit = ray.intersectObjects([body, trim], false)[0]!;
          return { material: (hit.object as typeof body).material[hit.face!.materialIndex]!, z: hit.point.z };
        };
        const paint = tail(.05, .068);
        expect(paint.material.color.getHex()).toBe(color);
        for (const x of [-.053, .053]) {
          const lens = tail(x, .054);
          expect(lens.material.userData.celSurface).toBe('glow');
          expect(paint.z - lens.z).toBeGreaterThan(.001 * sportsScale.z);
        }
        expect(tail(0, .054).material.name).toBe('plate enamel');
        expect(tail(.021, .054).material.name).toBe('black bumpers and belt trim');
        style.style(car, 'hero');
        expect(body.getObjectByName('graphic-hull')).toBeDefined();
        expect(body.getObjectByName('graphic-creases')).toBeDefined();
        const cabin = car.getObjectByName('folded-cabin') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial[]>;
        expect(cabin.getObjectByName('graphic-hull')).toBeDefined();
        const windows = car.getObjectByName('sports-glazing') as typeof cabin;
        expect(windows.material[0]).toBeInstanceOf(THREE.MeshLambertMaterial);
        expect(windows.material[0]!.transparent).toBe(true);
        expect(windows.material[0]!.depthWrite).toBe(false);
        expect(body.material.find(mat => mat.name === 'crimson lens')?.customProgramCacheKey()).toContain('-glow-');
      }
    } finally {
      style.dispose();
    }
  });

  it('uses the sports profile when no model is specified', () => {
    const model = createCarModel(CAR_COLORS[0]);
    const sports = createCarModel(CAR_COLORS[0], 'sports');
    expect(boundsOf(model)).toEqual(boundsOf(sports));
    expect(readProfile('sports').roofY).toBeCloseTo(boundsOf(model).max.y, 6);
  });
});
