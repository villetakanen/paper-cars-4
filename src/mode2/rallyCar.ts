import * as THREE from 'three';

type Station = readonly [z: number, width: number, deck: number];
type CabinEnd = readonly [baseZ: number, roofZ: number];

interface PaperPattern {
  // Z and widths are fractions of the pattern's half-extents; heights use pattern units.
  readonly hull: readonly [Station, Station, Station, Station];
  readonly sill: number;
  readonly cabin: {
    readonly front: CabinEnd;
    readonly rear: CabinEnd;
    readonly roofY: number;
    readonly baseWidth: number;
    readonly roofWidth: number;
  };
  readonly axles: readonly [number, number];
  readonly tire: readonly [radius: number, thickness: number];
}

const PATTERN: PaperPattern = {
  hull: [[-1, 0.88, 0.076], [-0.56, 0.95, 0.086], [0.79, 0.95, 0.086], [1, 0.89, 0.079]],
  sill: 0.035,
  cabin: { front: [-0.48, -0.15], rear: [0.78, 0.36], roofY: 0.137, baseWidth: 0.79, roofWidth: 0.65 },
  axles: [-0.61, 0.60], tire: [0.038, 0.031],
};

const PATTERN_WIDTH = 0.195, PATTERN_LENGTH = 0.29, TIRE_CONTACT_Y = -0.001;
const SCOOP_HEIGHT = 0.007, SCOOP_OFFSET = 0.003;

type Quad = readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// A panel is a portion of the same plane, not a second, nearly coplanar shell.
function insetQuad([a, b, c, d]: Quad, u0: number, v0: number, u1: number, v1: number): Quad {
  const at = (u: number, v: number) => a.clone().lerp(b, u).lerp(d.clone().lerp(c, u), v);
  return [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
}

/** Indexed card panels, with contiguous ranges per material to limit draw calls. */
class PaperMesh {
  private readonly vertices = new Map<THREE.Vector3, number>();
  private readonly faces = new Map<THREE.Material, number[]>();

  face(material: THREE.Material, ...corners: THREE.Vector3[]): void {
    const indices = corners.map((corner) => {
      const existing = this.vertices.get(corner);
      if (existing !== undefined) return existing;
      const index = this.vertices.size;
      this.vertices.set(corner, index);
      return index;
    });
    const triangles = this.faces.get(material) ?? [];
    for (let i = 1; i < indices.length - 1; i++) triangles.push(indices[0]!, indices[i]!, indices[i + 1]!);
    this.faces.set(material, triangles);
  }

  mesh(name: string): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(
      [...this.vertices.keys()].flatMap(({ x, y, z }) => [x, y, z]), 3,
    ));
    const index: number[] = [];
    const materials = [...this.faces.keys()];
    for (const [materialIndex, triangles] of [...this.faces.values()].entries()) {
      geometry.addGroup(index.length, triangles.length, materialIndex);
      index.push(...triangles);
    }
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.name = name;
    return mesh;
  }
}

