import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { type CityDefinition } from '../city/index.js';
import {
  CAMERA_BACK_DISTANCE,
  CAMERA_HEIGHT_ABOVE_ROAD,
  shortestAngleDelta,
} from './camera.js';
import { mountMode2, type Mode2Handle } from './mountMode2.js';
import { formatRaceTime } from './timeTrial.js';

const city: CityDefinition = {
  id: 'saved-race',
  name: 'Saved Race',
  cellSize: 1,
  blocks: [-2, -1, 0, 1].map((z) => ({ x: 8, z, pieceId: 'pavement-road', rotation: 0 })),
  markers: {
    startFinish: { x: 8, z: 0 },
    routeCheckpoints: [{ x: 8, z: -1 }, { x: 8, z: -2 }],
    repairSlots: [{ x: 8, z: 1 }],
  },
};

function keyboard(type: 'keydown' | 'keyup', ...codes: string[]): Promise<void> {
  return userEvent.keyboard(codes.map((code) => type === 'keydown' ? `[${code}>]` : `[/${code}]`).join(''));
}

async function startRace(mode: Mode2Handle): Promise<void> {
  await page.getByRole('button', { name: 'Start race' }).click();
  expect(await mode.ready).toBe(true);
}

test('drives both split-screen cars on the supplied city, finishes, and leaves', { timeout: 15_000 }, async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let left = false;
  const mode = mountMode2(root, city, { onLeave: () => { left = true; } });
  try {
    await expect.element(page.getByRole('heading', { name: city.name })).toBeVisible();
    const p1 = page.getByRole('group', { name: 'Player 1', exact: true });
    const p2 = page.getByRole('group', { name: 'Player 2', exact: true });
    await expect.element(p1.getByRole('radio')).toHaveLength(3);
    await expect.element(p2.getByRole('radio')).toHaveLength(3);
    await p1.getByRole('radio', { name: 'Jeep' }).click();
    await p2.getByRole('radio', { name: 'Jeep' }).click();
    await expect.element(p1.getByRole('radio', { name: 'Jeep' })).toBeChecked();
    await expect.element(p2.getByRole('radio', { name: 'Jeep' })).toBeChecked();
    expect(root.querySelector('canvas')).toBeNull();
    await startRace(mode);
    await expect.element(page.getByRole('region', { name: 'Player 1 view' })).toBeVisible();
    await expect.element(page.getByRole('region', { name: 'Player 2 view' })).toBeVisible();
    expect(mode.getRaceState().cars.map((car) => [car?.archetype, Math.round(car?.x ?? 0), car?.z]))
      .toEqual([['jeep', 8, 0], ['jeep', 8, 0]]);

    await keyboard('keydown', 'KeyW', 'ArrowUp');
    await expect.poll(() => mode.getRaceState().cars.map((car) => car?.checkpointsCleared), { timeout: 5000 })
      .toEqual([2, 2]);
    await keyboard('keyup', 'KeyW', 'ArrowUp');
    await keyboard('keydown', 'KeyS');
    await expect.element(page.getByRole('status'), { timeout: 5000 }).toHaveTextContent('Player 1 wins');
    expect(mode.getRaceState().winner).toBe(0);

    await page.getByRole('button', { name: 'Leave race' }).click();
    expect(left).toBe(true);
    expect(root.children).toHaveLength(0);
  } finally {
    await keyboard('keyup', 'KeyW', 'ArrowUp', 'KeyS');
    mode.dispose();
    root.remove();
  }
});

