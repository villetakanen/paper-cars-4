import { generateBuildingDescriptor } from '../city/buildings.js';
import { isBridgePrism, type BridgePrism, type BridgeVolume } from '../city/bridge.js';
import { getRoadBlockPiece, type GroundPoint, type RoadBlockPieceDefinition } from '../city/catalog.js';
import { getPlacedGroundPolygons } from '../city/footprints.js';
import {
  getBlockWorldTransform,
  gridCoordKey,
  rotateLocalPointXZ,
  type GridBounds,
  type PlacedRoadBlock,
} from '../city/grid.js';
import { CAR_ARCHETYPES, type CarId } from './cars.js';
import type { SampleGround } from './surfaces.js';

export interface Footprint {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

type BridgeStructure = BridgeVolume & { readonly deck?: boolean };

export interface CollisionField {
  readonly board: Footprint;
  readonly obstacles: ReadonlyMap<string, Footprint>;
  readonly cliffs?: readonly CliffWall[];
  readonly bridgeStructures?: readonly BridgeStructure[];
  readonly collisionGround?: SampleGround;
  readonly levelRoadCovers?: (area: Footprint, y: number) => boolean;
}

interface CliffEdge {
  readonly x1: number; readonly z1: number; readonly x2: number; readonly z2: number;
  readonly a1?: number; readonly a2?: number; readonly b1?: number; readonly b2?: number;
  readonly roadCut?: true;
}

interface CliffWall extends Footprint { readonly edge?: CliffEdge }

export interface CarPose {
  readonly archetype: CarId;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly y?: number;
  readonly grounded?: boolean;
}

export interface CarBody extends CarPose {
  x: number;
  z: number;
  heading: number;
  velocityX: number;
  velocityZ: number;
  angularVelocity: number;
  impact: number;
}

interface Axis { readonly x: number; readonly z: number }
interface Box {
  readonly x: number;
  readonly z: number;
  readonly across: Axis;
  readonly along: Axis;
  readonly halfWidth: number;
  readonly halfLength: number;
}
interface Contact {
  readonly normal: Axis;
  readonly depth: number;
  readonly other?: Box;
}

interface Impact {
  readonly speedChange: number;
  readonly spin: number;
}

const X: Axis = { x: 1, z: 0 };
const Z: Axis = { x: 0, z: 1 };
const EPSILON = 1e-10;
const SKIN = 1e-8;
const GENTLE_CONTACT_SPEED = 0.18;
const MAX_IMPACT_SPIN = 4;
const FULL_IMPACT_SPEED_CHANGE = 2.8;

export function boardFootprint(bounds: GridBounds, cellSize: number): Footprint {
  return {
    minX: (bounds.minX - 0.5) * cellSize, maxX: (bounds.maxX + 0.5) * cellSize,
    minZ: (bounds.minZ - 0.5) * cellSize, maxZ: (bounds.maxZ + 0.5) * cellSize,
  };
}

export function placedFootprint(
  block: PlacedRoadBlock, piece: RoadBlockPieceDefinition, cellSize: number, cityId: string,
): Footprint {
  // Generated walls use normalized cell units; the model envelope and roof never drive contact.
  const { position, scale } = getBlockWorldTransform(block, cellSize);
  const style = piece.generatedBuildingStyle;
  const [offsetX, offsetZ] = piece.modelOffsetXZ ?? [0, 0];
  const local = style ? generateBuildingDescriptor(cityId, block, style).footprint : {
    minX: piece.bounds.min[0] + offsetX, maxX: piece.bounds.max[0] + offsetX,
    minZ: piece.bounds.min[2] + offsetZ, maxZ: piece.bounds.max[2] + offsetZ,
  };
  const footprintScale = style ? cellSize : scale;
  // A quarter-turn preserves axis alignment, including with an off-center pivot.
  const corners = [local.minX, local.maxX].flatMap((x) =>
    [local.minZ, local.maxZ].map((z) =>
      rotateLocalPointXZ({ x: x * footprintScale, z: z * footprintScale }, block.rotation)));
  return {
    minX: position.x + Math.min(...corners.map((p) => p.x)),
    maxX: position.x + Math.max(...corners.map((p) => p.x)),
    minZ: position.z + Math.min(...corners.map((p) => p.z)),
    maxZ: position.z + Math.max(...corners.map((p) => p.z)),
  };
}

export function createCollisionField(
  blocks: readonly PlacedRoadBlock[], bounds: GridBounds, cellSize: number, cityId: string,
  edges: readonly CliffEdge[] = [], bridgeStructures: readonly BridgeStructure[] = [], collisionGround?: SampleGround,
): CollisionField {
  const obstacles = new Map<string, Footprint>();
  for (const block of blocks) {
    const piece = getRoadBlockPiece(block.pieceId);
    // Placement footprints of flat roads and lawn are not solid. Underpasses stay passable.
    if (!piece || piece.drivable || piece.graphicRole === 'ground') continue;
    const key = gridCoordKey(block);
    if (piece.id === 'overhead-lights') {
      // Each catalog ground polygon is one rectangular post, not the span under the beam.
      getPlacedGroundPolygons(block).forEach((post, index) => {
        obstacles.set(`${key}:post-${index}`, {
          minX: Math.min(...post.map(([x]) => x)) * cellSize,
          maxX: Math.max(...post.map(([x]) => x)) * cellSize,
          minZ: Math.min(...post.map(([, z]) => z)) * cellSize,
          maxZ: Math.max(...post.map(([, z]) => z)) * cellSize,
        });
      });
    } else {
      obstacles.set(key, placedFootprint(block, piece, cellSize, cityId));
    }
  }
  const cliffs = edges.map((edge) => ({
    minX: Math.min(edge.x1, edge.x2), maxX: Math.max(edge.x1, edge.x2),
    minZ: Math.min(edge.z1, edge.z2), maxZ: Math.max(edge.z1, edge.z2), edge,
  }));
  return { board: boardFootprint(bounds, cellSize), obstacles, cliffs, bridgeStructures, collisionGround };
}

function carBox(car: CarPose): Box {
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const { width, length } = CAR_ARCHETYPES[car.archetype];
  return { x: car.x, z: car.z, across: { x: cos, z: sin }, along: { x: -sin, z: cos },
    halfWidth: width / 2, halfLength: length / 2 };
}

function staticBox({ minX, maxX, minZ, maxZ }: Footprint): Box {
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, across: X, along: Z,
    halfWidth: (maxX - minX) / 2, halfLength: (maxZ - minZ) / 2 };
}

