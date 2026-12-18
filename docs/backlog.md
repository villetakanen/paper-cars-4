---
generated:
  by: google/gemini-4-neon
  at: "2026-12-18T08:14:00Z"
verified: []
---

# Backlog

Everything that is not in a committed iteration. Nothing here is a
requirement or a commitment; expected behaviour lives in `specs/`.

A piece of work lives in one place at a time: here, then in an iteration plan
under [`plans/`](plans/), then in a GitHub issue. When an item is pulled into
a plan, delete it from this file. When an iteration closes, return what did
not ship.

- **Seeds** are shaped enough to become one or more GitHub issues.
- **Wishlist** is everything else we could have, one line each.

## Seeds

Deferred from [0.4.0](plans/0-4.md). Check what actually shipped before
planning any of these. Use the approved Builder and race frames from 0.4.0 as
the art direction for the cars. Build on progressive steering (#19), coasting
(#20), recoverable slides (#22) and the travel-following camera (#23).

Suggested order: seed 1 on flat roads first, then seed 2, then seed 3. Keep
flat cities playable if the crossing work in seed 3 slips.

### 1. Make the road, impacts and weight legible

Specs: `specs/mode-2/spec.md`, `specs/city-builder/grid/spec.md`.

- Introduce vertical position, vertical velocity and grounded/airborne state
  while roads are still flat. A flat race should stay grounded and preserve
  existing race progress. Extend this model for jumps rather than replacing it.
- Tune coast, engine braking and deliberate braking together. Carry momentum
  through a bend; lifting at speed should help rotate the car. Distinguish the
  three cars by how early the rear lets go and how quickly it recovers, not
  just by top speed.
- Declare road, pavement, grass, sand and dirt surfaces. Use road as the
  reference. Grass and sand slow the car and reduce grip; dirt has its own
  lower-grip handling. Check transitions by driving off and back onto a road.
- Make scrapes shed some speed, square hits shed much more and turn the car,
  and car-to-car contact transfer spin. Preserve glancing wall slides.
- Show stylized cel-shaded anime puff-cloud drift smoke, crisp dark tire
  skids, dust on grass and sand, body roll and pitch, brief impact squash and
  a camera kick in the affected view (see [DESIGN.md](../DESIGN.md)). No sound
  is needed.
- Offer dev-only `?tune` sliders for car parameters with copy-as-JSON. Use
  repeatable headless runs to compare tunes, then have a person drive all
  three cars to judge the result.

### 2. Make three cars recognisable from behind

Specs: `specs/mode-2/spec.md`.

- Build three distinct side and rear silhouettes from chamfered folded planes
  with crisp panel ink, dark recessed intakes/louvers, punchy two-tone player
  liveries (vermilion / bone / slate discipline per [DESIGN.md](../DESIGN.md))
  with subtle graphic stencil numbers/stripes, and emissive tail-light bars
  that catch selective bloom — without masking tape or hobby-craft decoration.
- Leave enough fold lines for later deformation. Actual crumpling is a
  wishlist item.
- Turn and steer the wheels. Drive body roll and pitch from the handling
  response in seed 1.
- Show the real restyled 3D model in the dark car-select screen.
- Check that players can tell the models apart in motion at chase distance,
  even when comparing them in the same player colours.

### 3. Build roads that leave the ground

Specs: `specs/mode-2/spec.md` and the grid, race-markers, stage and toolbar
specs under `specs/city-builder/`. Reconcile the direction with `vision.md`.
Piece families are listed in the
[kit inventory](design-notes/road-block-kit-inventory.md).

The largest change. A useful first proof is **one hill, one crest and one
landing**. The harder proof is a bridge with two independently drivable routes
sharing a cell. Neither route should depend on which mesh is drawn last.

City data and editing:

- Represent low, ground and high levels. Hills connect levels; stacked cells
  can hold a bridge above a road, river or tunnel mouth. Migrate flat saves
  to ground level and round-trip stacked layouts, including former house saves.
- Let a ramp set the level of connecting pieces. Show height, let builders
  choose the level to edit in a stack, and reject joins that leave a cliff
  in the road. Keep intentional launch edges distinct from broken joins.
- Make the kit's hills, bumps, low and raised roads, bridges and tunnels
  placeable as their driving support lands. Include dirt bumps and one
  purpose-made launch ramp in the kit style for jumping a gap.
- Account for the 2.5-cell bridge footprint. Add a Ramps category with real
  thumbnails when the pieces are drivable.

Driving, contact and race progress:

- Follow the supporting surface. Leave it when it drops away faster than
  gravity, fly and land. Hard or crooked landings briefly cost speed and
  control. Allow a car to drive off an unrailed bridge and fall below.
- Determine the occupied level from the route taken or the landing, not
  horizontal position alone. Describe surfaces with a path and normal so a
  future loop is not ruled out by a height-only representation.
- Resolve contact by height. A jump can clear a low obstacle, not a building.
  Pillars and retaining walls block the lower route; railings block the upper
  one. Cars on separate levels can pass without colliding.
- Bind race markers to a cell **and** level. Drive both routes through the
  same crossing: a checkpoint above must not clear below, or vice versa.
- Check camera visibility under bridges and inside tunnels, in both
  directions, in both split panes, and with one player on each route.

---

**Visual & Look-Dev iterations (small steps).** Each seed below follows
[DESIGN.md](../DESIGN.md) and starts on `lookdev.html` with live sliders before
rolling out into City Builder and Mode 2.

### 4. Wire real WebGL selective bloom and depth of field (Look-Dev first)

Specs: `specs/city-builder/stage/spec.md`, `specs/mode-2/spec.md`.

- Replace Look-Dev's 2D-canvas `applyAnimePost` fake (`src/lookdev/main.ts`)
  with a shared, lightweight Three.js WebGL post-processing pass.
- Use luminance-threshold selective bloom so emissives (headlights, crimson
  tail lights, warm shop windows, gantry lights, sunset disc) halo softly
  without washing out ivory walls or ink lines.
- Add miniature tilt-shift / depth-based DoF in City Builder and subtle
  distant focus roll-off in Mode 2, with clean split-screen pane handling and
  a safe bypass for software/SwiftShader rendering.
- Expose bloom threshold/strength/radius and DoF focus/blur controls on
  `lookdev.html` first, then wire into `src/stage/cityStage.ts` and
  `src/mode2/mountMode2.ts`.

### 5. Calibrate classic-anime cel contrast, shadow tint and building accents (Look-Dev first)

Specs: `specs/city-builder/stage/spec.md`, `specs/mode-2/spec.md`.

- Tune dusk `shadowTint` / `duskShadowTint` in `src/render/graphicStyle.ts` away
  from over-saturated cornflower blue toward deeper slate-indigo so lit ivory
  walls, vermilion accents and warm glows lead the frame.
- Sharpen cel specular and rim separation on hero and glossy surfaces.
- Brighten muted building vermilion/verdigris accents in `src/city/buildings.ts`
  to match [DESIGN.md](../DESIGN.md).
- Add subtle baked vertical/eave/base crevice darkening so buildings feel
  anchored to the pavement.

### 6. Add layered sunset hills to the procedural sky shader (Look-Dev first)

Specs: `specs/city-builder/stage/spec.md`, `specs/mode-2/spec.md`.

- Render 2–3 layered misty hill and pine-ridge silhouettes directly in the
  procedural sky fragment shader (`src/render/graphicStyle.ts`), integrated with
  `sunsetBlend` and horizon mist at zero extra draw calls.
- Verify framing on `lookdev.html` low-chase and Builder overview tiles before
  rolling into live Builder and Mode 2.

### 7. Add classic-anime surface craft and dusk light pools to procedural buildings

Specs: `specs/city-builder/stage/spec.md`.

- Small additive pass on `src/render/proceduralBuilding.ts` keeping existing
  footprints and deterministic generation intact.
- Enable selective fine creases on awnings, parapets and rooftop units.
- Add 2–3 compact Shirow-style rooftop/wall details (angled AC box, twin vent
  pipes, slim signboard or antenna).
- Project grounded warm dusk glow pools onto the sidewalk beneath lit
  storefronts and wall lanterns without adding expensive dynamic point lights.

### 8. Add graphic road markings and asphalt surface polish (Look-Dev first)

Specs: `specs/city-builder/stage/spec.md`, `specs/mode-2/spec.md`.

- Introduce crisp graphic road markings (painted stop lines, lane arrows, curb
  detail, clean stencil striping) so asphalt reads intentionally designed from
  street-level chase height.
- Prototype on `lookdev.html` street-canyon and low-chase tiles before applying
  to road pieces.

---

**UI Chrome & HUD iterations (small steps).** Each seed below follows the
borderless, shadowless, skewed-parallelogram Chrome direction in
[DESIGN.md](../DESIGN.md) and [#29](https://github.com/villetakanen/paper-cars-4/issues/29)
typography. Issue [#28](https://github.com/villetakanen/paper-cars-4/issues/28)
(full-screen Builder & Launch Menu shell) should follow this same Chrome system.

### 9. Add Chrome & HUD specimen page to the shared dev-docs tray

- Extend the shared dev-docs side tray introduced in
  [#29](https://github.com/villetakanen/paper-cars-4/issues/29) with a hidden
  `/chrome.html` page (or sibling dev-doc view) without linking from `index.html`.
- Showcase borderless, shadowless skewed-parallelogram buttons and tabs
  (comparing slant angles such as `4°` / `8°` / `11°`), flat vs frosted-dusk
  translucent vs subtle `hard-light` optical surfaces, hardware keycaps, Garage
  spec cards, and solo/split-screen Rally HUD overlays placed over a dusk street
  capture before touching live game screens.

### 10. Redesign the Mode 2 Rally HUD

Specs: `specs/mode-2/spec.md`.

- Remove the browser-style top header bar during active racing so the street
  fills 100% of the viewport, floating a quiet corner leave trigger.
- Replace the boxed 4-line HUD card with borderless, shadowless motorsport
  corners matching [DESIGN.md](../DESIGN.md): `Kanit` italic + `JetBrains Mono`
  tabular split timer with quiet `BEST` readout, slanted `CP` counter +
  segmented LED checkpoint pips + crisp bearing chevron, unobtrusive hardware
  keycaps, and vermilion `P1` / cobalt `P2` split-screen badges.

### 11. Redesign the Garage as borderless motorsport spec cards

Specs: `specs/mode-2/spec.md`.

- Replace HTML `<fieldset>` boxes and circular radio dots in
  `src/mode2/garage.ts` with sleek borderless, shadowless spec cards matching
  [DESIGN.md](../DESIGN.md): index-numbered cards (`01` / `02` / `03`), `Kanit`
  display headers, segmented 3-bar handling telemetry (`SPEED / DRIFT / GRIP`),
  crisp solid-fill active states, and a skewed `START STAGE` action.
- Structure card media slots cleanly so Seed 2 can drop in real 3D car previews.

## Issues without an iteration

Already on GitHub with no milestone. They join an iteration when a plan lists
them.

- [#29](https://github.com/villetakanen/paper-cars-4/issues/29) Add hidden
  Typography page and shared dev-docs side tray

## Wishlist

Racing:

- Loops. The kit has none, and inverted driving needs a surface-following
  model beyond jump physics.
- Sound.
- Laps.
- Countdown and results screens.
- 80s digital-dash speed and drift-slip telemetry bar (pairs with handling Seed 1 and countdown/results screens).
- Full paper crumpling on impact.
- Gamepad support; touch controls (`vision.md` leaves both out of v1).

City Builder:

- Drag to paint pieces.
- Undo.
- Free camera.
- Roads that pick their own shape from their neighbours.
- Race marker visual redesign, once the 0.4.0 world look has landed.

Content:

- Water, river, coast and rail families from the Road Block Kit.
