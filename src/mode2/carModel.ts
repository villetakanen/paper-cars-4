import * as THREE from 'three';
import { CAR_ARCHETYPES, type CarId } from './cars.js';

type Station = readonly [z: number, width: number, deck: number];
type CabinEnd = readonly [baseZ: number, roofZ: number];

interface PaperPattern {
  // Z and widths are fractions of the collider's half-extents; heights are world units.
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

const PATTERNS: Record<CarId, PaperPattern> = {
  sports: {
    hull: [[-1, 0.79, 0.039], [-0.40, 0.96, 0.066], [0.65, 0.99, 0.066], [1, 0.86, 0.055]],
    sill: 0.018,
    cabin: { front: [-0.30, 0.02], rear: [0.63, 0.27], roofY: 0.100, baseWidth: 0.77, roofWidth: 0.62 },
    axles: [-0.62, 0.64], tire: [0.030, 0.025],
  },
  family: {
    hull: [[-1, 0.87, 0.058], [-0.52, 0.97, 0.073], [0.76, 0.96, 0.073], [1, 0.88, 0.065]],
    sill: 0.021,
    cabin: { front: [-0.47, -0.15], rear: [0.74, 0.58], roofY: 0.133, baseWidth: 0.80, roofWidth: 0.66 },
    axles: [-0.60, 0.62], tire: [0.033, 0.026],
  },
  jeep: {
    hull: [[-1, 0.84, 0.078], [-0.76, 0.88, 0.092], [0.91, 0.88, 0.092], [1, 0.84, 0.081]],
    sill: 0.030,
    cabin: { front: [-0.41, -0.30], rear: [0.87, 0.79], roofY: 0.170, baseWidth: 0.83, roofWidth: 0.76 },
    axles: [-0.59, 0.59], tire: [0.042, 0.037],
  },
};

const TIRE_CONTACT_Y = -0.001; // Legacy tire contact, relative to ROAD_SURFACE_Y.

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

export function createCarModel(color: number, archetype: CarId = 'family'): THREE.Group {
  const { width, length } = CAR_ARCHETYPES[archetype];
  const { hull, sill, cabin, axles, tire: [radius, thickness] } = PATTERNS[archetype];
  const halfWidth = width / 2;
  const halfLength = length / 2;
  const car = new THREE.Group();
  car.name = `paper-car-${archetype}`;
  const tint = new THREE.Color(color);
  const paper = (base: THREE.ColorRepresentation, offset = 1) => new THREE.MeshStandardMaterial({
    color: base, roughness: 0.89, metalness: 0, flatShading: true,
    // Leave room for the ink strokes (positive) or print on card (negative).
    polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset,
  });
  const body = paper(tint);
  const shoulder = paper(tint.clone().lerp(new THREE.Color(0xffe6bc), 0.23));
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
  upper.face(body, ...roof);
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
  // One strip of masking tape wraps from the roof around its rear fold.
  const tape = paper(0xf3cb8c, -2);
  print.face(tape, ...insetQuad(roof, 0.58, 0.14, 1, 0.29));
  print.face(tape, ...insetQuad(rear, 0, 0.14, 0.38, 0.29));
  for (const [index, lampColor] of [[0, 0xffefc9], [3, 0xa22534]] as const) {
    const [z, span, deck] = hull[index];
    const lamp = paper(lampColor, -2);
    for (const side of [-1, 1]) {
      const left = (side * 0.59 - 0.18) * span * halfWidth;
      const right = (side * 0.59 + 0.18) * span * halfWidth;
      const at = z * halfLength;
      const corners = [point(left, deck - 0.004, at), point(right, deck - 0.004, at),
        point(right, deck - (archetype === 'jeep' ? 0.018 : 0.012), at),
        point(left, deck - (archetype === 'jeep' ? 0.018 : 0.012), at)];
      print.face(lamp, ...(z < 0 ? corners : corners.reverse()));
    }
  }
  car.add(print.mesh('tape-and-lamps'));

  const rubber = new THREE.CylinderGeometry(radius, radius, thickness, 8);
  rubber.rotateZ(Math.PI / 2);
  const tireMaterial = paper(0x2a2530);
  const hub = new THREE.CylinderGeometry(radius * 0.49, radius * 0.49, 0.003, 8);
  hub.rotateZ(Math.PI / 2);
  const hubMaterial = paper(0xc9a982);
  for (const side of [-1, 1]) {
    for (const axle of axles) {
      const wheel = new THREE.Mesh(rubber, tireMaterial);
      wheel.name = 'tire';
      wheel.position.set(side * (halfWidth - thickness / 2 - 0.001), radius + TIRE_CONTACT_Y, axle * halfLength);
      const hubcap = new THREE.Mesh(hub, hubMaterial);
      hubcap.position.x = side * (thickness / 2 - 0.0005);
      wheel.add(hubcap);
      car.add(wheel);
    }
  }
  return car;
}
