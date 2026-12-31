---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T11:34:54Z"
verified: []
---

# Paper Cars 4 — Vision

## Pitch

**Paper Cars 4** began with a friend's idea to use AI-assisted development to make an arcade racer in the spirit of *Stunts* (*4D Sports Driving*). Build roads, climbs and jumps, then find out what they feel like behind the wheel. In Track Builder, players shape a course through an autumn town and race it in **2-player same-keyboard split-screen** or **1-player Time Trial**. *Slicks 'n' Slide* and *Micro Machines* are touchstones for quick, playful arcade racing. The starter city makes it easy to go straight to the driving.

Origami and Japanese designer collectibles inspired the cars' simplified primary chassis planes. A few broad planes give each car a recognisable character, keep the modelling attainable and give the body places to buckle in a crash. Reserve that influence for the chassis shape. Painted metal, glass, lamps, tyres and trim retain their automotive character. The world and interface take their cues from classic anime, street architecture and motorsport graphics. The overall look is sophisticated, reduced, graphic and kinetic, with the playfulness in the accessible arcade driving. See [DESIGN.md](DESIGN.md) for the visual direction.

Alongside being a fun couch-arcade game, Paper Cars 4 serves as a live experimental testbed for the **Futurice FAB** scaffolding and Pi agent workflows.

---

## Core Pillars

1. **Recognisable Cars & Visible Crumple** — Convincing proportions and broad chassis planes give each car a distinct silhouette. The planned damage loop lets a hard crash visibly crumple the body and affect handling until the driver pits for repair.
2. **Build a Course, Race Any Route** — Players compose a drive with intersections, elevation and shortcuts, then race across checkpoints and choose their own fastest or riskiest line.
3. **Classic Same-Keyboard Split-Screen & Quick Arcade Entry** — Clear entry into 1 Player (Time Trial), 2 Player split-screen, and Track Builder with zero setup friction.
4. **Cleanly Factored & Spec-Driven** — Modular architecture with clear boundaries between simulation, city data, and Three.js rendering so humans and agents can iterate cleanly in small vertical slices.

---

## Game Modes

See [Platform support](specs/platform-support/spec.md) for the devices and controls each mode supports.

### 1 Player: Time Trial

- **Full-screen solo racing** against the clock, with a local best for each city. See [Mode 2 racing](specs/mode-2/spec.md).

### Mode 1: Track Builder

- **Grid-snapped placement** using modular blocks from Kenney's [Road Block Kit](https://kenney.nl/assets/road-block-kit).
- **Preloaded starter city** available immediately on launch so players can jump straight into racing or start editing right away.
- **Race markers** placed directly on the city grid:
  - **Start / Finish checkpoint** (required)
  - **Route checkpoints** ("pass through" points placed around the city; players may take any road/route between them)
  - **Repair slots** (designated pit spots for planned damage repair)
- **Local persistence** (e.g. `localStorage`) so custom cities are saved and can be reloaded and replayed across sessions.

### Mode 2: Split-Screen Racing

- **2-player local split-screen** with a **low chase camera** per player. Each camera follows forward travel loosely enough that the driver can see the car rotate during a slide.
- **Open-city checkpoint racing**: players race to clear the city's checkpoints in order and cross the finish line, free to take different streets and shortcuts between points.
- **Shared-keyboard controls** (left & right sides of the keyboard):
  - **Player 1**: `W A S D` + dedicated handbrake/drift key (e.g. `Left Shift` or `Space`)
  - **Player 2**: `Arrow Keys` + dedicated handbrake/drift key (e.g. `Right Shift` or `Enter`)

---

## Paper Car Mechanics

*Planned product direction.*

- Build the car body as a **procedural mesh** whose broad panels can buckle locally through real-time vertex deformation.
- Hard collisions with walls, buildings or other cars **crumple the body near the impact** and progressively degrade steering, top speed and handling.
- **Repair slots** let drivers restore body shape and full handling by stopping for about five seconds. The time spent in the pit is a tactical decision mid-race.

---

## Visual Direction & Assets

- **Northern Dusk Graphic Cel** gives Track Builder and racing a shared autumn town with pale stone pavements, twilight-indigo shadows, fine ink and warm light at the horizon.
- **UI Shell** takes its dark translucent surfaces and crisp graphics from motorsport telemetry.
- **Vendored CC0 Kenney Kits**: [Kenney Road Block Kit](https://kenney.nl/assets/road-block-kit) for modular streets alongside vendored CC0 Kenney Nature, city, and racing kits for decorative autumn foliage and upcoming city/track polish, each retaining its `License.txt`, code provenance, and README credit.
- **Cars & Effects** use convincing automotive proportions, distinct silhouettes and crisp body creases. Keep drifting, checkpoints and the planned damage and repair cues readable in motion.

---

## Technical Direction

- **Stack**: TypeScript + Vite + Three.js (minimal dependencies).
- **Factored Architecture**: Keep headless domain logic (city grid & validation, car physics/damage/repair, checkpoint & race state, persistence) cleanly decoupled from Three.js scene/mesh rendering, split-screen cameras, and browser input/UI. This makes core behaviour unit-testable and keeps changes bounded.

---

## v1 "Done" Criteria

v1 is complete when a player can:

1. Open the game and immediately race on a preloaded starter city, or switch to Track Builder.
2. Build a course on the city grid using Kenney Road Block Kit pieces, placing a Start/Finish checkpoint, route checkpoints, and at least one Repair Slot.
3. Save the city locally (e.g. `localStorage`) and reload/replay it later.
4. Race the city in **2-player split-screen on a single keyboard** (WASD + handbrake vs. Arrows + handbrake) with a low chase view for each player.
5. Drive cars whose bodies **vertex-crumple in hard collisions**, suffer degraded steering and lower speed when damaged, and **repair after ~5 seconds** on a Repair Slot.
6. Complete a race by passing through the city's checkpoints via any chosen route and crossing the finish line.

### Out of Scope for v1

- Online multiplayer or networking
- AI-controlled opponents
- Gamepad support
- Custom 3D model authoring tools beyond grid-snapped block placement

---

## Futurice FAB Experiment Goals

Paper Cars 4 is also an active testbed for the **Futurice FAB** scaffolding and Pi operating setup:

- **Use the full loop**: Run living specs (`specs/`), bounded implementation slices, independent reviews, and `close-loop` / `compound-loops` retrospectives.
- **Instrument & observe**: Put FAB components, collectors, and connections in place where missing, and monitor skill usage and workflow friction in practice.
- **Evolve skills & blueprints**: Iterate on existing skills, create new project skills where recurring patterns emerge, and trial **factory blueprints** directly in this repository to learn what works best in real development.
