---
name: camera-systems
description: >
  Builds and tunes Paper Cars 4's camera rigs in pure TypeScript + Three.js: angled top-down
  follow cameras, frame-rate-independent exponential smoothing, speed-scaled look-ahead,
  split-screen viewports, and additive shake hooks. Use when tuning Mode 2 follow cameras or
  City Builder tabletop framing, or fixing camera jitter, whip, or clipping. Not for shake
  triggers/trauma (`game-feel`) or physics timestep jitter (`physics-tuning`).
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T11:47:10Z"
verified: []
---

<!-- Adapted for Paper Cars 4 from gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0, commit b673603e9cbb12c02bf8efe8f21881bbfeeae2e5). -->

# Camera systems

A good Paper Cars 4 camera keeps upcoming intersections and checkpoints readable at arcade
speed, turns smoothly at any refresh rate, never whips on sharp drifts or respawns, and
frames both players cleanly in 2-player split-screen.

In Paper Cars 4's factored architecture, Mode 2 camera math lives in pure headless
TypeScript (`src/mode2/camera.ts`, tested in `src/mode2/camera.test.ts`), while Three.js
viewport/scissor and `PerspectiveCamera` application live in `src/mode2/mountMode2.ts`.
City Builder tabletop framing lives in `computeTabletopCameraFrame` (`src/stage/assets.ts`).

## When to use

- Tuning Mode 2's angled top-down follow camera (`CAMERA_HEIGHT_ABOVE_ROAD`,
  `CAMERA_BACK_DISTANCE`, `CAMERA_YAW_DAMPING`, `CAMERA_LOOK_AHEAD_*` in
  `src/mode2/camera.ts`).
- Adjusting split-screen viewport layout, aspect ratios, or FOV on resize.
- Adding an additive shake-offset hook for `game-feel` without polluting smooth follow state.
- Fixing camera jitter, heading wrap-around snaps (`±π`), or sudden whips after a crash or
  race reset.

**Not this skill:** trauma/shake magnitude and triggers (`game-feel`), physics timestep and
body interpolation (`physics-tuning`), Three.js lighting/materials
(`threejs-materials-lighting`), or Playwright visual playtesting (`web-game-playtest`).

## Core workflow

1. **Keep camera state pure and headless-testable.** Store smoothed yaw, look-ahead, and
   framing state in plain immutable structs (`FollowCameraState` in `src/mode2/camera.ts`),
   never inside Three.js `Object3D` transforms.
2. **Smooth with `1 - Math.exp(-rate * dt)`** (or a critically damped spring), never a
   fixed `lerp(a, b, 0.1)` per frame. Wrap heading deltas with `shortestAngleDelta` so
   crossing `±π` never spins the camera 360°.
3. **Lead with speed-scaled look-ahead.** Ease look-ahead smoothly toward
   `min(maxLookAhead, speed * lookAheadPerSpeed)` so sudden braking, reversing, or wall
   impacts don't whip the viewport.
4. **Update after simulation and follow the interpolated car pose.** Step the camera after
   `stepRaceState` (using the car's interpolated render pose when fixed-step interpolation
   is active) to avoid one-frame lag and physics/display beat jitter.
5. **Compose shake last.** Smooth follow computes the base `FollowCameraPose` (`position` +
   `target`); apply `game-feel`'s additive shake offset on top when writing to the Three.js
   `PerspectiveCamera` so follow never fights shake.
6. **Reset cleanly on race start/restart.** Re-initialize via `createFollowCameraState(car)`
   so the camera never slingshots from a previous race or spawn position.
7. **Verify headless first, then visually.** Run `npm run test:headless` (`camera.test.ts`)
   including a 30 Hz vs 144 Hz convergence comparison, then verify split-screen readability
   in browser (`web-game-playtest`).

## Patterns (Paper Cars 4 pure TS + Three.js)

### 1. Frame-rate-independent exponential smoothing (`src/mode2/camera.ts`)

```ts
const alpha = 1 - Math.exp(-rate * dtSeconds);
const yaw = normalizeAngle(state.yaw + shortestAngleDelta(state.yaw, car.heading) * alpha);
```

### 2. Additive shake hook (clean boundary with `game-feel`)

```ts
// Base pose comes from getFollowCameraPose(camState, interpolatedCar);
// Shake offset comes from sampleCameraShake(shakeState).
camera.position.set(
  pose.position.x + shake.x,
  pose.position.y + shake.y,
  pose.position.z + shake.z,
);
camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
camera.rotateZ(shake.roll);
```

### 3. Split-screen viewport & aspect discipline (`src/mode2/mountMode2.ts`)

- Compute each half-viewport's exact pixel rectangle from renderer size, set both
  `renderer.setViewport(...)` and `renderer.setScissor(...)` with `setScissorTest(true)`,
  and update each player's `camera.aspect = halfWidth / height` + `updateProjectionMatrix()`
  on every resize.
- Check aspect scaling on both `1280 × 800` and narrower/shorter viewports (`1024 × 600`)
  so neither car or upcoming turn clips off-screen.

## Gotchas

- **Fixed per-frame `lerp(a, b, 0.1)`** behaves differently at 30 Hz vs 144 Hz. Always use
  `1 - Math.exp(-rate * dt)`.
- **Angle wrap-around snap** at `±π` → always interpolate via `shortestAngleDelta`.
- **Jitter while following a fixed-step car** → follow the car's render-interpolated pose
  (from `physics-tuning`), not raw uninterpolated ticks.
- **Parenting the camera to the car mesh** inherits every impact recoil and crumple wobble.
  Keep each player's `PerspectiveCamera` independent and driven by `FollowCameraPose`.
- **Writing shake into `FollowCameraState`** makes smoothing fight the shake. Always add
  shake after `getFollowCameraPose`.
- **Slingshot on restart / respawn** → reset `FollowCameraState` directly to the spawn
  heading with `lookAhead: 0`.
- **Forgetting `updateProjectionMatrix()` on resize** stretches the split-screen viewports.

## References

- [`references/follow-and-framing.md`](references/follow-and-framing.md): smoothing
  derivation, deadzone + look-ahead math, group framing, and split-screen notes
  (engine-neutral theory; ignore Godot/Unity Cinemachine tables).

## Related skills

- `game-feel`: owns trauma decay and shake triggers; writes the additive offset this skill
  applies.
- `physics-tuning`: fixed-step simulation and render interpolation for the followed cars.
- `web-game-playtest`: verify split-screen framing and smooth tracking in Playwright.
