---
generated:
  by: google/gemini-4-neon
  at: "2026-12-18T10:30:00Z"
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

Driving, cars, dusk cel/sky calibration, WebGL post-processing, and Mode 2 Chrome
moved from [0.4.0](plans/0-4.md) deferrals into [0.4.1](plans/0-4-1.md). Keep
flat cities playable if the crossing work in seed 1 slips.

### 1. Build roads that leave the ground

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

### 2. Add classic-anime surface craft and dusk light pools to procedural buildings

Specs: `specs/city-builder/stage/spec.md`.

- Small additive pass on `src/render/proceduralBuilding.ts` keeping existing
  footprints and deterministic generation intact.
- Enable selective fine creases on awnings, parapets and rooftop units.
- Add 2–3 compact Shirow-style rooftop/wall details (angled AC box, twin vent
  pipes, slim signboard or antenna).
- Project grounded warm dusk glow pools onto the sidewalk beneath lit
  storefronts and wall lanterns without adding expensive dynamic point lights.

### 3. Add graphic road markings and asphalt surface polish (Look-Dev first)

Specs: `specs/city-builder/stage/spec.md`, `specs/mode-2/spec.md`.

- Introduce crisp graphic road markings (painted stop lines, lane arrows, curb
  detail, clean stencil striping) so asphalt reads intentionally designed from
  street-level chase height.
- Prototype on `lookdev.html` street-canyon and low-chase tiles before applying
  to road pieces.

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
- 80s digital-dash speed and drift-slip telemetry bar (pairs with 0.4.1 handling and countdown/results screens).
- Full paper crumpling on impact.
- Gamepad support; touch controls (`vision.md` leaves both out of v1).

City Builder:

- Free camera.
- Roads that pick their own shape from their neighbours.
- Race marker visual redesign, once the 0.4.0 world look has landed.

Content:

- Water, river, coast and rail families from the Road Block Kit.