function cliffBox(wall: CliffWall): Box {
  const edge = wall.edge;
  if (!edge?.roadCut) return staticBox(wall);
  const dx = edge.x2 - edge.x1;
  const dz = edge.z2 - edge.z1;
  const length = Math.hypot(dx, dz);
  return {
    x: (edge.x1 + edge.x2) / 2, z: (edge.z1 + edge.z2) / 2,
    across: { x: -dz / length, z: dx / length }, along: { x: dx / length, z: dz / length },
    halfWidth: 0, halfLength: length / 2,
  };
}

function radiusOn(box: Box, axis: Axis): number {
  return Math.abs(box.across.x * axis.x + box.across.z * axis.z) * box.halfWidth
    + Math.abs(box.along.x * axis.x + box.along.z * axis.z) * box.halfLength;
}

/** SAT: shallowest separating translation, pointing away from b toward a. */
function boxContact(a: Box, b: Box): Contact | undefined {
  let result: Contact | undefined;
  for (const axis of [b.across, b.along, a.across, a.along]) {
    const offset = (a.x - b.x) * axis.x + (a.z - b.z) * axis.z;
    const depth = radiusOn(a, axis) + radiusOn(b, axis) - Math.abs(offset);
    if (depth <= EPSILON) return undefined;
    if (!result || depth < result.depth - EPSILON) {
      result = { normal: offset < 0 ? { x: -axis.x, z: -axis.z } : axis, depth, other: b };
    }
  }
  return result;
}

