---
generated:
  by: anthropic/claude-fable-5-2
  at: "2026-12-18T06:27:05Z"
verified: []
---

# Road Block Kit 2.0 inventory

Reference material, not requirements. First written on 2026-12-16 as part of
the original 0.3.0 iteration proposal.

Downloaded from kenney.nl on 2026-12-16 and inspected outside the repo. The
archive holds 317 GLB models, one shared `colormap.png`, and a 64 px preview
per model. At the time the repo vendored 15 of them.

| Family | Models | What it is |
| --- | --- | --- |
| `pavement-road-*` | 61 | Two-lane road with pavement verge: the set the game uses now |
| `grass-road-*` | 58 | The same shapes with grass verge |
| `empty-road-*` | 58 | The same shapes with no verge |
| `*-river-*`, `*-water-*`, `*-waterfall*` | 42 | Rivers and ponds in pavement and grass settings |
| `terrain-*` | 22 | Grass and sand ground, raised blocks, rounded corners, terrain hills |
| `water-coast-*`, `water` | 17 | Coast, banks, piers |
| `rail-*` | 16 | Railway track, including road level crossings |
| `tunnel-*` | 11 | Tunnel mouths, straight, corner, and low variants |
| `bridge-*`, `pillar-*` | 11 | Free-standing bridges (short, long, low, high, cornered) and pillars |
| `dirt-path-*` | 9 | Dirt track: straight, corners, junction, crossing, hill, bumps |
| `tree*`, `rocks*` | 10 | Kit-native trees and rocks |

## Shapes in each road family

Each road family repeats about 58 shapes. Beyond the straight, corner,
junction, crossing, and parking pieces already in use, every family has:

- **Height:** `hill`, `hill-low`, `low-hill`, three `hill-variant`s, and
  `-open` versions (ramps between levels); `low`, `low-corner`,
  `low-transition`, `low-bridge` (a sunken level); `bridge-walls`,
  `overhang`, `wall-side`, `wall-corner` (a raised level with retaining
  walls).
- **Bumps:** `bump`, and `dirt-path-bump` / `bump-down` on the dirt track.
- **Flow:** `corner-large`, `corner-inner-round`, `open-corner-round`
  (sweeping corners); `roundabout` in four parts or `assembled`.
- **Narrow road:** `small`, `small-corner`, `small-junction`,
  `small-crossing`, `small-split`, `small-end`.
- **Ends and edges:** `end`, `end-round`, `transition`, `open-side`.

## What this means for planning

- **Ramps, hills, bumps, bridges, and tunnels already exist in the kit**, in
  the same style as the roads in use. Height needs physics and city data,
  not new road art. Only a dedicated launch ramp for big jumps would
  be purpose-made. No loops.
- **The kit is built around three levels** (low, ground, high) joined by
  hill pieces. That gives height a natural, discrete model for the grid.
- **The kit's own sample scene has roads crossing over roads and water.**
  Two drivable levels in one cell is how the kit expects to be used.
- **Nearly every model is one cell.** The exceptions are the assembled
  roundabout (1.5 × 1.5 cells) and the long bridges (2.5 cells), so
  multi-cell footprints are needed for only a handful of pieces.
- **"Additional road types" are covered:** dirt track, narrow road, sweeping
  corners, roundabouts, and a grass-verged and a verge-less road family.
- **Kit-native trees and rocks** match the roads and could replace the Nature
  Kit foliage, which is a separate style.
- Water, coast, and rail are on the [backlog](../backlog.md) wishlist.