test('finishes a Time Trial with the keyboard and restores the city best on remount', { timeout: 15_000 }, async () => {
  const soloCity = { ...city, id: 'receiver-solo-browser-fixture' };
  const bestKey = `paper-cars-4.time-trial-best:${soloCity.id}`;
  const libraryBefore = localStorage.getItem('paper-cars-4.saved-cities');
  localStorage.removeItem(bestKey);
  const root = document.createElement('div');
  document.body.append(root);
  const options = { mode: 'time-trial' as const, onLeave: () => {} };
  let mode = mountMode2(root, soloCity, options);
  try {
    await expect.element(page.getByText('Local best: —')).toBeVisible();
    await expect.element(page.getByRole('group', { name: 'Player 2', exact: true })).not.toBeInTheDocument();
    // Native radio keyboard navigation must not accidentally start the race.
    await userEvent.keyboard('{Tab}{ArrowRight}');
    await expect.element(page.getByRole('radio', { name: 'Jeep' })).toBeChecked();
    expect(root.querySelector('canvas')).toBeNull();
    await userEvent.keyboard('{Tab}{Enter}');
    expect(await mode.ready).toBe(true);
    expect(root.querySelector('.mode2__field--solo')).not.toBeNull();
    expect(mode.getRaceState().cars.map((car) => car?.archetype)).toEqual(['jeep']);
    expect(mode.getCameraStates()).toHaveLength(1);
    expect(mode.getCameraPoses()).toHaveLength(1);
    expect(mode.getRaceState().cars[0]).toMatchObject({ x: 8, z: 0 });

    await keyboard('keydown', 'ArrowUp');
    await expect.poll(() => mode.getRaceState().elapsedSeconds).toBeGreaterThan(0.25);
    await keyboard('keyup', 'ArrowUp');
    expect(mode.getRaceState().cars[0].z).toBe(0);
    expect(localStorage.getItem(bestKey)).toBeNull();

    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getRaceState().cars[0].checkpointsCleared, { timeout: 5000 }).toBe(2);
    await keyboard('keyup', 'KeyW');
    await expect.element(page.getByText('Next: Start / Finish')).toBeVisible();
    await keyboard('keydown', 'KeyS');
    await expect.poll(() => mode.getRaceState().finishSeconds, { timeout: 5000 }).not.toBeNull();
    await keyboard('keyup', 'KeyS');
    const final = mode.getRaceState().finishSeconds!;
    await expect.element(page.getByRole('status')).toHaveTextContent(`Time Trial complete · ${formatRaceTime(final)} · New local best`);
    await expect.element(page.getByText(`Final time: ${formatRaceTime(final)}`)).toBeVisible();
    expect(JSON.parse(localStorage.getItem(bestKey)!)).toBe(final);
    mode.dispose();

    mode = mountMode2(root, { ...soloCity, name: 'Same saved city, edited' }, options);
    await expect.element(page.getByText(`Local best: ${formatRaceTime(final)}`)).toBeVisible();
    await startRace(mode);
    await expect.element(page.getByText(`Local best: ${formatRaceTime(final)}`)).toBeVisible();
    await page.getByRole('button', { name: 'Leave race' }).click();
    expect(JSON.parse(localStorage.getItem(bestKey)!)).toBe(final);
    expect(localStorage.getItem('paper-cars-4.saved-cities')).toBe(libraryBefore);
  } finally {
    await keyboard('keyup', 'ArrowUp', 'KeyW', 'KeyS');
    mode.dispose();
    root.remove();
    localStorage.removeItem(bestKey);
  }
});

test('leaving or disposing the garage settles readiness without loading a race', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let leaves = 0;
  const options = { onLeave: () => { leaves += 1; } };
  const mode = mountMode2(root, city, options);
  let remount: Mode2Handle | undefined;
  try {
    await page.getByRole('button', { name: 'Leave race' }).click();
    expect(await mode.ready).toBe(false);
    expect(leaves).toBe(1);
    expect(root.children).toHaveLength(0);
    remount = mountMode2(root, city, options);
    remount.dispose();
    expect(await remount.ready).toBe(false);
    expect(leaves).toBe(1);
    expect(root.children).toHaveLength(0);
  } finally {
    mode.dispose();
    remount?.dispose();
    root.remove();
  }
});

test('disposal during asset loading cancels readiness and an asset error remains leaveable', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let leaves = 0;
  // Supply an invalid model body without introducing a failed HTTP request in the suite.
  const options = { onLeave: () => { leaves += 1; }, assetBaseUrl: 'data:text/plain,not-a-glb#' };
  let mode = mountMode2(root, city, options);
  try {
    root.querySelector<HTMLButtonElement>('.mode2__start')!.click();
    expect(root.querySelector('[data-mode2-state="loading"]')).not.toBeNull();
    mode.dispose();
    expect(await mode.ready).toBe(false);
    expect(root.children).toHaveLength(0);

    mode = mountMode2(root, city, options);
    await page.getByRole('button', { name: 'Start race' }).click();
    expect(await mode.ready).toBe(false);
    await expect.element(page.getByText(/^Could not load road piece/)).toBeVisible();
    await page.getByRole('button', { name: 'Leave race' }).click();
    expect(leaves).toBe(1);
    expect(root.children).toHaveLength(0);
  } finally {
    mode.dispose();
    root.remove();
  }
});