function prismContact(box: Box, prism: BridgePrism): Contact | undefined {
  const { footprint } = prism;
  const axes = footprint.map(([x, z], i) => {
    const [ex, ez] = footprint[(i + 1) % footprint.length]!;
    const length = Math.hypot(ex - x, ez - z);
    return { x: (z - ez) / length, z: (ex - x) / length };
  });
  let contact: Contact | undefined;
  for (const axis of [...axes, box.across, box.along]) {
    const span = footprint.map(([x, z]) => (x - box.x) * axis.x + (z - box.z) * axis.z);
    const radius = radiusOn(box, axis);
    const forward = Math.max(...span) + radius;
    const backward = radius - Math.min(...span);
    const depth = Math.min(forward, backward);
    if (depth <= EPSILON) return undefined;
    if (!contact || depth < contact.depth - EPSILON) {
      contact = { depth, normal: forward < backward ? axis : { x: -axis.x, z: -axis.z } };
    }
  }
  return contact;
}

export function carCorners(pose: CarPose): readonly GroundPoint[] {
  const { x, z, across, along, halfWidth, halfLength } = carBox(pose);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([side, end]) => [
    x + side! * across.x * halfWidth + end! * along.x * halfLength,
    z + side! * across.z * halfWidth + end! * along.z * halfLength,
  ]);
}

export function isCarPoseClear(field: CollisionField, pose: CarPose, other?: CarPose): boolean {
  return staticContacts(field, pose).next().done === true
    && (!other || !pairContact(field, pose, other));
}

function contactHeight(field: CollisionField, car: CarPose): number {
  return field.collisionGround?.(car.x, car.z, car.y).y ?? car.y ?? 0;
}

function followsGround(car: CarPose): boolean {
  return car.grounded ?? car.y === undefined;
}

function pairHeight(field: CollisionField, car: CarPose, x: number, z: number): number {
  if (!followsGround(car)) return car.y ?? 0;
  const y = contactHeight(field, car);
  const localY = field.collisionGround?.(x, z, y).y ?? y;
  if (localY === y) return y;
  // A body supported by a level bridge can overhang the slab. Its overhang
  // stays at deck height even if the sampler now sees the ground below.
  const onSlab = field.bridgeStructures?.some((slab) => slab.deck && Math.abs(y - slab.maxY) < EPSILON
    && car.x >= slab.minX && car.x <= slab.maxX && car.z >= slab.minZ && car.z <= slab.maxZ);
  return onSlab ? y : localY;
}

function pairContact(field: CollisionField, a: CarPose, b: CarPose): Contact | undefined {
  const boxA = carBox(a);
  const boxB = carBox(b);
  const contact = boxContact(boxA, boxB);
  if (!contact) return undefined;
  // The cars' bases follow their respective decks under the shared contact face.
  // On a grade their centre heights can differ even when their noses meet.
  const { normal, depth } = contact;
  const tangent = tangentTo(normal);
  const face = radiusOn(boxA, normal) - depth / 2;
  const offset = contactOffset(boxA, boxB, tangent);
  const x = boxA.x - normal.x * face + tangent.x * offset;
  const z = boxA.z - normal.z * face + tangent.z * offset;
  const difference = pairHeight(field, a, x, z) - pairHeight(field, b, x, z);
  return difference < CAR_ARCHETYPES[b.archetype].height
    && difference > -CAR_ARCHETYPES[a.archetype].height ? contact : undefined;
}

function roadContinuesAcrossCliff(field: CollisionField, car: CarPose, wall: CliffWall, across: Axis): boolean {
  const { edge } = wall;
  if (!field.collisionGround || edge?.a1 === undefined || edge.a2 === undefined
    || edge.b1 === undefined || edge.b2 === undefined) return false;
  const x = Math.min(wall.maxX, Math.max(wall.minX, car.x));
  const z = Math.min(wall.maxZ, Math.max(wall.minZ, car.z));
  const t = across === X ? (z - edge.z1) / (edge.z2 - edge.z1) : (x - edge.x1) / (edge.x2 - edge.x1);
  const wallTop = Math.max(edge.a1 + t * (edge.a2 - edge.a1), edge.b1 + t * (edge.b2 - edge.b1));
  const d = 1e-6;
  const before = field.collisionGround(x - across.x * d, z - across.z * d, car.y);
  const after = field.collisionGround(x + across.x * d, z + across.z * d, car.y);
  return (before.surface === 'road' || before.surface === 'dirt') && (after.surface === 'road' || after.surface === 'dirt')
    && Math.abs(before.y - after.y) < d * 10 && Math.min(before.y, after.y) >= wallTop - d * 10;
}

