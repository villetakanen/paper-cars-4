import { generateBuildingDescriptor } from '../city/buildings.js';
import { isBridgePrism, type BridgeVolume } from '../city/bridge.js';
import { getRoadBlockPiece, type GroundPoint, type RoadBlockPieceDefinition } from '../city/catalog.js';
import { getPlacedGroundPolygons } from '../city/footprints.js';
import {
  getBlockWorldTransform,
  gridCoordKey,
  rotateLocalPointXZ,
  type GridBounds,
  type PlacedRoadBlock,
} from '../city/grid.js';
import { HEIGHT_STEP, PAVEMENT_HEIGHT } from '../city/profile.js';
import { CAR_ARCHETYPES, type CarId } from './cars.js';
import {
  add, carVolume, CONTACT_EPSILON as EPSILON, contactPoint, cross, dot, orientedBody, polygonShape,
  scale, separatingContact, sub, vec, vertices, X as WORLD_X, Y, Z as WORLD_Z, type Contact as SpatialContact,
  type OrientedBody, type Vec,
} from './contactGeometry.js';
import type { SampleGround } from './surfaces.js';
import { sceneryTreeCanopyBase, sceneryTreeTrunkRadius, type SceneryObject } from '../city/scenery.js';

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
  readonly obstacleHeights?: ReadonlyMap<string, { readonly minY: number; readonly maxY: number }>;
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
  readonly pitch?: number;
  readonly roll?: number;
}

export interface CarBody extends CarPose {
  x: number;
  z: number;
  heading: number;
  velocityX: number;
  velocityZ: number;
  angularVelocity: number;
  impact: number;
  y?: number;
  vy?: number;
  pitch?: number;
  roll?: number;
  pitchRate?: number;
  rollRate?: number;
  tumbleSeconds?: number;
  /** Accepted vertical projection/velocity, ahead of the normal suspension commit. */
  verticalContact?: { y: number; vy: number; pitch: number; roll: number };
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
  readonly spatial?: SpatialContact;
  readonly volume?: OrientedBody;
  readonly otherVolume?: OrientedBody;
  readonly pose?: BodySample;
  readonly otherPose?: BodySample;
}

interface Impact {
  readonly speedChange: number;
  readonly spin: number;
  readonly pitch?: number;
  readonly roll?: number;
}

const X: Axis = { x: 1, z: 0 };
const Z: Axis = { x: 0, z: 1 };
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
  scenery: readonly SceneryObject[] = [],
): CollisionField {
  const obstacles = new Map<string, Footprint>();
  const obstacleHeights = new Map<string, { minY: number; maxY: number }>();
  for (const block of blocks) {
    const piece = getRoadBlockPiece(block.pieceId);
    // Placement footprints of flat roads and lawn are not solid. Underpasses stay passable.
    if (!piece || piece.drivable || piece.graphicRole === 'ground') continue;
    const key = gridCoordKey(block);
    const { position, scale: modelScale } = getBlockWorldTransform(block, cellSize);
    const sampled = collisionGround?.(position.x, position.z, 0);
    const seat = block.elevation === undefined
      ? (sampled?.y ?? 0) - (sampled?.surface === 'pavement' ? PAVEMENT_HEIGHT : 0)
      : block.elevation * HEIGHT_STEP;
    const offsetY = (piece.groundOffsetY ?? 0) * modelScale;
    const style = piece.generatedBuildingStyle;
    const heights = style
      ? { minY: seat, maxY: seat + generateBuildingDescriptor(cityId, block, style).wallHeight }
      : { minY: seat + piece.bounds.min[1] * modelScale + offsetY,
        maxY: seat + piece.bounds.max[1] * modelScale + offsetY };
    if (piece.id === 'overhead-lights') {
      // Each catalog ground polygon is one rectangular post, not the span under the beam.
      getPlacedGroundPolygons(block).forEach((post, index) => {
        obstacleHeights.set(`${key}:post-${index}`, heights);
        obstacles.set(`${key}:post-${index}`, {
          minX: Math.min(...post.map(([x]) => x)) * cellSize,
          maxX: Math.max(...post.map(([x]) => x)) * cellSize,
          minZ: Math.min(...post.map(([, z]) => z)) * cellSize,
          maxZ: Math.max(...post.map(([, z]) => z)) * cellSize,
        });
      });
    } else {
      obstacles.set(key, placedFootprint(block, piece, cellSize, cityId));
      obstacleHeights.set(key, heights);
    }
  }
  scenery.forEach((object, index) => {
    const { x, y, z, width, depth, height, kind, solid } = object;
    if (!solid) return;
    const key = `painted-${index}`;
    const canopyBase = kind === 'tree' ? y + sceneryTreeCanopyBase(object) : y;
    function volume(id: string, radiusX: number, radiusZ: number, minY: number, maxY: number) {
      obstacles.set(id, { minX: x - radiusX, maxX: x + radiusX, minZ: z - radiusZ, maxZ: z + radiusZ });
      obstacleHeights.set(id, { minY, maxY });
    }
    volume(key, width / 2, depth / 2, canopyBase, y + height);
    if (kind === 'tree') {
      const radius = sceneryTreeTrunkRadius(object);
      volume(`${key}:trunk`, radius, radius, y, canopyBase);
    }
  });
  const cliffs = edges.flatMap(splitCliff).map((edge) => ({
    minX: Math.min(edge.x1, edge.x2), maxX: Math.max(edge.x1, edge.x2),
    minZ: Math.min(edge.z1, edge.z2), maxZ: Math.max(edge.z1, edge.z2), edge,
  }));
  return { board: boardFootprint(bounds, cellSize), obstacles, obstacleHeights, cliffs, bridgeStructures, collisionGround };
}

