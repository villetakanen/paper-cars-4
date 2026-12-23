import * as THREE from 'three';
import type { GridBounds, WorldPoint3D } from '../city/index.js';
import { applyTabletopCameraFrame, type StageProjectionContext, type TabletopCameraFrame } from './assets.js';

interface ViewportPoint {
  readonly x: number;
  readonly y: number;
}

export function distanceToFrameTarget({ position, target }: TabletopCameraFrame): number {
  return Math.hypot(position.x - target.x, position.y - target.y, position.z - target.z);
}

/** Rotate and dolly at the tabletop tilt, then translate the rig so the world anchor follows the gesture. */
export function navigateTabletopCamera(
  frame: TabletopCameraFrame,
  viewport: StageProjectionContext['viewport'],
  anchor: WorldPoint3D,
  motion: { from: ViewportPoint; to: ViewportPoint; zoom: number; rotation: number },
  limits: { bounds: GridBounds; cellSize: number; maxDistance: number },
): TabletopCameraFrame {
  const { position, target } = frame;
  const { from, to, zoom, rotation } = motion;
  const { bounds, cellSize, maxDistance } = limits;
  const distance = distanceToFrameTarget(frame);
  const risePerUnit = (position.y - target.y) / distance;
  const minimum = Math.max(2.5 * cellSize, (anchor.y - target.y + 2 * frame.near) / risePerUnit);
  const nextDistance = THREE.MathUtils.clamp(distance / zoom, Math.min(minimum, distance), Math.max(maxDistance, distance));
  if (nextDistance === distance && rotation === 0 && from.x === to.x && from.y === to.y) return frame;

  const ratio = nextDistance / distance;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const offsetX = position.x - target.x;
  const offsetZ = position.z - target.z;
  const nextPosition = {
    x: target.x + ratio * (offsetX * cos + offsetZ * sin),
    y: target.y + nextDistance * risePerUnit,
    z: target.z + ratio * (offsetZ * cos - offsetX * sin),
  };
  const nextFrame = {
    ...frame,
    position: nextPosition,
    far: Math.max(frame.far, nextDistance * 4),
  };
  const camera = new THREE.PerspectiveCamera();
  applyTabletopCameraFrame(camera, nextFrame, viewport);
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2((2 * to.x / viewport.width) - 1, 1 - (2 * to.y / viewport.height));
  ray.setFromCamera(ndc, camera);
  const heightPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -anchor.y);
  const hit = ray.ray.intersectPlane(heightPlane, new THREE.Vector3());
  if (!hit) return frame;

  // Keep the focus over the working board so it is reachable even at close zoom.
  const x = THREE.MathUtils.clamp(target.x + anchor.x - hit.x, (bounds.minX - 0.5) * cellSize, (bounds.maxX + 0.5) * cellSize);
  const z = THREE.MathUtils.clamp(target.z + anchor.z - hit.z, (bounds.minZ - 0.5) * cellSize, (bounds.maxZ + 0.5) * cellSize);
  return {
    ...nextFrame,
    target: { x, y: target.y, z },
    position: { x: nextPosition.x + x - target.x, y: nextPosition.y, z: nextPosition.z + z - target.z },
  };
}
