---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T21:46:22Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-25T06:18:36Z" # Scenery painting changes only
---

# Grid

## Context

Grid snapping lets players line up streets, buildings and parks. A piece has one anchor even when it occupies several tiles.

[City builder](../spec.md) · [Road placement](../road-placement/spec.md) · [Terrain editing](../terrain-editing/spec.md) · [Elevation](../elevation/spec.md) · [Race markers](../race-markers/spec.md) · [Industrial](../paint-scenery/industrial/spec.md)

## Blueprint

### Constraints

- Each tile measures 16 m × 16 m. One world unit represents 16 m.
- Every placement snaps to an integer (x, z) anchor and records the piece and its clockwise quarter-turn rotation.
- One ordinary ground block fits per tile. Road decks at different elevations can share an anchor. Deck height is independent of terrain height.
- The occupied footprint rotates with the piece. An individually placed generated building occupies exactly one tile at every rotation. Decorative overhangs do not occupy ground.
- Placement validation runs without Three.js or a browser. Starter and saved layouts remain editable.

### Reservations

A roundabout reserves 9 × 9 tiles for roads at its elevation. The reservation includes empty space inside the square. Outside reservations, overlap is tested against the rotated ground footprint.

## Scenarios

```gherkin
Feature: Grid

  Scenario: Snap a road above the terrain
    Given a level tile at notch 0
    When the player places a road at notch 4 anywhere inside that tile
    Then the road snaps to the tile’s anchor at notch 4 with the selected rotation
    And the ground keeps its height and paint

  Rule: A scenery placement needs compatible ground and preserves roads

    Buildings and editable props use their rotated footprints. A scenery
    placement leaves terrain heights and paint as they were. Compatible
    single-cell scenery can be replaced directly.

    Scenario: Build on a lot after explicitly erasing a road
      Given a ground road and a building occupy adjacent level tiles
      When the player tries to place a building rotated 90 degrees over the road
      Then the placement is blocked and the road and terrain stay as they were
      When the player erases the road and places the building on the cleared lot
      Then the new building occupies only that lot at 90 degrees
      And the neighbouring building keeps its position and rotation

    Scenario: Replace and remove a single-cell building
      Given two buildings occupy adjacent level tiles
      When the player replaces the first building with a different style rotated 90 degrees
      Then the replacement occupies only the first lot at 90 degrees
      When the player erases the replacement
      Then the first lot is empty and the neighbouring building keeps its position and rotation

    Scenario: Reject a building on a slope
      Given a sloping tile
      When the player tries to place a building there
      Then the placement is blocked with an explanation
      And the city, markers and history stay unchanged

  Rule: Road decks and expanded pieces use the occupied geometry of the placement

    Scenario: Choose a deck before editing a shared anchor
      Given roads at notches 3 and 7 share a tile
      When the player tries to place, replace or erase a road there in automatic mode
      Then the edit is blocked with a prompt to choose a deck
      And both roads retain their heights and rotations
      And the ground, markers and history stay unchanged

    Scenario: Check an expanded footprint
      Given a piece extends across several tiles outside any conflicting reservation
      When the player places another piece beside it
      Then touching edges and empty spaces inside the bounding rectangle are allowed
      And any overlap with a piece that must remain blocks the placement

    Scenario: Place a start-light gantry across a road
      Given a road runs between the gantry posts
      When both posts land on unoccupied ground
      Then the gantry fits and the road remains in place
      When either post would overlap a road or another piece
      Then placement is blocked

    Scenario: Reserve a roundabout at one elevation
      Given a roundabout at notch 4
      When the player tries to add another road inside its reservation at notch 4
      Then the placement is blocked even where the road surfaces would not touch
      When the player places an otherwise valid road below it at notch 0
      Then both roads remain in the layout

    Scenario: Replace a roundabout as one piece
      Given a replacement targets an assembled roundabout
      When the player confirms a valid road replacement
      Then it replaces the entire roundabout in one edit
      When the player attempts a road replacement that conflicts with another road that must remain
      Then all pieces and markers stay unchanged
```