function* staticContacts(field: CollisionField, car: CarPose, previous?: CarPose): Generator<Contact> {
  let box = carBox(car);
  const rx = radiusOn(box, X);
  const rz = radiusOn(box, Z);
  const { minX, maxX, minZ, maxZ } = field.board;
  if (box.x - rx < minX - EPSILON) yield { normal: X, depth: minX - (box.x - rx) };
  if (box.x + rx > maxX + EPSILON) yield { normal: { x: -1, z: 0 }, depth: box.x + rx - maxX };
  if (box.z - rz < minZ - EPSILON) yield { normal: Z, depth: minZ - (box.z - rz) };
  if (box.z + rz > maxZ + EPSILON) yield { normal: { x: 0, z: -1 }, depth: box.z + rz - maxZ };

  for (const footprint of field.obstacles.values()) {
    // Projection of an earlier contact may have moved the car into another footprint.
    if (box.x !== car.x || box.z !== car.z) box = { ...box, x: car.x, z: car.z };
    if (box.x + rx <= footprint.minX || box.x - rx >= footprint.maxX
      || box.z + rz <= footprint.minZ || box.z - rz >= footprint.maxZ) continue;
    const contact = boxContact(box, staticBox(footprint));
    if (contact) yield contact;
  }

  for (const bridge of field.bridgeStructures ?? []) {
    // Keep the approach height during projection so a contact cannot knock
    // the car down to the road below the rail it just struck.
    if (box.x !== car.x || box.z !== car.z) box = { ...box, x: car.x, z: car.z };
    if (box.x + rx <= bridge.minX || box.x - rx >= bridge.maxX
      || box.z + rz <= bridge.minZ || box.z - rz >= bridge.maxZ) continue;
    const y = car.y ?? contactHeight(field, car);
    const height = CAR_ARCHETYPES[car.archetype].height;
    if (y + height <= bridge.minY + EPSILON || y >= bridge.maxY - EPSILON) continue;
    const shaped = isBridgePrism(bridge);
    if (bridge.deck && field.collisionGround && (!shaped || followsGround(car))) {
      // The leading end may reach the slab before the car's centre leaves
      // a rising approach. Check the local deck height at the overlapping end.
      const reachX = Math.min(bridge.maxX - 1e-6, Math.max(bridge.minX + 1e-6, car.x));
      const reachZ = Math.min(bridge.maxZ - 1e-6, Math.max(bridge.minZ + 1e-6, car.z));
      const deck = field.collisionGround(reachX, reachZ, y);
      const top = shaped ? bridge.base(reachX, reachZ) + bridge.depth : bridge.maxY;
      if ((!shaped || deck.surface === 'road' || deck.surface === 'dirt') && Math.abs(deck.y - top) < EPSILON) continue;
    }
    if (shaped) {
      const base = bridge.base(previous?.x ?? car.x, previous?.z ?? car.z);
      if (y + height <= base + EPSILON || y >= base + bridge.depth - EPSILON) continue;
      const contact = prismContact(box, bridge);
      if (contact) yield contact;
      continue;
    }
    const contact = boxContact(box, staticBox(bridge));
    if (contact) yield contact;
  }

  for (const edge of field.cliffs ?? []) {
    if (box.x !== car.x || box.z !== car.z) box = { ...box, x: car.x, z: car.z };
    if (Math.max(box.x, previous?.x ?? box.x) + rx < edge.minX
      || Math.min(box.x, previous?.x ?? box.x) - rx > edge.maxX
      || Math.max(box.z, previous?.z ?? box.z) + rz < edge.minZ
      || Math.min(box.z, previous?.z ?? box.z) - rz > edge.maxZ) continue;
    const wall = cliffBox(edge);
    // A cliff is a two-sided, zero-thickness wall. A competing contact can
    // displace the centre beyond it. In that case recover to the approach side.
    const cut = edge.edge?.roadCut;
    const across = cut ? wall.across : edge.minX === edge.maxX ? X : Z;
    const along = cut ? wall.along : across === X ? Z : X;
    if (cut && car.grounded === false && car.y !== undefined
      && car.y >= Math.max(edge.edge?.b1 ?? 0, edge.edge?.b2 ?? 0) - EPSILON) continue;
    if (!cut && roadContinuesAcrossCliff(field, car, edge, across)) continue;
    if (previous) {
      const before = (previous.x - wall.x) * across.x + (previous.z - wall.z) * across.z;
      const after = (box.x - wall.x) * across.x + (box.z - wall.z) * across.z;
      if (before * after < 0) {
        const t = before / (before - after);
        const x = previous.x + (box.x - previous.x) * t;
        const z = previous.z + (box.z - previous.z) * t;
        const span = (x - wall.x) * along.x + (z - wall.z) * along.z;
        if (Math.abs(span) <= radiusOn(wall, along)) {
          const sign = Math.sign(before);
          yield { normal: { x: across.x * sign, z: across.z * sign },
            depth: radiusOn(box, across) + Math.abs(after), other: wall };
          continue;
        }
      }
    }
    const contact = boxContact(box, wall);
    if (contact) yield contact;
  }
}