test('an unready course leaves the caller in place', () => {
  const root = document.createElement('div');
  root.textContent = 'Previous view';
  const incomplete = { ...city, markers: { ...city.markers, routeCheckpoints: [] } };
  expect(() => mountMode2(root, incomplete, { onLeave: () => {} })).toThrow(/route checkpoint/);
  expect(root.textContent).toBe('Previous view');
});

function readArrowRadians(root: HTMLElement, player: 1 | 2): number {
  const transform = root.querySelector<HTMLElement>(`.mode2__panel[data-player="${player}"] .mode2__direction`)?.style.transform ?? '';
  const match = /rotate\(([-\d.eE]+)rad\)/.exec(transform);
  return match ? Number(match[1]) : Number.NaN;
}

function expectedArrowRadians(
  car: { readonly x: number; readonly z: number },
  target: { readonly x: number; readonly z: number },
  cameraYaw: number,
): number {
  const worldBearing = Math.atan2(target.x - car.x, -(target.z - car.z));
  const relativeBearing = shortestAngleDelta(cameraYaw, worldBearing);
  const cosPitch = CAMERA_HEIGHT_ABOVE_ROAD / Math.hypot(CAMERA_BACK_DISTANCE, CAMERA_HEIGHT_ABOVE_ROAD);
  return Math.atan2(Math.sin(relativeBearing), cosPitch * Math.cos(relativeBearing));
}

