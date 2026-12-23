import { describe, expect, it } from 'vitest';
import { computeTabletopCameraFrame, computeWorkingGridBounds, projectWorldPointToViewport } from './assets.js';
import { distanceToFrameTarget, navigateTabletopCamera } from './tabletopNavigation.js';

const viewport = { width: 900, height: 620 };
const bounds = computeWorkingGridBounds([]);
const frame = computeTabletopCameraFrame(bounds, 1, viewport.width, viewport.height, { top: 48, bottom: 116 });
const limits = { bounds, cellSize: 1, maxDistance: 2.5 * distanceToFrameTarget(frame) };

function project(camera: typeof frame, point: { x: number; y: number; z: number }) {
  return projectWorldPointToViewport({
    viewport,
    cameraPosition: camera.position,
    cameraTarget: camera.target,
    viewOffsetY: camera.viewOffsetY,
  }, point);
}

describe('tabletop navigation', () => {
  it('preserves the tilt and pins an elevated world point through combined navigation', () => {
    const anchor = { x: 1, y: 1.125, z: -0.5 };
    const from = project(frame, anchor);
    const to = { x: from.x + 82, y: from.y - 39 };
    const next = navigateTabletopCamera(frame, viewport, anchor, { from, to, zoom: 1.4, rotation: Math.PI / 3 }, limits);
    const projected = project(next, anchor);
    expect(projected.x).toBeCloseTo(to.x, 1);
    expect(projected.y).toBeCloseTo(to.y, 1);
    expect(distanceToFrameTarget(next)).toBeCloseTo(distanceToFrameTarget(frame) / 1.4);
    expect((next.position.y - next.target.y) / distanceToFrameTarget(next)).toBeCloseTo(
      (frame.position.y - frame.target.y) / distanceToFrameTarget(frame),
    );

    const panned = navigateTabletopCamera(next, viewport, anchor, {
      from: to, to: { x: to.x - 56, y: to.y + 22 }, zoom: 1, rotation: 0,
    }, limits);
    const pannedPoint = project(panned, anchor);
    expect(pannedPoint.x).toBeCloseTo(to.x - 56, 1);
    expect(pannedPoint.y).toBeCloseTo(to.y + 22, 1);
    expect(panned.position.x - panned.target.x).toBeCloseTo(next.position.x - next.target.x);
    expect(panned.position.z - panned.target.z).toBeCloseTo(next.position.z - next.target.z);
  });

  it('orbits clockwise around the usable viewport centre at the current distance', () => {
    const pivot = frame.target;
    const centre = { x: viewport.width / 2, y: viewport.height / 2 - frame.viewOffsetY };
    expect(project(frame, pivot)).toEqual(centre);
    const beyond = { ...pivot, z: pivot.z - 1 };
    const next = navigateTabletopCamera(frame, viewport, pivot, {
      from: centre, to: centre, zoom: 1, rotation: Math.PI / 2,
    }, limits);
    expect(project(next, pivot)).toEqual(centre);
    expect(project(next, beyond).x).toBeGreaterThan(centre.x);
    expect(distanceToFrameTarget(next)).toBeCloseTo(distanceToFrameTarget(frame));
  });

  it('limits zoom and keeps the focused area within reach of the working grid', () => {
    const anchor = frame.target;
    const from = project(frame, anchor);
    const near = navigateTabletopCamera(frame, viewport, anchor, { from, to: from, zoom: 1e4, rotation: 0 }, limits);
    expect(distanceToFrameTarget(near)).toBeCloseTo(2.5);
    const far = navigateTabletopCamera(frame, viewport, anchor, { from, to: from, zoom: 1e-4, rotation: 0 }, limits);
    expect(distanceToFrameTarget(far)).toBeCloseTo(limits.maxDistance);
    const panned = navigateTabletopCamera(near, viewport, anchor, {
      from, to: { x: 12000, y: from.y }, zoom: 1, rotation: 0,
    }, limits);
    expect(panned.target.x).toBe(bounds.minX - 0.5);
  });
});