function restitution(closingSpeed: number): number {
  // Don't chatter under gentle or sustained pressure.
  return closingSpeed > GENTLE_CONTACT_SPEED ? 0.2 : 0;
}

function tangentTo(normal: Axis): Axis {
  return { x: -normal.z, z: normal.x };
}

/** Midpoint of the shared span along the contact face. Board faces use the car's span. */
function contactOffset(car: Box, other: Box | undefined, tangent: Axis): number {
  if (!other) return 0;
  const offset = (other.x - car.x) * tangent.x + (other.z - car.z) * tangent.z;
  const extent = radiusOn(car, tangent);
  const otherExtent = radiusOn(other, tangent);
  return (Math.max(-extent, offset - otherExtent) + Math.min(extent, offset + otherExtent)) / 2;
}

function resolveStatic(car: CarBody, { normal, depth, other }: Contact): Impact | undefined {
  car.x += normal.x * (depth + SKIN);
  car.z += normal.z * (depth + SKIN);
  const closingSpeed = -(car.velocityX * normal.x + car.velocityZ * normal.z);
  if (closingSpeed <= 0) return undefined;
  const tangent = tangentTo(normal);
  const tangentSpeed = car.velocityX * tangent.x + car.velocityZ * tangent.z;
  const incidence = closingSpeed / Math.hypot(closingSpeed, tangentSpeed);
  const rebound = restitution(closingSpeed);
  const speedChange = closingSpeed * (1 + rebound);
  const scrub = rebound > 0 ? 0.06 * incidence * tangentSpeed : 0;
  car.velocityX += speedChange * normal.x - scrub * tangent.x;
  car.velocityZ += speedChange * normal.z - scrub * tangent.z;
  if (rebound === 0) return undefined;

  const box = carBox(car);
  const offset = contactOffset(box, other, tangent) / radiusOn(box, tangent);
  // A square approach adds spin even when the contact is centred.
  const square = Math.max(0, (incidence - 0.8) / 0.2);
  // When neither the contact offset nor the slide gives a direction, turn the nose away.
  const noseTurn = box.across.x * normal.x + box.across.z * normal.z;
  const direction = Math.abs(offset) > EPSILON ? -Math.sign(offset)
    : Math.abs(tangentSpeed) > EPSILON ? -Math.sign(tangentSpeed)
    : noseTurn < -EPSILON ? -1 : 1;
  return { speedChange, spin: speedChange * (-offset + direction * square * 0.85) };
}