function splitCliff(edge: CliffEdge): readonly CliffEdge[] {
  const { a1, a2, b1, b2 } = edge;
  if (a1 === undefined || a2 === undefined || b1 === undefined || b2 === undefined) return [edge];
  const first = a1 - b1, last = a2 - b2;
  if (first * last >= 0) return [edge];
  const t = first / (first - last);
  const x = edge.x1 + (edge.x2 - edge.x1) * t, z = edge.z1 + (edge.z2 - edge.z1) * t;
  const y = a1 + (a2 - a1) * t;
  // The face tapers to zero where the two sides exchange which is higher.
  return [{ ...edge, x2: x, z2: z, a2: y, b2: y }, { ...edge, x1: x, z1: z, a1: y, b1: y }];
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

export function carCorners(pose: CarPose): readonly GroundPoint[] {
  if (pose.pitch || pose.roll) {
    const points = vertices(carVolume(pose)).map(({ x, z }): GroundPoint => [x, z])
      .sort(([ax, az], [bx, bz]) => ax - bx || az - bz);
    function halfHull(points: GroundPoint[]) {
      const half: GroundPoint[] = [];
      for (const point of points) {
        while (half.length >= 2) {
          const [ax, az] = half[half.length - 2]!, [bx, bz] = half[half.length - 1]!;
          if ((bx - ax) * (point[1] - az) - (bz - az) * (point[0] - ax) > EPSILON) break;
          half.pop();
        }
        half.push(point);
      }
      return half.slice(0, -1);
    }
    return [...halfHull(points), ...halfHull(points.reverse())];
  }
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

type BodySample = Pick<CarPose, 'y' | 'grounded' | 'pitch' | 'roll'> & { readonly vy?: number };
type SampleBodyHeight<T extends CarPose> = (player: 0 | 1, car: T) => BodySample;

function sampledPose<T extends CarPose>(car: T, sample?: BodySample): T & BodySample {
  const vertical = (car as CarPose & Pick<CarBody, 'verticalContact'>).verticalContact;
  return sample || vertical ? { ...car, ...sample, ...(vertical && { ...vertical, grounded: false }) } : car;
}

function spatialContact(hit: SpatialContact, volume: OrientedBody, pose: BodySample,
  otherVolume?: OrientedBody, otherPose?: BodySample): Contact {
  return { ...hit, spatial: hit, volume, pose, otherVolume, otherPose };
}

function pairContact<T extends CarPose>(field: CollisionField, a: T, b: T,
  sampleHeight?: SampleBodyHeight<T>): Contact | undefined {
  const oriented = a.pitch !== undefined || a.roll !== undefined || b.pitch !== undefined || b.roll !== undefined;
  if (oriented) {
    // Cheap bound before invoking the vertical predictor, including sideways reach during a roll.
    const reach = (car: CarPose) => {
      const { width, height, length } = CAR_ARCHETYPES[car.archetype];
      return Math.hypot(width / 2, height, length / 2);
    };
    if (Math.hypot(a.x - b.x, a.z - b.z) >= reach(a) + reach(b)) return undefined;
    const poseA = sampledPose(a, sampleHeight?.(0, a));
    const poseB = sampledPose(b, sampleHeight?.(1, b));
    const volumeA = carVolume(poseA, poseA.y ?? contactHeight(field, poseA));
    const volumeB = carVolume(poseB, poseB.y ?? contactHeight(field, poseB));
    const hit = separatingContact(volumeA, volumeB, followsGround(poseA) && followsGround(poseB));
    return hit && spatialContact(hit, volumeA, poseA, volumeB, poseB);
  }
  const boxA = carBox(a), boxB = carBox(b);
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
  // Only sample vertical motion for candidates whose footprints actually overlap.
  const poseA = sampledPose(a, sampleHeight?.(0, a));
  const poseB = sampledPose(b, sampleHeight?.(1, b));
  const difference = pairHeight(field, poseA, x, z) - pairHeight(field, poseB, x, z);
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

function boundsVolume({ minX, maxX, minZ, maxZ }: Footprint, minY: number, maxY: number): OrientedBody {
  return orientedBody(vec((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2),
    [(maxX - minX) / 2, (maxY - minY) / 2, (maxZ - minZ) / 2]);
}

const bridgeSolids = new WeakMap<BridgeVolume, ReturnType<typeof polygonShape>>();
function bridgeSolid(bridge: BridgeVolume) {
  const cached = bridgeSolids.get(bridge);
  if (cached) return cached;
  const solid = isBridgePrism(bridge)
    ? polygonShape(bridge.footprint.map(([x, z]) => vec(x, bridge.base(x, z), z)), bridge.depth)
    : boundsVolume(bridge, bridge.minY, bridge.maxY);
  bridgeSolids.set(bridge, solid);
  return solid;
}

function* staticContacts(field: CollisionField, car: CarPose, previous?: CarPose, sample?: BodySample): Generator<Contact> {
  function current() {
    const pose = sampledPose(car, sample);
    const body = carVolume(pose, pose.y ?? contactHeight(field, pose));
    const [left, right] = body.span(WORLD_X), [near, far] = body.span(WORLD_Z);
    const overlaps = (area: Footprint) => right > area.minX && left < area.maxX && far > area.minZ && near < area.maxZ;
    return { pose, body, overlaps };
  }
  let { pose, body, overlaps } = current();
  function refresh() { ({ pose, body, overlaps } = current()); }
  const { minX, maxX, minZ, maxZ } = field.board;
  for (const [normal, edge] of [[WORLD_X, minX], [scale(WORLD_X, -1), -maxX],
    [WORLD_Z, minZ], [scale(WORLD_Z, -1), -maxZ]] as const) {
    const depth = edge - body.span(normal)[0];
    if (depth > EPSILON) {
      yield spatialContact({ depth, normal, point: contactPoint(body, normal) }, body, pose);
      refresh();
    }
  }

  for (const [key, footprint] of field.obstacles) {
    if (!overlaps(footprint)) continue;
    const heights = field.obstacleHeights?.get(key);
    const [low, high] = body.span(Y);
    const obstacle = boundsVolume(footprint, heights?.minY ?? low - 1, heights?.maxY ?? high + 1);
    const hit = separatingContact(body, obstacle, followsGround(pose));
    if (hit) {
      yield spatialContact(hit, body, pose);
      refresh();
    }
  }

  for (const bridge of field.bridgeStructures ?? []) {
    if (!overlaps(bridge)) continue;
    const [low, high] = body.span(Y);
    if (high <= bridge.minY + EPSILON || low >= bridge.maxY - EPSILON) continue;
    const shaped = isBridgePrism(bridge);
    if (bridge.deck && field.collisionGround && pose.grounded !== false && (previous ?? car).grounded !== false) {
      // Wheel support owns the slab's top on the entered deck, not its underside.
      // Match the connected approach at the overlapping end despite per-tick pitch/load lag.
      const x = Math.min(bridge.maxX - 1e-6, Math.max(bridge.minX + 1e-6, car.x));
      const z = Math.min(bridge.maxZ - 1e-6, Math.max(bridge.minZ + 1e-6, car.z));
      const deck = field.collisionGround(x, z, pose.y);
      const top = shaped ? bridge.base(x, z) + bridge.depth : bridge.maxY;
      if (Math.abs(deck.y - top) <= EPSILON && (pose.y ?? deck.y) >= top - PAVEMENT_HEIGHT - 0.015) continue;
    }
    const solid = bridgeSolid(bridge);
    const hit = separatingContact(body, solid, followsGround(previous ?? pose));
    if (hit) {
      let resolved = hit;
      if (bridge.deck && previous && !followsGround(previous)) {
        const before = carVolume(previous);
        // Force a crossing from below back below, even near the edge where SAT's
        // shortest translation might point sideways or through the slab's top.
        const up = solid.normals.find(n => Math.abs(n.y) > EPSILON) ?? Y;
        const normal = up.y > 0 ? up : scale(up, -1);
        const [bottom] = solid.span(normal);
        if (before.span(normal)[1] <= bottom + EPSILON) {
          resolved = { normal: scale(normal, -1), depth: body.span(normal)[1] - bottom,
            point: contactPoint(body, scale(normal, -1), solid) };
        } else if (followsGround(pose) && before.span(normal)[0] >= solid.span(normal)[1] - EPSILON) {
          // A downward wheels-first landing on the top belongs to suspension.
          continue;
        }
      }
      yield spatialContact(resolved, body, pose);
      refresh();
    }
  }

  for (const wall of field.cliffs ?? []) {
    if (!overlaps(wall) && (!previous || Math.max(car.x, previous.x) < wall.minX
      || Math.min(car.x, previous.x) > wall.maxX || Math.max(car.z, previous.z) < wall.minZ
      || Math.min(car.z, previous.z) > wall.maxZ)) continue;
    const edge = wall.edge;
    if (!edge || edge.a1 === undefined || edge.a2 === undefined || edge.b1 === undefined || edge.b2 === undefined) {
      const contact = boxContact(carBox(car), cliffBox(wall));
      if (contact) { yield contact; refresh(); }
      continue;
    }
    const dx = edge.x2 - edge.x1, dz = edge.z2 - edge.z1;
    const length = Math.hypot(dx, dz);
    if (length <= EPSILON) continue;
    const across = vec(-dz / length, 0, dx / length);
    const start = vec(edge.x1, 0, edge.z1);
    const plane = dot(start, across);
    const approach = previous ?? car;
    const originBefore = vec(approach.x, 0, approach.z);
    const before = dot(originBefore, across) - plane;
    const after = dot(vec(car.x, 0, car.z), across) - plane;
    const crossed = before * after < 0;
    if (!crossed && !overlaps(wall)) continue;
    if (!edge.roadCut && roadContinuesAcrossCliff(field, car, wall, dx === 0 ? X : Z)) continue;
    const aIsPositive = edge.roadCut || dx === 0;
    const fromA = (before > 0) === aIsPositive;
    const t = Math.max(0, Math.min(1, ((car.x - edge.x1) * dx + (car.z - edge.z1) * dz) / length ** 2));
    const ay = edge.a1 + t * (edge.a2 - edge.a1), by = edge.b1 + t * (edge.b2 - edge.b1);
    const lip = Math.max(ay, by);
    // Leaving an unguarded high side is loss of support, not a head-on impact
    // with the exposed face below the wheels. Airborne/overturned bodies still hit it.
    if (followsGround(approach) && (approach.y ?? contactHeight(field, approach)) >= lip - PAVEMENT_HEIGHT
      && (fromA ? ay >= by : by >= ay)) continue;
    const solid = polygonShape([
      vec(edge.x1, Math.min(edge.a1, edge.b1), edge.z1), vec(edge.x2, Math.min(edge.a2, edge.b2), edge.z2),
      vec(edge.x2, Math.max(edge.a2, edge.b2), edge.z2), vec(edge.x1, Math.max(edge.a1, edge.b1), edge.z1),
    ]);
    // If projection or motion carried the centre past the zero-thickness face,
    // test at the crossing before putting it back on the approach side.
    const fraction = crossed ? before / (before - after) : 1;
    const check = crossed ? carVolume({ ...pose, x: approach.x + (pose.x - approach.x) * fraction,
      z: approach.z + (pose.z - approach.z) * fraction },
    (approach.y ?? pose.y ?? 0) + ((pose.y ?? 0) - (approach.y ?? pose.y ?? 0)) * fraction) : body;
    if (!separatingContact(check, solid)) continue;
    const normal = scale(across, before === 0 ? (after < 0 ? -1 : 1) : Math.sign(before));
    const depth = dot(start, normal) - body.span(normal)[0];
    if (depth > EPSILON) {
      yield spatialContact({ depth, normal, point: contactPoint(body, normal, solid) }, body, pose);
      refresh();
    }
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

function poseVelocity(car: CarBody, pose?: BodySample): Vec {
  return vec(car.velocityX, car.verticalContact?.vy ?? pose?.vy ?? car.vy ?? 0, car.velocityZ);
}

function velocityAtPoint(car: CarBody, body: OrientedBody, point: Vec, pose?: BodySample): Vec {
  const linear = poseVelocity(car, pose);
  if (car.tumbleSeconds === undefined) return linear;
  const across = vec(Math.cos(car.heading), 0, Math.sin(car.heading));
  const spin = add(scale(Y, -car.angularVelocity),
    add(scale(across, car.pitchRate ?? 0), scale(body.axes[2], car.rollRate ?? 0)));
  return add(linear, cross(spin, sub(point, body.center)));
}

function projectBody(car: CarBody, normal: Vec, distance: number, pose?: BodySample) {
  car.x += normal.x * distance;
  car.z += normal.z * distance;
  if (Math.abs(normal.y * distance) > EPSILON) {
    const y = car.verticalContact?.y ?? pose?.y ?? car.y ?? 0;
    car.verticalContact = { y: y + normal.y * distance, vy: poseVelocity(car, pose).y,
      pitch: pose?.pitch ?? car.pitch ?? 0, roll: pose?.roll ?? car.roll ?? 0 };
    car.y = car.verticalContact.y;
    car.vy = car.verticalContact.vy;
  }
}

function applyVelocity(car: CarBody, delta: Vec) {
  car.velocityX += delta.x;
  car.velocityZ += delta.z;
  if (car.verticalContact) {
    car.verticalContact = { ...car.verticalContact, vy: car.verticalContact.vy + delta.y };
    car.vy = car.verticalContact.vy;
  }
}

function angularImpact(body: OrientedBody, car: CarPose, point: Vec, delta: Vec): Pick<Impact, 'pitch' | 'roll' | 'spin'> {
  const moment = cross(sub(point, body.center), delta);
  const { width, length, height } = CAR_ARCHETYPES[car.archetype];
  const across = vec(Math.cos(car.heading), 0, Math.sin(car.heading));
  // Inertia per unit mass for a box. Roll is about the pitched longitudinal axis.
  return { pitch: dot(moment, across) * 12 / (length ** 2 + height ** 2),
    roll: dot(moment, body.axes[2]) * 12 / (width ** 2 + height ** 2),
    spin: -moment.y * 6 / (width ** 2 + length ** 2) };
}

function resolveSpatialStatic(car: CarBody, hit: SpatialContact, body: OrientedBody, pose?: BodySample): Impact | undefined {
  projectBody(car, hit.normal, hit.depth + SKIN, pose);
  const velocity = velocityAtPoint(car, body, hit.point, pose);
  const closingSpeed = -dot(velocity, hit.normal);
  if (closingSpeed <= 0) return undefined;
  const rebound = restitution(closingSpeed);
  const speedChange = closingSpeed * (1 + rebound);
  const normalDelta = scale(hit.normal, speedChange);
  const tangent = add(velocity, scale(hit.normal, closingSpeed));
  const incidence = closingSpeed / Math.hypot(velocity.x, velocity.y, velocity.z);
  // Only horizontal drag here; gravity and vertical restitution handle the rest.
  const scrub = rebound > 0 ? scale(vec(tangent.x, 0, tangent.z), -0.06 * incidence) : vec(0, 0, 0);
  applyVelocity(car, add(normalDelta, scrub));
  if (!rebound) return undefined;
  const angular = angularImpact(body, car, hit.point, normalDelta);
  const square = Math.abs(hit.normal.y) < EPSILON ? Math.max(0, (incidence - 0.8) / 0.2) : 0;
  const across = vec(Math.cos(car.heading), 0, Math.sin(car.heading));
  const slide = dot(velocity, vec(-hit.normal.z, 0, hit.normal.x));
  // Retain the arcade nose deflection on a centred, square hit.
  const direction = Math.abs(angular.spin) > EPSILON ? Math.sign(angular.spin)
    : Math.abs(slide) > EPSILON ? -Math.sign(slide) : dot(across, hit.normal) < -EPSILON ? -1 : 1;
  return { ...angular, speedChange, spin: angular.spin + direction * square * 0.85 * speedChange };
}

function resolveStatic(car: CarBody, { normal, depth, other, spatial, volume, pose }: Contact): Impact | undefined {
  if (spatial && volume) return resolveSpatialStatic(car, spatial, volume, pose);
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

function resolvePair(a: CarBody, b: CarBody, contact: Contact): readonly [Impact, Impact] | undefined {
  const { normal, depth, spatial, volume, otherVolume, pose, otherPose } = contact;
  const invA = 1 / CAR_ARCHETYPES[a.archetype].mass;
  const invB = 1 / CAR_ARCHETYPES[b.archetype].mass;
  const weight = invA / (invA + invB);
  const correction = depth + SKIN;
  if (spatial && volume && otherVolume) {
    const n = spatial.normal;
    const reverse = scale(n, -1);
    // Supported cars do not get pushed down through their supporting surface.
    // In a vertical stack the free car takes that portion of the projection.
    const movementA = n.y < -EPSILON && pose?.grounded ? 0
      : n.y > EPSILON && otherPose?.grounded ? 1 : weight;
    projectBody(a, n, correction * movementA, pose);
    projectBody(b, reverse, correction * (1 - movementA), otherPose);
    const pointB = contactPoint(otherVolume, reverse, volume);
    const closing = -dot(sub(velocityAtPoint(a, volume, spatial.point, pose),
      velocityAtPoint(b, otherVolume, pointB, otherPose)), n);
    if (closing <= 0) return undefined;
    const rebound = restitution(closing);
    const changeA = closing * (1 + rebound) * movementA;
    const changeB = closing * (1 + rebound) * (1 - movementA);
    const deltaA = scale(n, changeA), deltaB = scale(reverse, changeB);
    applyVelocity(a, deltaA);
    applyVelocity(b, deltaB);
    if (!rebound) return undefined;
    // A downward blow may be supported by the ground without moving the
    // lower chassis down, but the contact still transfers load and torque.
    const loadA = movementA ? changeA : changeB * invA / invB;
    const loadB = movementA < 1 ? changeB : changeA * invB / invA;
    return [
      { ...angularImpact(volume, a, spatial.point, scale(n, loadA)), speedChange: loadA },
      { ...angularImpact(otherVolume, b, pointB, scale(reverse, loadB)), speedChange: loadB },
    ];
  }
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
const recoveryChecks = new WeakMap<CarBody, (pose: CarPose) => boolean>();

export function clearsRecoveryPose(field: CollisionField, car: CarBody, pose: CarPose): boolean {
  return recoveryChecks.get(car)?.(pose) ?? isCarPoseClear(field, pose);
}

function solve(field: CollisionField, cars: Bodies, previous: Bodies, sampleHeight?: SampleBodyHeight<CarBody>) {
  const [a, b] = cars;
  const impacts: [Impact?, Impact?] = [];
  function record(player: 0 | 1, impact: Impact | undefined) {
    if (impact && impact.speedChange > (impacts[player]?.speedChange ?? 0)) impacts[player] = impact;
  }
  // Check the proposed poses too: static projection could move the bodies apart before
  // the first pair resolution, but those proposals aren't safe to roll back independently.
  let pairTouched = Boolean(b && pairContact(field, a, b, sampleHeight));
  let contacted = false;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    contacted = false;
    for (const player of BODY_INDICES) {
      const car = cars[player];
      if (!car) continue;
      const old = previous[player];
      const sample = sampleHeight?.(player, car);
      for (const contact of staticContacts(field, car, old, sample)) {
        record(player, resolveStatic(car, contact));
        contacted = true;
      }
    }
    const pair = b && pairContact(field, a, b, sampleHeight);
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
    if (Math.abs(impact.spin) > EPSILON) {
      car.angularVelocity = Math.max(-MAX_IMPACT_SPIN, Math.min(MAX_IMPACT_SPIN, car.angularVelocity + impact.spin));
    }
    const limit = (rate: number) => Math.max(-18, Math.min(18, rate));
    if (impact.pitch) car.pitchRate = limit((car.pitchRate ?? 0) + impact.pitch);
    if (impact.roll) car.rollRate = limit((car.rollRate ?? 0) + impact.roll);
  }
  if (!contacted) return undefined;
  const blocked = [
    !staticContacts(field, a, previous[0], sampleHeight?.(0, a)).next().done,
    Boolean(b && !staticContacts(field, b, previous[1], sampleHeight?.(1, b)).next().done),
  ] as const;
  if (blocked.some(Boolean) || (b && pairContact(field, a, b, sampleHeight))) return { blocked, pairTouched };
  return undefined;
}

/** Certify separation for the whole accepted motion against a car that stays put. */
function clearsParkedCar(field: CollisionField, from: CarBody, to: CarBody, parked: CarBody): boolean {
  const start = carBox(from);
  const fixed = carBox(parked);
  if (from.pitch || from.roll || to.pitch || to.roll || parked.pitch || parked.roll) {
    const a = carVolume(from), b = carVolume(to), fixedBody = carVolume(parked);
    const turn = Math.abs(to.heading - from.heading) + Math.abs((to.pitch ?? 0) - (from.pitch ?? 0))
      + Math.abs((to.roll ?? 0) - (from.roll ?? 0));
    const padding = Math.hypot(a.half[0], a.half[1] * 2, a.half[2]) * turn;
    return [...a.axes, ...fixedBody.axes, WORLD_X, Y, WORLD_Z].some(axis => {
      if (Math.abs(axis.y) > EPSILON && field.collisionGround
        && (!keepsBodyHeight(field, from, to, start) || !keepsBodyHeight(field, parked, parked, fixed))) return false;
      const [aMin, aMax] = a.span(axis), [bMin, bMax] = b.span(axis), [fMin, fMax] = fixedBody.span(axis);
      return Math.min(aMin, bMin) - padding >= fMax - EPSILON || Math.max(aMax, bMax) + padding <= fMin + EPSILON;
    });
  }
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

/** Solve competing contacts. False means even at the restored poses the pair must keep its previous vertical state. */
export function resolveContacts(
  field: CollisionField, cars: Bodies, previous: Bodies, driveWithoutTurn: (player: 0 | 1) => CarBody,
  sampleHeight?: SampleBodyHeight<CarBody>,
): boolean {
  for (const player of BODY_INDICES) {
    const car = cars[player];
    const opponent = player === 0 ? 1 : 0;
    if (car) recoveryChecks.set(car, pose => {
      const other = cars[opponent];
      const recovered = other?.grounded && previous[opponent]?.tumbleSeconds !== undefined && other.tumbleSeconds === undefined;
      return isCarPoseClear(field, pose, other && sampledPose(other, recovered ? undefined : sampleHeight?.(opponent, other)));
    });
  }
  const proposed = cars.map((car) => car && { ...car });
  const initialFailure = solve(field, cars, previous, sampleHeight);
  if (!initialFailure) return true;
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
      if (car) {
        delete car.verticalContact;
        delete car.rollRate;
        delete car.pitchRate;
        delete car.y;
        delete car.vy;
        Object.assign(car, retry[player] ? driveWithoutTurn(player) : proposed[player]);
      }
    }
    const retryFailure = solve(field, cars, previous, sampleHeight);
    if (!retryFailure) return true;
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
  function restorePose(player: 0 | 1) {
    const car = cars[player];
    const old = previous[player];
    // Keep the constrained velocities and impact so the cars can slide or steer out next tick.
    if (car && old) {
      delete car.verticalContact;
      Object.assign(car, { x: old.x, z: old.z, heading: old.heading, y: old.y, vy: old.vy,
        pitch: old.pitch, roll: old.roll });
      if (old.tumbleSeconds !== undefined) car.verticalContact = {
        y: old.y ?? 0, vy: car.vy ?? 0, pitch: old.pitch ?? 0, roll: old.roll ?? 0,
      };
    }
  }
  for (const player of BODY_INDICES) {
    if (player !== keep) restorePose(player);
  }
  const [a, b] = cars;
  if (!sampleHeight) return true;
  const stillBlocked = () => BODY_INDICES.some(player => {
    const car = cars[player];
    return car && !staticContacts(field, car, previous[player], sampleHeight(player, car)).next().done;
  }) || (b && pairContact(field, a, b, sampleHeight));
  if (!stillBlocked()) return true;
  if (keep === undefined) return false;
  restorePose(keep);
  return !stillBlocked();
}
