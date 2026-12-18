---
generated:
  by: google/gemini-4-neon
  at: "2026-12-17T12:36:00Z"
verified: []
---

# Paper Cars 4 — Vision

## Pitch

**Paper Cars 4** is a playful, old-school 3D arcade racing game in the spirit of *Slicks 'n' Slide* and *Micro Machines*, presented in a crisp **autumn miniature city** with a clean dark translucent UI. Players first build a miniature city from modular road blocks, then race through its streets in **2-player same-keyboard split-screen** or **1-player Time Trial**. The target car identity is hobby-made, fragile folded-papercraft cars that physically crumple when they slam into walls *(planned product direction)*.

Alongside being a fun couch-arcade game, Paper Cars 4 serves as a live experimental testbed for the **Futurice FAB** scaffolding and Pi agent workflows.

---

## Core Pillars

1. **Hobby-Made Papercraft Cars & Vertex Crumple (Direction)** — Cars are envisioned as light, drifty, hobby-made deformable papercraft models where crashing visibly deforms the body and degrades handling until you pit to unfold it.
2. **Build a City, Race Any Route** — Instead of a single rigid track corridor, players build a mini city with intersections and shortcuts, then race across checkpoints choosing their own fastest (or riskiest) line.
3. **Classic Same-Keyboard Split-Screen & Quick Arcade Entry** — Clear entry into 1 Player (Time Trial), 2 Player split-screen, and City Builder with zero setup friction.
4. **Cleanly Factored & Spec-Driven** — Modular architecture with clear boundaries between simulation, city data, and Three.js rendering so humans and agents can iterate cleanly in small vertical slices.

---

## Game Modes

### 1 Player: Time Trial

- **Full-screen solo racing** against the clock, with a local best for each city. See [Mode 2 racing](specs/mode-2/spec.md).

### Mode 1: City Builder

- **Grid-snapped placement** using modular blocks from Kenney's [Road Block Kit](https://kenney.nl/assets/road-block-kit).
- **Preloaded starter city** available immediately on launch so players can jump straight into racing or start editing right away.
- **Race markers** placed directly on the city grid:
  - **Start / Finish checkpoint** (required)
  - **Route checkpoints** ("pass through" points placed around the city; players may take any road/route between them)
  - **Repair slots** (designated pit spots where damaged cars can stop and unfold)
- **Local persistence** (e.g. `localStorage`) so custom cities are saved and can be reloaded and replayed across sessions.

### Mode 2: Split-Screen Racing

- **2-player local split-screen** with an **angled top-down follow camera** per player for arcade readability. The camera follows forward travel loosely enough that the car can visibly rotate during a slide; a lower chase view is a longer-term direction.
- **Open-city checkpoint racing**: players race to clear the city's checkpoints in order and cross the finish line, free to take different streets and shortcuts between points.
- **Shared-keyboard controls** (left & right sides of the keyboard):
  - **Player 1**: `W A S D` + dedicated handbrake/drift key (e.g. `Left Shift` or `Space`)
  - **Player 2**: `Arrow Keys` + dedicated handbrake/drift key (e.g. `Right Shift` or `Enter`)

---

## Paper Car Mechanics

*Product direction (planned).* The following mechanics define the target Paper Cars identity:

- **Procedural Deformable Mesh**: Cars are envisioned as hobby-made foldable papercraft meshes constructed procedurally in Three.js (optionally inspired by Kenney car silhouettes) specifically to support real-time **vertex crumpling** on impact.
- **Impact & Degradation**: Slamming into walls, buildings, or each other crumples the car's mesh near the impact and progressively degrades driving performance — **wobbly/worse steering, reduced top speed, and sluggish handling**.
- **Repair Slots**: Driving onto a placed Repair Slot and holding position for **~5 seconds** unfolds and repairs the paper car, restoring its shape and full handling — creating a tactical risk/reward trade-off mid-race.

---

## Visual Direction & Assets

- **Northern Dusk × Shirow-Ghibli Graphic Cel**: Crisp miniature autumn city rendered through one shared cel, two-weight ink, and shadow pipeline across City Builder and racing — clean pale stone pavements, luminous twilight-indigo shadows, sunset horizon sky, smooth silhouette-only autumn foliage, and no kraft-board base.
- **UI Shell**: Clean, modern dark translucent UI replacing cardboard/parchment styling.
- **Vendored CC0 Kenney Kits**: [Kenney Road Block Kit](https://kenney.nl/assets/road-block-kit) for modular streets alongside vendored CC0 Kenney Nature, city, and racing kits for decorative autumn foliage and upcoming city/track polish, each retaining its `License.txt`, code provenance, and README credit.
- **Cars & Effects *(Planned Direction)***: Hobby-made deformable papercraft cars with crisp creases, playful proportions, and readable visual feedback for crumple damage, drifting, checkpoints, and repair progress.

---

## Technical Direction

- **Stack**: TypeScript + Vite + Three.js (minimal dependencies).
- **Factored Architecture**: Keep headless domain logic (city grid & validation, car physics/damage/repair, checkpoint & race state, persistence) cleanly decoupled from Three.js scene/mesh rendering, split-screen cameras, and browser input/UI. This makes core behaviour unit-testable and keeps changes bounded.

---

## v1 "Done" Criteria

v1 is complete when a player can:

1. Open the game and immediately race on a preloaded starter city, or switch to the City Builder.
2. Build/edit a grid-snapped city using Kenney Road Block Kit pieces, placing a Start/Finish checkpoint, route checkpoints, and at least one Repair Slot.
3. Save the city locally (e.g. `localStorage`) and reload/replay it later.
4. Race the city in **2-player split-screen on a single keyboard** (WASD + handbrake vs. Arrows + handbrake) with angled top-down follow cameras.
5. Experience procedural papercraft cars that **vertex-crumple on collision**, suffer degraded/wobbly steering and lower speed when damaged, and **repair after ~5 seconds** on a Repair Slot.
6. Complete a race by passing through the city's checkpoints via any chosen route and crossing the finish line.

### Out of Scope for v1

- Online multiplayer or networking
- AI-controlled opponents
- Mobile/touch controls or gamepad support (can be added later)
- Custom 3D model authoring tools beyond grid-snapped block placement

---

## Futurice FAB Experiment Goals

Paper Cars 4 is also an active testbed for the **Futurice FAB** scaffolding and Pi operating setup:

- **Use the full loop**: Run living specs (`specs/`), bounded implementation slices, independent reviews, and `close-loop` / `compound-loops` retrospectives.
- **Instrument & observe**: Put FAB components, collectors, and connections in place where missing, and monitor skill usage and workflow friction in practice.
- **Evolve skills & blueprints**: Iterate on existing skills, create new project skills where recurring patterns emerge, and trial **factory blueprints** directly in this repository to learn what works best in real development.
