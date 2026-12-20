---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-20T15:02:30Z"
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

When promoting a seed, apply the [planning questions](../AGENTS.md#planning)
to each proposed product ticket. Describe the player outcome, a live demo
and what must still work if the iteration ends there. Keep technical steps
with the outcome they enable.

## Seeds

### 1. Leave the road surface

[0.5.0](plans/0-5.md) covers terrain sculpting and grounded elevated roads. Future work can build
on that foundation using the [kit inventory](design-notes/road-block-kit-inventory.md)
and the Mode 2, grid, stage, toolbar and race marker specs.

- Add road and dirt bumps, a purpose-built launch ramp and intentional gaps.
  Distinguish launch edges from broken joins. Let cars leave crests under
  gravity, fall off unrailed bridges and land on the surface they reach.
- Let jumps clear low obstacles while buildings still block cars. Penalize
  hard or crooked landings briefly. Check marker progress during flight.
  Keep surface paths and normals usable for future loops.
- Explore sunken roads, tunnels, river crossings and the kit’s 2.5-cell
  bridges. Check tunnel visibility in both directions and both split panes.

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
