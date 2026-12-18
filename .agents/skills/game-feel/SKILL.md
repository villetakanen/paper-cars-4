---
name: game-feel
description: >
  Adds decoupled game feel (juice) to Paper Cars 4 mechanics: per-viewport trauma camera
  shake, brief impact hit-stop, eased tweens, squash/stretch and paper-unfold feedback. Use
  when collisions, vertex crumple, drifting, checkpoint clears, or pit repairs work in tests
  but feel flat or weightless. Not for camera follow/look-ahead (`camera-systems`), physics
  timestep/collision (`physics-tuning`), or changing spec behaviour (`write-spec`).
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T11:47:10Z"
verified: []
---

<!-- Adapted for Paper Cars 4 from gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0, commit b673603e9cbb12c02bf8efe8f21881bbfeeae2e5). -->

# Game feel (juice)

Make a working Paper Cars 4 mechanic feel crisp, tactile, and unmistakably papercraft. Keep
all visual juice **strictly decoupled from headless simulation and collision state**:
`src/mode2/race.ts` owns deterministic events (impact impulse, crumple state, drift slip,
checkpoint cleared, repair progress/complete), while Three.js presentation
(`src/mode2/scene.ts`, `src/mode2/mountMode2.ts`, `src/mode2/camera.ts`) consumes those
events to drive per-viewport feedback.

## When to use

- Wall slams, car-to-car bumps, vertex crumple, handbrake drifts, checkpoint clears, or
  ~5-second pit repairs work logically but feel flat or hard to read in split-screen.
- Adding or tuning trauma-based camera shake, brief hit-stop, eased pop/unfold tweens,
  dust/paper-scrap bursts, or damage/repair flashes.
- Balancing feedback intensity across **2-player split-screen** so Player 1's crash does not
  disrupt Player 2's controls or readability.

**Not this skill:** follow camera math and look-ahead (`camera-systems`, which exposes the
additive shake offset this skill writes), fixed-timestep car physics and collision response
(`physics-tuning`), PBR/paper material lighting (`threejs-materials-lighting`), or altering
spec-defined gameplay rules (`write-spec`).

## Workflow

1. **Start from a real state transition.** Verify the mechanic works with effects off in
   `src/mode2/race.test.ts`. Drive cues from real simulation events (e.g. `impact`,
   `checkpointCleared`, `repairCompleted`), never by guessing from mesh positions.
2. **Pick the smallest readable cue first.** A crisp crease-pop or subtle chassis tilt on a
   drift often reads better than heavy shake. Reserve large cues for hard wall slams,
   crumple-threshold jumps, and race finishes.
3. **Keep split-screen local.** In 2-player split-screen, prefer **per-viewport** camera
   trauma and local visual pauses/flashes on the affected car rather than freezing the
   shared race clock for both players. If using a global micro-hit-stop, keep it `<= 0.05 s`
   and never drop buffered steering/throttle inputs.
4. **Shape timing and test cleanup.** Repeat the event while an earlier effect is still
   active (overlapping impacts), then click **Leave race** and re-enter. Verify trauma,
   scale, material emissive/tint, and timers snap cleanly back to rest with zero leaked
   state.
5. **Check comfort and readability.** Ensure cues still read clearly without sound and with
   reduced shake/flash (keep large flashes `<= 3/s` per WCAG 2.3.1).

## Tiers (Paper Cars 4 mapping)

| Tier | Trauma | Local pause / hit-stop | Visual cue | Paper Cars 4 events |
|------|:------:|:----------------------:|------------|---------------------|
| small | `0.10–0.20` | none | subtle dust/tire puffs, tiny pop | curb graze, drift start, UI click |
| medium | `0.30–0.45` | `0.03–0.05 s` (local) | brief flash/tint, bounce settle | checkpoint clear, car-to-car bump, pit repair complete |
| large | `0.65–0.85` | `0.06–0.09 s` (local) | crease snap, scrap burst, strong shake | hard wall slam / major vertex crumple, finish line |

