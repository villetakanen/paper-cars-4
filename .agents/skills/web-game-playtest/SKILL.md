---
name: web-game-playtest
description: >
  Playtests Paper Cars 4 in a real browser through real keyboard and pointer inputs and
  verifies the result with screenshots, game state, and browser errors. Use for WebGL canvas
  smoke checks, Mode 2 split-screen racing or City Builder end-to-end verification, sustained
  key-hold replays, or critic/reviewer visual evidence in Playwright. Not for headless domain
  unit tests (`npm run test:headless`) or authoring living specs (`write-spec`).
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T11:47:10Z"
verified: []
---

<!-- Adapted for Paper Cars 4 from gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0, commit b673603e9cbb12c02bf8efe8f21881bbfeeae2e5). -->

# Browser game playtesting

Prove a short player journey in the running Paper Cars 4 build. Prefer the project's
Vitest Browser Mode suite (`npm run test:browser`, Playwright Chromium at `1280 × 800`) for
repeatable regression tests, or use the bundled local Playwright runner
(`scripts/playtest.mjs`) against `npm run dev` / `npm run preview` for ad-hoc visual and
input playtests during `developer`, `reviewer`, or `critic` verification. Keep
`localStorage` (`paper-cars-4.saved-cities`) isolated in a fresh browser context.

## Workflow

1. **Establish the baseline.** Run `npm run typecheck` and `npm run test:headless` first so
   domain failures are caught without a browser. Confirm the launch command (`npm run dev`
   or `npm run preview`), actual controls (City Builder pointer placement; Mode 2 Player 1
   `WASD` + handbrake, Player 2 `Arrow` keys + handbrake), starting state, and governing
   `specs/` expectations. Always use a clean browser context so prior `localStorage` data
   cannot mask starter-city or persistence bugs.
2. **Pick an observable `before → input → after` journey.** Example: launch clean → open
   **2 Player** → verify both split-screen viewports render active city/car geometry → hold
   `KeyW` / `ArrowUp` across update ticks → verify car movement, checkpoint clear, or wall
   impact/crumple → click **Leave race** → verify return to menu/builder with
   `localStorage` untouched. Include an edge case or restart in the same tab and verify one
   action still counts once (no leaked listeners or double-bound inputs).
3. **Wait for interactive readiness.** A `<canvas>` element can exist before Kenney GLBs,
   textures, or the race loop finish loading. Wait for the ready UI state or stage snapshot
   before sending keys or clicks. Never mutate game state from the test harness to force a
   pass.
4. **Inspect the whole viewport.** Capture opening, active play, and outcome screenshots.
   Inspect the pixels for a black/blank WebGL canvas, clipped dark translucent HUD panels,
   unreadable split-screen markers (`S/F`, numbered checkpoints, `+ PIT`), or layout jumps.
   Check a short laptop viewport (`1024 × 600`) in addition to the default `1280 × 800`.
5. **Check errors and report evidence.** Read `pageerror`, `console.error`, failed asset
   requests (missing Kenney GLBs/textures under `public/assets/kenney/`), and non-2xx HTTP
   responses. Verify that state assertions and screenshots agree. When fixing a defect,
   replay the failing route on the changed build and add a permanent `src/**/*.browser.test.ts`
   test if it guards a spec guarantee.

## Project commands & local runner

- **Project browser test suite** (preferred for CI / regression coverage):
  ```bash
  npm run test:browser
  ```
- **Ad-hoc Playwright playtest runner** (for visual screenshot/video capture against a local
  loopback server started with `npm run dev` or `npm run preview`):
  ```bash
  node .agents/skills/web-game-playtest/scripts/playtest.mjs http://127.0.0.1:5173 \
    --plan /tmp/pc4-playtest.json --out /tmp/pc4-run-01
  ```
  Each `--out` directory must be new and kept outside the repo (e.g. `/tmp/`) so stray
  artifacts are never left in the working tree. Add `--video` to record a silent WebM when
  inspecting continuous driving, camera follow, or crumple motion.

Example plan skeleton for Mode 2 split-screen smoke playtest (adapt selectors and keys to
current DOM):

```json
{
  "viewport": [1280, 800],
  "steps": [
    {"click": "text=2 Player"},
    {"capture": "race-start"},
    {"down": "KeyW"},
    {"down": "ArrowUp"},
    {"wait": 600},
    {"up": "KeyW"},
    {"up": "ArrowUp"},
    {"capture": "race-active"},
    {"click": "text=Leave race"},
    {"capture": "returned"}
  ]
}
```

For canvas coordinates, continuous gestures, state hooks, or CI usage read
[references/browser-plans.md](references/browser-plans.md).

## Verify

- Exit `0` from `playtest.mjs` means the plan finished with no captured browser errors; `1`
  means a browser or assertion failure; `2` means a setup or plan error.
- Open the captured PNGs and inspect the rendered pixels even on exit `0`—a JS assertion
  cannot prove that Three.js rendered the city, cars, or markers.
- Confirm any local dev/preview server started for the playtest is stopped afterwards and no
  temporary artifacts remain in `git status`.

## Gotchas

- **A test passes without moving** → it asserted an already-true value. Establish starting
  state, drive a real state change, and verify reset on **Leave race** or reload.
- **A held driving key does nothing** → check focus, overlays, and pause state. Use `down`
  held across multiple animation frames (`wait`), then `up`. A single `press` often falls
  between update ticks.
- **Every capture saves a black canvas** → check WebGL context creation, `preserveDrawingBuffer`
  (when using `readPixels`), Three.js console errors, and asset URL resolution.
- **Pointer clicks miss on high DPI** → compute coordinates from the canvas bounding client
  rect, never hard-coded viewport pixels.
- **Key repeat triggers duplicate UI actions** → test holding an activation key on a focused
  button (e.g. **Create city** or **Leave race**) to ensure native key repeat does not fire
  multiple transitions.

## Related skills

- `threejs-materials-lighting`: diagnose black, washed-out, or missing-shadow WebGL frames.
- `camera-systems`: diagnose split-screen framing or camera jitter seen in captures.
- `game-feel`: verify shake, hit-stop, and repair animations reset cleanly on scene exit.
- `physics-tuning`: diagnose tunnelling or frame-rate-dependent driving seen during playtests.