function resolvePair(a: CarBody, b: CarBody, { normal, depth }: Contact): readonly [Impact, Impact] | undefined {
  const invA = 1 / CAR_ARCHETYPES[a.archetype].mass;
  const invB = 1 / CAR_ARCHETYPES[b.archetype].mass;
  const weight = invA / (invA + invB);
  const correction = depth + SKIN;
  a.x += normal.x * correction * weight;
  a.z += normal.z * correction * weight;
  b.x -= normal.x * correction * (1 - weight);
  b.z -= normal.z * correction * (1 - weight);
  const closingSpeed = -((a.velocityX - b.velocityX) * normal.x + (a.velocityZ - b.velocityZ) * normal.z);
  if (closingSpeed <= 0) return undefined;
  const rebound = restitution(closingSpeed);
  const impulse = closingSpeed * (1 + rebound);
  const changeA = impulse * weight;
  const changeB = impulse * (1 - weight);
  a.velocityX += changeA * normal.x;
  a.velocityZ += changeA * normal.z;
  b.velocityX -= changeB * normal.x;
  b.velocityZ -= changeB * normal.z;
  if (rebound === 0) return undefined;

  const boxA = carBox(a);
  const boxB = carBox(b);
  const tangent = tangentTo(normal);
  return [
    { speedChange: changeA, spin: -changeA * contactOffset(boxA, boxB, tangent) / radiusOn(boxA, tangent) },
    { speedChange: changeB, spin: changeB * contactOffset(boxB, boxA, tangent) / radiusOn(boxB, tangent) },
  ];
}

type Bodies = readonly [CarBody, CarBody?];
const BODY_INDICES = [0, 1] as const;

function solve(field: CollisionField, cars: Bodies, previous: Bodies) {
  const [a, b] = cars;
  const impacts: [Impact?, Impact?] = [];
  function record(player: 0 | 1, impact: Impact | undefined) {
    if (impact && impact.speedChange > (impacts[player]?.speedChange ?? 0)) impacts[player] = impact;
  }
  // Check the proposed poses too: static projection could move the bodies apart before
  // the first pair resolution, but those proposals aren't safe to roll back independently.
  let pairTouched = Boolean(b && pairContact(field, a, b));
  let contacted = false;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    contacted = false;
    for (const player of BODY_INDICES) {
      const car = cars[player];
      if (!car) continue;
      for (const contact of staticContacts(field, car, previous[player])) {
        record(player, resolveStatic(car, contact));
        contacted = true;
      }
    }
    const pair = b && pairContact(field, a, b);
    if (b && pair) {
      const impact = resolvePair(a, b, pair);
      record(0, impact?.[0]);
      record(1, impact?.[1]);
      contacted = true;
      pairTouched = true;
    }
    if (!contacted) break;
  }
  // Solver iterations enforce separation; count only the strongest impulse per body
  // so corrections inside a crowded corner cannot stack spin or presentation cues.
  for (const player of BODY_INDICES) {
    const car = cars[player];
    const impact = impacts[player];
    if (!car || !impact) continue;
    car.impact = Math.max(car.impact, Math.min(1, impact.speedChange / FULL_IMPACT_SPEED_CHANGE));
    car.angularVelocity = Math.max(-MAX_IMPACT_SPIN, Math.min(MAX_IMPACT_SPIN, car.angularVelocity + impact.spin));
  }
  if (!contacted) return undefined;
  const blocked = [
    !staticContacts(field, a, previous[0]).next().done,
    Boolean(b && !staticContacts(field, b, previous[1]).next().done),
  ] as const;
  if (blocked.some(Boolean) || (b && pairContact(field, a, b))) return { blocked, pairTouched };
  return undefined;
}