test('follows Player 1 across heading wraparound independently of Player 2 and updates HUD arrows', { timeout: 15_000 }, async () => {
  const checkpoint = { x: 0, z: 20 };
  const southRoad = Array.from({ length: checkpoint.z }, (_, index) => {
    const z = index + 1;
    return {
      x: 0,
      z,
      pieceId: z === 2 ? 'pavement-road-crossing' as const : 'pavement-road' as const,
      rotation: 0 as const,
    };
  });
  const southCourse: CityDefinition = {
    id: 'south-wrap-course',
    name: 'South Wrap Course',
    cellSize: 1,
    blocks: [
      { x: 0, z: 0, pieceId: 'pavement-road-corner', rotation: 90 },
      { x: -1, z: 0, pieceId: 'pavement-road', rotation: 90 },
      { x: -1, z: 2, pieceId: 'pavement-road', rotation: 90 },
      { x: 1, z: 2, pieceId: 'pavement-road', rotation: 90 },
      ...southRoad,
    ],
    markers: {
      startFinish: { x: 0, z: 0 },
      routeCheckpoints: [checkpoint],
      repairSlots: [{ x: -1, z: 0 }],
    },
  };

  const root = document.createElement('div');
  root.style.width = '960px';
  root.style.height = '600px';
  document.body.append(root);
  const mode = mountMode2(root, southCourse, { onLeave: () => {} });
  try {
    await startRace(mode);
    const [initialCar1, initialCar2] = mode.getRaceState().cars;
    const [initialCam1, initialCam2] = mode.getCameraStates();
    const [initialPose1, initialPose2] = mode.getCameraPoses();
    if (!initialCar2 || !initialCam2 || !initialPose2) throw new Error('Expected two active players');
    // Both cars spawn facing South (heading = pi), so cameras initialize North (-Z) behind them.
    expect(initialPose1.position.z).toBeLessThan(initialPose1.target.z);
    expect(initialPose2.position.z).toBeLessThan(initialPose2.target.z);
    expect(readArrowRadians(root, 1)).toBeCloseTo(
      expectedArrowRadians(initialCar1, checkpoint, initialCam1.yaw),
      4,
    );
    expect(readArrowRadians(root, 2)).toBeCloseTo(
      expectedArrowRadians(initialCar2, checkpoint, initialCam2.yaw),
      4,
    );
    expect(Math.abs(readArrowRadians(root, 1))).toBeLessThan(0.05);
    expect(Math.abs(readArrowRadians(root, 2))).toBeLessThan(0.05);

    // Steer Player 1 clearly East of South (positive yaw well below +pi) while Player 2 drives straight South.
    await keyboard('keydown', 'KeyW', 'KeyA', 'ArrowUp');
    await expect.poll(() => {
      const [cam0] = mode.getCameraStates();
      return cam0.yaw > 1.75 && cam0.yaw < 2.75;
    }, { interval: 16, timeout: 4000 }).toBe(true);
    await keyboard('keyup', 'KeyA');

    // Now steer Player 1 Westward across the +/-pi wraparound seam while sampling every frame.
    const sampledYaws: number[] = [mode.getCameraStates()[0].yaw];
    let sampling = true;
    const sampleFrame = () => {
      if (!sampling) return;
      sampledYaws.push(mode.getCameraStates()[0].yaw);
      requestAnimationFrame(sampleFrame);
    };
    requestAnimationFrame(sampleFrame);

    await keyboard('keydown', 'KeyD');
    await expect.poll(() => {
      const [cam0] = mode.getCameraStates();
      return cam0.yaw > -2.55 && cam0.yaw < -1.6;
    }, { interval: 16, timeout: 4000 }).toBe(true);
    sampling = false;
    const finalObservedYaw = mode.getCameraStates()[0].yaw;
    if (sampledYaws.at(-1) !== finalObservedYaw) {
      sampledYaws.push(finalObservedYaw);
    }
    await keyboard('keyup', 'KeyW', 'KeyD', 'ArrowUp');

    expect(sampledYaws.length).toBeGreaterThan(3);
    expect(sampledYaws[0]!).toBeGreaterThan(1.75);
    expect(sampledYaws.at(-1)!).toBeLessThan(-1.6);
    expect(sampledYaws.some((yaw, i) => i > 0 && sampledYaws[i - 1]! > 2.5 && yaw < -2.5)).toBe(true);
    for (let i = 1; i < sampledYaws.length; i += 1) {
      const delta = shortestAngleDelta(sampledYaws[i - 1]!, sampledYaws[i]!);
      expect(Math.abs(delta)).toBeLessThan(0.45);
      // Stays in the Southern/side sector and never swings around through North (0).
      expect(Math.abs(sampledYaws[i]!)).toBeGreaterThan(1.2);
    }

    const finalRace = mode.getRaceState();
    const finalCams = mode.getCameraStates();
    const car2 = finalRace.cars[1];
    const cam2 = finalCams[1];
    if (!car2 || !cam2) throw new Error('Expected two active players');
    const p1Arrow = readArrowRadians(root, 1);
    const p2Arrow = readArrowRadians(root, 2);

    // Player 2 drove straight South toward the distant checkpoint without clearing it; its camera yaw stayed South.
    expect(car2.z).toBeGreaterThan(1);
    expect(car2.checkpointsCleared).toBe(0);
    expect(cam2.lookAhead).toBeGreaterThan(0.2);
    expect(Math.abs(shortestAngleDelta(cam2.yaw, Math.PI))).toBeLessThan(1e-6);
    expect(p2Arrow).toBeCloseTo(expectedArrowRadians(car2, checkpoint, cam2.yaw), 4);
    expect(Math.abs(p2Arrow)).toBeLessThan(0.05);

    // Player 1 turned meaningfully West of South, so checkpoint (0, 20) lies counter-clockwise (South-East) of P1's view.
    expect(finalRace.cars[0].checkpointsCleared).toBe(0);
    const p1CheckpointBearing = Math.atan2(
      checkpoint.x - finalRace.cars[0].x,
      -(checkpoint.z - finalRace.cars[0].z),
    );
    const p1RelativeBearing = shortestAngleDelta(finalCams[0].yaw, p1CheckpointBearing);
    expect(p1RelativeBearing).toBeLessThan(-0.45);
    expect(p1Arrow).toBeCloseTo(expectedArrowRadians(finalRace.cars[0], checkpoint, finalCams[0].yaw), 4);
    expect(p1Arrow).toBeLessThan(-0.45);
    expect(Math.abs(p1Arrow - p2Arrow)).toBeGreaterThan(0.45);
  } finally {
    await keyboard('keyup', 'KeyW', 'KeyA', 'KeyD', 'ArrowUp');
    mode.dispose();
    root.remove();
  }
});

