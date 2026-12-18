---
name: physics-tuning
description: >
  Tunes Paper Cars 4's headless fixed-timestep car simulation and collision handling: fixed
  substeps, render interpolation, anti-tunnelling bounds, exponential damping, and collision
  filtering. Use when cars jitter, tunnel through city blocks or road edges, or behave
  differently across frame rates. Not for Three.js rendering (`threejs-materials-lighting`),
  camera smoothing (`camera-systems`), or visual juice (`game-feel`).
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T11:47:10Z"
verified: []
---

<!-- Adapted for Paper Cars 4 from gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0, commit b673603e9cbb12c02bf8efe8f21881bbfeeae2e5). -->

# Physics tuning

Most "bad arcade physics" comes from coupling simulation to variable render `dt`, letting
fast cars tunnel past thin obstacles, or mixing non-exponential per-frame damping with
fixed substeps. In Paper Cars 4, all race simulation lives in headless pure TypeScript
(`src/mode2/race.ts`) and is verified with deterministic Vitest unit tests
(`src/mode2/race.test.ts`), cleanly separated from Three.js rendering
(`src/mode2/scene.ts`, `src/mode2/mountMode2.ts`).

## When to use

- Car acceleration, braking, handbrake drift, damaged/wobbly steering, or wall impacts feel
  inconsistent across 30/60/120/144 Hz displays.
- Fast cars clip through raised city obstacles, curbs, or each other, or fail to register a
  checkpoint/repair slot cleanly.
- Deciding what belongs in fixed-step simulation (`src/mode2/race.ts`) vs render-frame
  interpolation (`src/mode2/mountMode2.ts`).

**Not this skill:** follow-camera smoothing (`camera-systems`), camera shake/hit-stop
(`game-feel`), Three.js scene/material setup (`threejs-materials-lighting`), or altering
spec-defined gameplay rules (`write-spec`).

## Core workflow

1. **Inspect current constants first.** Check `MAX_FRAME_SECONDS` (`0.1`),
   `MAX_STEP_SECONDS` (`1 / 120`), speed caps, road-edge margins, and obstacle footprint in
   `src/mode2/race.ts`. Change one knob at a time.
2. **Simulate strictly in fixed substeps.** Clamp incoming frame `dt` to `MAX_FRAME_SECONDS`
   (preventing spiral-of-death on tab switches), then step using a fixed timestep (`<= 1/120`
   or an accumulator with constant `FIXED_DT`). Never integrate velocity, steering, drift,
   damage, or repair timers directly with raw variable `requestAnimationFrame` `dt`.
3. **Interpolate visuals between fixed ticks** when using a fixed-dt accumulator: keep
   `previousState` and `currentState`, and lerp visual car position/angle by
   `alpha = accumulator / FIXED_DT` in `mountMode2.ts` so 60/120/144 Hz displays stay silky
   without altering simulation results.
4. **Prevent tunnelling by construction.** Enforce the invariant:
   `maxSpeed * FIXED_DT < minObstacleThickness * 0.5` (and `< carRadius`). If a car can
   ever exceed that, either lower `FIXED_DT`, cap speed, or perform swept segment/circle
   collision against obstacle AABBs and the other car.
5. **Use frame-rate-independent damping.** Prefer exponential decay
   `v *= Math.exp(-drag * dt)` (already used in `src/mode2/race.ts`) rather than
   `v *= 0.95` per tick, so changing substep rate never silently changes grip or drift feel.
6. **Keep collision categories explicit.** Separate drivable road tiles, raised blocking
   obstacles (`!piece.drivable && piece.bounds.max[1] > 0.3`), city bounds, car-to-car
   bodies, and non-blocking triggers (checkpoints, Start/Finish, Repair Slots) so triggers
   never block motion and raised blocks never swallow checkpoints.
7. **Prove invariants with headless Vitest checks.**

## Patterns (Paper Cars 4 headless TypeScript)

### 1. Fixed-step accumulator with clamped frame delta

```ts
export const FIXED_DT = 1 / 120;
export const MAX_FRAME_DT = 0.1;

export interface SimClock {
  accumulator: number;
  previous: RaceState;
  current: RaceState;
}

export function advanceRaceClock(
  clock: SimClock,
  course: RaceCourse,
  inputs: readonly [DriveInput, DriveInput],
  rawFrameSeconds: number,
): { alpha: number } {
  const clamped = Math.max(0, Math.min(MAX_FRAME_DT, rawFrameSeconds));
  clock.accumulator += clamped;
  while (clock.accumulator >= FIXED_DT) {
    clock.previous = clock.current;
    clock.current = stepRaceState(course, clock.current, inputs, FIXED_DT);
    clock.accumulator -= FIXED_DT;
  }
  return { alpha: clock.accumulator / FIXED_DT };
}
```

### 2. Headless frame-rate independence test (`src/mode2/race.test.ts`)

Prove that simulating the same 2 seconds of held throttle/steering at `30 FPS` (`dt = 1/30`)
and `144 FPS` (`dt = 1/144`) produces matching car positions, headings, and checkpoint states:

```ts
// Step identical inputs for 2.0 s at 30 Hz frames vs 144 Hz frames.
// Positions and headings must match within tight tolerance (exact with fixed accumulator).
```

### 3. Headless anti-tunnelling test (`src/mode2/race.test.ts`)

Spawn a car at `maxSpeed` aimed directly at a raised obstacle cell or outer city boundary
from a non-grid-aligned offset, step for 1 second, and assert the car never crosses into or
past the obstacle cell and records a valid impact event.

## Check it

1. Run `npm run test:headless` — verify fixed-step determinism, 30 Hz vs 144 Hz equivalence,
   and anti-tunnelling tests pass.
2. Verify no physics/velocity/collision mutation occurs inside Three.js render helpers
   (`src/mode2/scene.ts`).
3. Playtest in browser (`web-game-playtest`) at high speed into corners and raised city
   blocks; record any snagging, bounce jitter, or missed checkpoint triggers separately from
   subjective handling feel.

## Gotchas

- **Jitter even with fixed substeps** → rendering `current` directly without interpolating
  between `previous` and `current` causes beat-frequency stutter when display refresh rate is
  not a multiple of `1 / FIXED_DT`.
- **Discrete push-out pushes a car to the far side of an obstacle** once its centre crosses
  the obstacle midpoint in one step. Enforce `maxSpeed * FIXED_DT < halfThickness` or sweep.
- **Zero-dt or tab-switch spikes** (`rawFrameSeconds = 0`, `NaN`, or `12.0` after background
  tab) → always guard `!Number.isFinite(dt) || dt <= 0` and clamp to `MAX_FRAME_SECONDS`.
- **Car-to-car penetration loops** → resolve overlap symmetrically along the separation
  normal and clamp post-collision impulse so two cars pinned against a wall cannot launch at
  infinite velocity.
- **Drift/damage modifiers breaking stability** → clamp degraded steering wobble and grip
  multipliers to safe finite bounds so damaged cars feel scrappy without inverting controls
  or producing `NaN`.

## References

- [`references/timestep-and-ccd.md`](references/timestep-and-ccd.md): fixed-timestep
  derivation, interpolation math, and CCD trade-offs (engine-neutral theory; ignore
  Godot/Unity engine settings).

## Related skills

- `camera-systems`: follow the interpolated car pose, never raw uninterpolated ticks.
- `game-feel`: consume impact/drift/repair events for visual juice without mutating physics.
- `web-game-playtest`: verify real driving, collisions, and checkpoints in Playwright.