/** Certify separation for the whole accepted motion against a car that stays put. */
function clearsParkedCar(field: CollisionField, from: CarBody, to: CarBody, parked: CarBody): boolean {
  const start = carBox(from);
  const fixed = carBox(parked);
  const parkedY = parked.y ?? 0;
  const fromHeight = (from.y ?? 0) - parkedY;
  const toHeight = (to.y ?? 0) - parkedY;
  const verticallySeparate = Math.min(fromHeight, toHeight) >= CAR_ARCHETYPES[parked.archetype].height
    || Math.max(fromHeight, toHeight) <= -CAR_ARCHETYPES[from.archetype].height;
  if (verticallySeparate && (!field.collisionGround
    || (keepsBodyHeight(field, from, to, start) && keepsBodyHeight(field, parked, parked, fixed)))) return true;
  // Any corner's projection can grow by at most its distance from the center times
  // the angle turned. Use a single separating axis for the entire pose sweep.
  const turnPadding = Math.hypot(start.halfWidth, start.halfLength) * Math.abs(to.heading - from.heading);
  return [start.across, start.along, fixed.across, fixed.along].some((axis) => {
    const first = (from.x - parked.x) * axis.x + (from.z - parked.z) * axis.z;
    const last = (to.x - parked.x) * axis.x + (to.z - parked.z) * axis.z;
    const clearance = radiusOn(start, axis) + radiusOn(fixed, axis) + turnPadding;
    return Math.min(first, last) >= clearance - EPSILON || Math.max(first, last) <= -clearance + EPSILON;
  });
}

function keepsBodyHeight(field: CollisionField, from: CarPose, to: CarPose, box: Box): boolean {
  if (!followsGround(from) && !followsGround(to)) return true;
  if (from.y === undefined || from.y !== to.y || !field.levelRoadCovers) return false;
  // The shared contact point is within one corner radius along each contact
  // axis. Cover its world-space bounds as well as the centre's path.
  const reach = Math.SQRT2 * Math.hypot(box.halfWidth, box.halfLength);
  return field.levelRoadCovers({
    minX: Math.min(from.x, to.x) - reach, maxX: Math.max(from.x, to.x) + reach,
    minZ: Math.min(from.z, to.z) - reach, maxZ: Math.max(from.z, to.z) + reach,
  }, from.y);
}

/** Solve competing static and two-car contacts before committing the new poses. */
export function resolveContacts(
  field: CollisionField, cars: Bodies, previous: Bodies, driveWithoutTurn: (player: 0 | 1) => CarBody,
): void {
  const proposed = cars.map((car) => car && { ...car });
  const initialFailure = solve(field, cars, previous);
  if (!initialFailure) return;
  let failure = initialFailure;
  let pairTouched = initialFailure.pairTouched;

  // Competing contacts can leave no room for the new heading (e.g. between two trees).
  // Reintegrate translation at the last valid heading and solve again from fresh proposals.
  const retry = BODY_INDICES.map((player) => {
    const car = proposed[player];
    const old = previous[player];
    return car && old && car.heading !== old.heading && (initialFailure.pairTouched || initialFailure.blocked[player]);
  });
  if (retry.some(Boolean)) {
    for (const player of BODY_INDICES) {
      const car = cars[player];
      if (car) Object.assign(car, retry[player] ? driveWithoutTurn(player) : proposed[player]);
    }
    const retryFailure = solve(field, cars, previous);
    if (!retryFailure) return;
    failure = retryFailure;
    pairTouched ||= retryFailure.pairTouched;
  }

  // Retain a clear car's motion only when there was no pair contact and that motion
  // also clears the other car's restored pose. Otherwise roll the pair back together.
  let keep: 0 | 1 | undefined;
  if (!pairTouched && failure.blocked[0] !== failure.blocked[1]) {
    const clear = failure.blocked[0] ? 1 : 0;
    const parked = previous[clear === 0 ? 1 : 0];
    const from = previous[clear];
    const to = cars[clear];
    if (parked && from && to && clearsParkedCar(field, from, to, parked)) keep = clear;
  }
  for (const player of BODY_INDICES) {
    if (player === keep) continue;
    const car = cars[player];
    const old = previous[player];
    // Keep the constrained velocities and impact so the cars can slide or steer out next tick.
    if (car && old) Object.assign(car, { x: old.x, z: old.z, heading: old.heading });
  }
}