test('shifts camera aim ahead with forward speed, settles without flipping in reverse, and does not advance on resize', { timeout: 15_000 }, async () => {
  const longCourse: CityDefinition = {
    id: 'straight-camera-course',
    name: 'Straight Camera Course',
    cellSize: 1,
    blocks: [-4, -3, -2, -1, 0, 1, 2].map((z) => ({ x: 4, z, pieceId: 'pavement-road', rotation: 0 })),
    markers: {
      startFinish: { x: 4, z: 0 },
      routeCheckpoints: [{ x: 4, z: 1 }],
      repairSlots: [{ x: 4, z: 2 }],
    },
  };

  const root = document.createElement('div');
  root.style.width = '1000px';
  root.style.height = '600px';
  document.body.append(root);
  const mode = mountMode2(root, longCourse, { onLeave: () => {} });
  try {
    await startRace(mode);
    expect(mode.getCameraStates()[0].lookAhead).toBe(0);

    // Accelerate Player 1 forward (North = -Z).
    await keyboard('keydown', 'KeyW');
    await expect.poll(() => mode.getCameraStates()[0].lookAhead, { timeout: 4000 }).toBeGreaterThan(0.3);
    const forwardPose = mode.getCameraPoses()[0];
    const forwardCar = mode.getRaceState().cars[0];
    expect(forwardPose.target.z).toBeLessThan(forwardCar.z - 0.25);
    expect(forwardPose.position.z).toBeGreaterThan(forwardCar.z);
    expect(mode.getCameraStates()[1]?.lookAhead).toBe(0);

    // Slow to a stop and reverse South (+Z) through checkpoint 1 at z = 1:
    // look-ahead settles back toward the car and view does not flip around.
    await keyboard('keyup', 'KeyW');
    await keyboard('keydown', 'KeyS');
    await expect.poll(() => {
      const car0 = mode.getRaceState().cars[0];
      const cam0 = mode.getCameraStates()[0];
      return car0.speed < -0.9 && cam0.lookAhead < 0.04 && car0.checkpointsCleared === 1;
    }, { timeout: 6000 }).toBe(true);
    await keyboard('keyup', 'KeyS');

    const reverseCam = mode.getCameraStates()[0];
    const reversePose = mode.getCameraPoses()[0];
    expect(reverseCam.lookAhead).toBeGreaterThanOrEqual(0);
    expect(reverseCam.lookAhead).toBeLessThan(0.04);
    expect(Math.abs(shortestAngleDelta(reverseCam.yaw, 0))).toBeLessThan(1e-6);
    expect(reversePose.position.z).toBeGreaterThan(reversePose.target.z);

    // Accelerate forward while steering right into Start / Finish so the race finishes mid-turn
    // with unsettled yaw/look-ahead, then verify ResizeObserver re-render does not advance camera state.
    await keyboard('keydown', 'KeyW', 'KeyD');
    await expect.poll(() => mode.getRaceState().winner, { timeout: 5000 }).toBe(0);
    await keyboard('keyup', 'KeyW', 'KeyD');

    const camsBeforeResize = mode.getCameraStates();
    const raceBeforeResize = mode.getRaceState();
    expect(camsBeforeResize[0].lookAhead).toBeGreaterThan(0.05);
    expect(Math.abs(shortestAngleDelta(camsBeforeResize[0].yaw, raceBeforeResize.cars[0].heading))).toBeGreaterThan(0.01);

    root.style.width = '560px';
    await expect.poll(() => root.querySelector('.mode2__field')?.classList.contains('mode2__field--stacked'), { timeout: 3000 })
      .toBe(true);
    expect(mode.getCameraStates()).toEqual(camsBeforeResize);
    expect(mode.getRaceState()).toEqual(raceBeforeResize);
  } finally {
    await keyboard('keyup', 'KeyW', 'KeyS', 'KeyD');
    mode.dispose();
    root.remove();
  }
});
