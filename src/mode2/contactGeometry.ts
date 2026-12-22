import { CAR_ARCHETYPES } from './cars.js';
import type { CarPose } from './collision.js';

export interface Vec { readonly x: number; readonly y: number; readonly z: number }
export const vec = (x: number, y: number, z: number): Vec => ({ x, y, z });
export const X = vec(1, 0, 0), Y = vec(0, 1, 0), Z = vec(0, 0, 1);
export const WORLD_AXES = [X, Y, Z] as const;
export const CONTACT_EPSILON = 1e-10;
export const add = (a: Vec, b: Vec) => vec(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec, b: Vec) => vec(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec, n: number) => vec(a.x * n, a.y * n, a.z * n);
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec, b: Vec) => vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
function unit(v: Vec): Vec | undefined {
  const length = Math.hypot(v.x, v.y, v.z);
  return length > CONTACT_EPSILON ? scale(v, 1 / length) : undefined;
}

interface Shape {
  readonly normals: readonly Vec[];
  readonly edges: readonly Vec[];
  span(axis: Vec): readonly [number, number];
}

export interface OrientedBody extends Shape {
  readonly center: Vec;
  readonly axes: readonly [Vec, Vec, Vec];
  readonly half: readonly [number, number, number];
}

export function orientedBody(center: Vec, half: OrientedBody['half'], axes = WORLD_AXES): OrientedBody {
  return {
    center, half, axes, normals: axes, edges: axes,
    span(axis) {
      const middle = dot(center, axis);
      const radius = Math.abs(dot(axes[0], axis)) * half[0] + Math.abs(dot(axes[1], axis)) * half[1]
        + Math.abs(dot(axes[2], axis)) * half[2];
      return [middle - radius, middle + radius];
    },
  };
}

/** YXZ, matching the car model. The reported y is the local wheel-plane origin. */
export function carVolume(car: CarPose, y = car.y ?? 0): OrientedBody {
  const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
  const { width, height, length } = CAR_ARCHETYPES[car.archetype];
  const half = [width / 2, height / 2, length / 2] as const;
  if (!car.pitch && !car.roll) {
    return orientedBody(vec(car.x, y + half[1], car.z), half, [vec(cos, 0, sin), Y, vec(-sin, 0, cos)]);
  }
  const sp = Math.sin(car.pitch ?? 0), cp = Math.cos(car.pitch ?? 0);
  const sr = Math.sin(car.roll ?? 0), cr = Math.cos(car.roll ?? 0);
  const rotate = (x: number, up: number, z: number) => {
    const pz = up * sp + z * cp;
    return vec(x * cos - pz * sin, up * cp - z * sp, x * sin + pz * cos);
  };
  const axes = [rotate(cr, sr, 0), rotate(-sr, cr, 0), rotate(0, 0, 1)] as const;
  return orientedBody(add(vec(car.x, y, car.z), scale(axes[1], half[1])), half, axes);
}

export function vertices(body: OrientedBody): Vec[] {
  const [a, b, c] = body.axes.map((axis, i) => scale(axis, body.half[i]!)) as [Vec, Vec, Vec];
  return [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z =>
    add(body.center, add(add(scale(a, x), scale(b, y)), scale(c, z))))));
}

export function polygonShape(base: readonly Vec[], height = 0): Shape {
  const rim = base.map((v, i) => unit(sub(base[(i + 1) % base.length]!, v))).filter(v => v !== undefined);
  const face = rim.slice(1).map(edge => unit(cross(rim[0]!, edge))).find(v => v !== undefined);
  const edges = height ? [...rim, Y] : rim;
  const normals = [...(face ? [face] : []), ...(height ? rim.map(edge => cross(edge, Y)) : [])];
  const points = height ? [...base, ...base.map(p => add(p, scale(Y, height)))] : base;
  return { normals, edges, span(axis) {
    let min = Infinity, max = -Infinity;
    for (const point of points) {
      const p = dot(point, axis);
      if (p < min) min = p;
      if (p > max) max = p;
    }
    return [min, max];
  } };
}

export interface Contact { readonly normal: Vec; readonly depth: number; readonly point: Vec }

/** Choose the contact feature facing the obstacle and centre it in the shared spans. */
export function contactPoint(body: OrientedBody, normal: Vec, other?: Shape): Vec {
  const constraints = body.axes.map((axis, i) => {
    const direction = dot(axis, normal);
    const half = body.half[i]!;
    if (Math.abs(direction) > 1e-8) return -Math.sign(direction) * half;
    if (!other) return 0;
    const [min, max] = other.span(axis);
    const origin = dot(body.center, axis);
    return (Math.max(-half, Math.min(half, min - origin)) + Math.max(-half, Math.min(half, max - origin))) / 2;
  });
  let point = body.axes.reduce((p, axis, i) => add(p, scale(axis, constraints[i]!)), body.center);
  if (Math.abs(normal.y) < CONTACT_EPSILON) {
    // Distribute a nearly upright face impact across the shared height. A
    // tiny suspension lean should not move the whole impulse to one roof tip.
    // For a substantially rotated body keep the incident corner/edge instead.
    const lean = 1 - body.axes[1].y;
    const weight = Math.max(0, Math.min(1, (lean - 0.01) / 0.045));
    const [al, ah] = body.span(Y), [bl, bh] = other?.span(Y) ?? [al, ah];
    const mid = (Math.max(al, bl) + Math.min(ah, bh)) / 2;
    point = vec(point.x, mid + (point.y - mid) * weight, point.z);
  }
  return point;
}

/** Full convex separating-axis test: face normals and all edge cross products. */
export function separatingContact(a: OrientedBody, b: Shape, supported = false): Contact | undefined {
  let best: { normal: Vec; depth: number } | undefined;
  function overlaps(raw: Vec) {
    const axis = unit(raw);
    if (!axis) return true;
    const [amin, amax] = a.span(axis), [bmin, bmax] = b.span(axis);
    const forward = bmax - amin, backward = amax - bmin;
    const overlap = Math.min(forward, backward);
    if (overlap <= CONTACT_EPSILON) return false;
    const horizontal = supported ? Math.hypot(axis.x, axis.z) : 1;
    if (horizontal < 0.1) return true;
    const depth = overlap / horizontal;
    if (!best || depth < best.depth - CONTACT_EPSILON) {
      const n = supported ? vec(axis.x / horizontal, 0, axis.z / horizontal) : axis;
      best = { depth, normal: forward < backward ? n : scale(n, -1) };
    }
    return true;
  }
  for (const axis of b.normals) if (!overlaps(axis)) return undefined;
  for (const axis of a.normals) if (!overlaps(axis)) return undefined;
  for (const u of a.edges) for (const v of b.edges) if (!overlaps(cross(u, v))) return undefined;
  return best && { ...best, point: contactPoint(a, best.normal, b) };
}