## Patterns (factored TypeScript + Three.js)

### 1. Per-player decaying trauma shake (pure TS, headless-testable)

Keep trauma state in a small pure module (or alongside `FollowCameraState`), decaying with
unscaled real `dt` and outputting an additive offset that `camera-systems` applies **after**
smooth follow:

```ts
export interface CameraShakeState {
  readonly trauma: number;
  readonly time: number;
}

export interface CameraShakeOffset {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly roll: number;
}

export function addTrauma(state: CameraShakeState, amount: number): CameraShakeState {
  if (!Number.isFinite(amount) || amount <= 0) return state;
  return { ...state, trauma: Math.min(1, state.trauma + amount) };
}

export function stepCameraShake(
  state: CameraShakeState,
  dtSeconds: number,
  decayPerSecond = 1.8,
): CameraShakeState {
  if (state.trauma <= 0 || !Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return state.trauma <= 0 ? { trauma: 0, time: 0 } : state;
  }
  const trauma = Math.max(0, state.trauma - decayPerSecond * dtSeconds);
  return { trauma, time: trauma > 0 ? state.time + dtSeconds * 30 : 0 };
}

export function sampleCameraShake(
  state: CameraShakeState,
  maxOffset = 0.14,
  maxRoll = 0.035,
): CameraShakeOffset {
  if (state.trauma <= 0) return { x: 0, y: 0, z: 0, roll: 0 };
  const s = state.trauma * state.trauma;
  const t = state.time;
  return {
    x: Math.sin(t * 1.7) * maxOffset * s,
    y: Math.sin(t * 2.3) * maxOffset * 0.5 * s,
    z: Math.cos(t * 1.9) * maxOffset * s,
    roll: Math.sin(t * 1.1) * maxRoll * s,
  };
}
```

### 2. Eased squash/stretch & paper-unfold pop on a visual-only child

Apply scale pops only to a visual child group of the car (`carVisualGroup`), never to the
physics/collision dimensions in `src/mode2/race.ts`. Always snap back to `(1, 1, 1)` when
the timer ends or the race unmounts:

```ts
export function easeOutBack(t: number, overshoot = 1.70158): number {
  const c3 = overshoot + 1;
  const u = Math.max(0, Math.min(1, t)) - 1;
  return 1 + c3 * u * u * u + overshoot * u * u;
}
```

### 3. Single-owner impact pause (if used)

Never let two actors independently mutate simulation speed. If a brief hit-stop is used,
own a single deadline timer using real elapsed time (`performance.now()`), extend via
`Math.max(until, now + durationMs)` on overlapping hits, and always restore on unmount /
**Leave race**.

## Gotchas

- **Shaking the car's simulation position** desyncs collision and checkpoint triggers. Shake
  only the camera pose offset or a visual-only mesh pivot.
- **Random offset every frame** buzzes like static. Use smooth summed sines or noise scaled
  by `trauma * trauma`.
- **Global freeze in 2-player split-screen** feels like lag to the other player. Prefer
  per-viewport shake, car-local visual recoil, and short cues.
- **Juice that never returns to rest** (drifting scale, stuck emissive flash, residual
  trauma after **Leave race**) degrades readability. Snap to exact rest values at `t >= 1`
  and on scene teardown (`disposeObject3DResources`).
- **Multi-frame wall scrape triggering hit-stop every tick** locks the race. Gate impact
  cues with a minimum impact impulse threshold and a short per-car cooldown.

## References

- [`references/feedback-recipes.md`](references/feedback-recipes.md): easing cheat sheet,
  flash, knockback, and particle/number-pop recipes (engine-neutral math; ignore Godot/Unity
  engine bindings).

## Related skills

- `camera-systems`: owns follow smoothing and split-screen framing; consumes this skill's
  shake offset.
- `physics-tuning`: deterministic collision impulses and fixed-step timing that trigger cues.
- `threejs-materials-lighting`: material tint/emissive and paper-crease visibility.
- `web-game-playtest`: verify cues and clean reset visually in Playwright.