export function createRallyCar(color: number, width: number, length: number, height: number): THREE.Group {
  const { hull, sill, cabin, axles, tire: [radius, thickness] } = PATTERN;
  const halfWidth = PATTERN_WIDTH / 2;
  const halfLength = PATTERN_LENGTH / 2;
  const scale = point(width / PATTERN_WIDTH,
    height / (cabin.roofY + SCOOP_OFFSET + SCOOP_HEIGHT / 2 - TIRE_CONTACT_Y), length / PATTERN_LENGTH);
  const car = new THREE.Group();
  car.name = 'paper-car-rally';
  const tint = new THREE.Color(color);
  const paper = (base: THREE.ColorRepresentation, offset = 1) => new THREE.MeshStandardMaterial({
    color: base, roughness: 0.89, metalness: 0, flatShading: true,
    // Leave room for the ink strokes (positive) or print on card (negative).
    polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset,
  });
  const body = paper(tint);
  const shoulder = paper(0xfff9ec);
  const rocker = paper(tint.clone().lerp(new THREE.Color(0x482e30), 0.38));
  const glazing = paper(0x405e6e);
  const ink = new THREE.LineBasicMaterial({ color: 0x29202b });

  const addOutlined = (panels: PaperMesh, name: string) => {
    const mesh = panels.mesh(name);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 23), ink);
    edges.name = 'ink-creases';
    mesh.add(edges);
    car.add(mesh);
  };

  const chassis = new PaperMesh();
  const sections = hull.map(([z, span, deck]) => {
    const x = span * halfWidth;
    const at = z * halfLength;
    return [point(-0.84 * x, deck, at), point(0.84 * x, deck, at),
      point(x, deck - 0.008, at), point(0.93 * x, sill + 0.007, at),
      point(0.73 * x, sill, at), point(-0.73 * x, sill, at),
      point(-0.93 * x, sill + 0.007, at), point(-x, deck - 0.008, at)];
  });
  const folds = [body, shoulder, body, rocker, rocker, rocker, body, shoulder];
  for (let s = 1; s < sections.length; s++) {
    const front = sections[s - 1]!;
    const rear = sections[s]!;
    for (let i = 0; i < front.length; i++) {
      const next = (i + 1) % front.length;
      chassis.face(folds[i]!, front[i]!, rear[i]!, rear[next]!, front[next]!);
    }
  }
  chassis.face(body, ...sections[0]!);
  chassis.face(body, ...[...sections[3]!].reverse());
  addOutlined(chassis, 'folded-chassis');

  const baseY = hull[1][2] - 0.004;
  const cabinSection = ([baseZ, roofZ]: CabinEnd) => {
    const low = halfWidth * cabin.baseWidth;
    const high = halfWidth * cabin.roofWidth;
    return [point(-low, baseY, baseZ * halfLength), point(low, baseY, baseZ * halfLength),
      point(-high, cabin.roofY, roofZ * halfLength), point(high, cabin.roofY, roofZ * halfLength)] as const;
  };
  const [bFL, bFR, tFL, tFR] = cabinSection(cabin.front);
  const [bRL, bRR, tRL, tRR] = cabinSection(cabin.rear);
  const roof: Quad = [tFL, tRL, tRR, tFR];
  const rear: Quad = [tRL, bRL, bRR, tRR];
  const upper = new PaperMesh();
  upper.face(shoulder, ...roof);
  upper.face(rocker, bFL, bFR, bRR, bRL);
  const windowFrame = (panel: Quad, split: boolean) => {
    const [a, b, c, d] = panel;
    const [e, f, g, h] = insetQuad(panel, 0.09, 0.12, 0.91, 0.81);
    upper.face(body, b, c, g, f);
    upper.face(body, d, a, e, h);
    if (split) {
      const e1 = e.clone().lerp(f, 0.47);
      const e2 = e.clone().lerp(f, 0.54);
      const h1 = h.clone().lerp(g, 0.47);
      const h2 = h.clone().lerp(g, 0.54);
      upper.face(body, a, b, f, e2, e1, e);
      upper.face(body, c, d, h, h1, h2, g);
      upper.face(glazing, e, e1, h1, h);
      upper.face(body, e1, e2, h2, h1);
      upper.face(glazing, e2, f, g, h2);
    } else {
      upper.face(body, a, b, f, e);
      upper.face(body, c, d, h, g);
      upper.face(glazing, e, f, g, h);
    }
  };
  windowFrame([bFL, tFL, tFR, bFR], false);
  windowFrame([tFR, tRR, bRR, bFR], true);
  windowFrame(rear, false);
  windowFrame([tRL, tFL, bFL, bRL], true);
  addOutlined(upper, 'folded-cabin');

  const print = new PaperMesh();
  const white = paper(0xfff9ec, -2);
  const black = paper(0x211e2a, -2);
  // Cut diagonal door panels directly on the flat sides between the two axles.
  for (const [top, bottom] of [[2, 3], [7, 6]] as const) {
    const side: Quad = [sections[1]![top]!, sections[2]![top]!, sections[2]![bottom]!, sections[1]![bottom]!];
    const [a, b] = insetQuad(side, 0.05, 0, 0.55, 1);
    const [, , c, d] = insetQuad(side, 0.16, 0, 0.66, 1);
    print.face(white, ...(top === 2 ? [a, b, c, d] : [d, c, b, a]));
  }
  const hood: Quad = [sections[0]![0]!, sections[1]![0]!, sections[1]![1]!, sections[0]![1]!];
  print.face(white, ...insetQuad(hood, 0, 0.16, 1, 0.84));
  const box = (name: string, material: THREE.Material, x: number, y: number, z: number,
    w: number, h: number, depth: number) => {
    const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), material);
    part.name = name;
    part.position.set(x, y, z);
    car.add(part);
  };
  box('wing', shoulder, 0, 0.105, halfLength - 0.013, 0.171, 0.007, 0.025);
  box('tail-panel', black, 0, 0.066, halfLength - 0.002, 0.070, 0.021, 0.004);
  box('bumper', shoulder, 0, 0.048, halfLength - 0.006, 0.167, 0.011, 0.012);
  box('roof-scoop', shoulder, 0, cabin.roofY + SCOOP_OFFSET, 0, 0.039, SCOOP_HEIGHT, 0.026);
  const light = (color: number, offset = 1) => {
    const material = paper(color, offset);
    material.userData.celSurface = 'glow';
    material.emissive.set(color).multiplyScalar(0.45);
    return material;
  };
  const lens = light(0xffedb5);
  for (const sign of [-1, 1]) {
    box('wing-support', body, sign * 0.065, 0.091, halfLength - 0.013, 0.009, 0.024, 0.020);
    box('mudflap', rocker, sign * 0.079, 0.025, axles[1] * halfLength + radius * scale.y / scale.z + 0.003,
      thickness, 0.036, 0.004);
    for (const offset of [0.014, 0.042]) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.017, 12), [black, lens, black]);
      lamp.name = 'rally-lamp';
      lamp.geometry.rotateX(-Math.PI / 2);
      lamp.position.set(sign * offset, 0.087, -halfLength + 0.020);
      car.add(lamp);
    }
  }
  for (const [index, lampColor] of [[0, 0xffefc9], [3, 0xa22534]] as const) {
    const [z, span, deck] = hull[index];
    const lamp = light(lampColor, -2);
    for (const side of [-1, 1]) {
      const left = (side * 0.59 - 0.18) * span * halfWidth;
      const right = (side * 0.59 + 0.18) * span * halfWidth;
      const at = z * halfLength;
      const corners = [point(left, deck - 0.004, at), point(right, deck - 0.004, at),
        point(right, deck - 0.018, at),
        point(left, deck - 0.018, at)];
      print.face(lamp, ...(z < 0 ? corners : corners.reverse()));
    }
  }
  car.add(print.mesh('rally-livery-and-lamps'));

  for (const part of car.children) {
    part.traverse(object => {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
        object.geometry.scale(scale.x, scale.y, scale.z);
      }
    });
    part.position.multiply(scale);
    part.position.y -= TIRE_CONTACT_Y * scale.y;
  }

  // Use one radial scale so the tires stay round as the car's proportions change.
  const wheelRadius = radius * scale.y;
  const rubber = new THREE.CylinderGeometry(wheelRadius, wheelRadius, thickness * scale.x, 8);
  rubber.rotateZ(Math.PI / 2);
  const tireMaterial = paper(0x2a2530);
  const hubRadius = wheelRadius * 0.65;
  const hub = new THREE.CylinderGeometry(hubRadius, hubRadius, 0.003 * scale.x, 8);
  hub.rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    for (const axle of axles) {
      const wheel = new THREE.Mesh(rubber, tireMaterial);
      wheel.name = 'tire';
      wheel.position.set(side * (halfWidth - thickness / 2 - 0.001) * scale.x, wheelRadius, axle * halfLength * scale.z);
      const hubcap = new THREE.Mesh(hub, shoulder);
      hubcap.position.x = side * (thickness / 2 - 0.0005) * scale.x;
      wheel.add(hubcap);
      car.add(wheel);
    }
  }
  return car;
}
