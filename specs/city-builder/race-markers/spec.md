---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T06:50:54Z"
verified: []
---

# Race markers

## Context

In [City builder](../spec.md), race markers turn a collection of streets into an open-city race course. Placing markers directly on the [Grid](../grid/spec.md) keeps course metadata aligned with the city layout while staying decoupled from rendering and UI.

Binding markers to a specific road deck lets a course use both routes at a crossing, including checkpoints directly above one another.

Roadside structures and asphalt markings make the course recognizable in the editor and from the race camera, without relying on floating text to identify landmarks.

## Blueprint

Three marker types can be placed at [Grid](../grid/spec.md) locations:

| Marker type | Role |
| --- | --- |
| Start / Finish checkpoint | Marks the race start and finish line |
| Route checkpoint | Pass-through point cleared in order during Mode 2 racing; racers may take any route between points |
| Repair slot | Designated pit spot for the planned [damage and repair loop](../../../vision.md#paper-car-mechanics); visual only in current [Mode 2 racing](../../mode-2/spec.md) |

- To be race-ready, a city requires a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot. Every marker in the snapshot must be on a road deck eligible for its type. [Launch ramps](../../mode-2/jumps/spec.md) are not marker decks.
- Route checkpoints are numbered in placement order. Each new checkpoint is appended to the sequence and gets the next number; existing checkpoints keep their order and numbers. There is no standalone route checkpoint removal or reordering tool. When a road edit clears a checkpoint, the remaining checkpoints keep their relative order and are renumbered consecutively for Mode 2 racing.
- A city has at most one Start / Finish checkpoint. Placing a new Start / Finish checkpoint on an eligible, unmarked deck in a cell replaces the existing Start / Finish checkpoint.
- A [marker coordinate](../../../src/city/markers.ts) consists of the integer [Grid](../grid/spec.md) cell it occupies and, when specified, the road's elevation step. On a ramp, the step identifies the low endpoint while the road profile gives the local surface height. The marker cell can differ from the road piece's anchor.
- Marker eligibility uses the placed road geometry from [Grid](../grid/spec.md) and the [Mode 2 starting poses and deck entry rules](../../mode-2/spec.md#race-progress-and-presentation), not render geometry.

### Shared presentation

Per owner decision #53, [Studio](../../studio/spec.md), [Stage](../stage/spec.md), and [Mode 2 racing](../../mode-2/spec.md) use a single production renderer and the same physical marker designs on starter and custom courses, styled to fit the warm autumn Kenney scenery and anime-style outlines.

- Start / Finish uses the shared semicircular Ceramic White and Light Jade banded arch (7 alternating bands with a Light Jade crown) and a full-width painted asphalt checkered line, aligned with the road on the marked tile. The checkered line spans the measured contiguous drivable asphalt edges on the selected deck independently of arch support fitting, using 10 columns and 2 rows of alternating square checks across straight asphalt and adapting safely on bends, partial decks, graded decks, covered decks, and elevated decks without painting outside asphalt or bridging gaps. The arch stands overhead on uncovered roads and lowers its crown beneath bridges while keeping vehicle clearance and keeping Start / Finish recognizable. It is not the separately placeable [Racing Kit start-light gantry](../grid/spec.md#scenarios).
- Route checkpoints appear as road-integrated markers, not floating labels, and are scaled to the local road width.
- Repair slots read as trackside service bays, with painted pit-box markings on the asphalt and trackside props or signage that leave the driving lane clear.

In City Builder, players can identify marker types and inspect checkpoint numbers at every valid placement without clutter that obscures the layout or interferes with targeting cells. In Mode 2, every physical marker type remains readable from the chase camera without floating text pills when it is in view and unobstructed. Beneath a bridge, every marker type remains readable on a valid close driving approach, even if the upper deck hides its road paint. [Mode 2 racing](../../mode-2/spec.md#race-progress-and-presentation) owns active-target guidance, including for hidden or off-screen targets.

### Constraints

- Marker presentation does not change placement eligibility or race-readiness, and marker geometry does not add driving obstacles.
- Disposing either view releases its marker rendering resources so they do not accumulate on remount.
- Marker state and validation are headless and decoupled from Three.js rendering and browser UI.
- Mid-race repair hold timing and damage restoration belong to Mode 2 racing, not City builder.

## Scenarios

```gherkin
Feature: Race markers

  Scenario Outline: Require Start / Finish, a route checkpoint, and a Repair slot for race-readiness
    Given a city has placed road blocks on the grid
    And the city has <present_markers>
    And the city has no <missing_marker>
    When the city's race-readiness is checked
    Then the city is not race-ready

    Examples:
      | present_markers | missing_marker |
      | a route checkpoint and a Repair slot | Start / Finish checkpoint |
      | a Start / Finish checkpoint and a Repair slot | route checkpoint |
      | a Start / Finish checkpoint and a route checkpoint | Repair slot |

  Scenario: Replace an existing Start / Finish checkpoint
    Given a city has placed road blocks at cells A and B
    And cell A holds the Start / Finish checkpoint
    And cell B is eligible for Start / Finish and has no race marker
    When the player places a Start / Finish checkpoint on cell B
    Then cell B holds the Start / Finish checkpoint
    And cell A no longer holds a Start / Finish checkpoint

  Scenario: Reject marker placement on an empty cell
    Given a city has an empty grid cell without a placed road block
    When the player attempts to place a Repair slot on that cell
    Then the placement is rejected

  Scenario: Preserve the course when painting under markers
    Given a race-ready city has Start / Finish, ordered route checkpoints, and Repair slots on roads
    When the player changes the ground paint beneath those roads
    Then the city stays race-ready
    And the markers stay at the same cells and heights with the same road alignment and checkpoint order

  Scenario: Clear a checkpoint when its road is erased
    Given checkpoints 1 and 2 occupy distinct road cells
    And checkpoint 2 is supported by a separate road piece that keeps its cell eligible after the erase
    When the player erases the road holding checkpoint 1
    Then its checkpoint is cleared
    And the remaining checkpoint is now numbered 1

  Scenario: Number route checkpoints in placement order
    Given cells A and B are eligible road cells with no markers
    And the city has no route checkpoints
    When the player places a route checkpoint at B and then another at A
    Then the checkpoint at B is number 1
    And the checkpoint at A is number 2

  Scenario: Author a course with a Start / Finish checkpoint, route checkpoints, and a Repair slot
    Given a city has placed road blocks on the grid
    When the player places a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot on distinct cells eligible for those markers
    Then the city records the Start / Finish checkpoint, the ordered route checkpoint sequence, and the Repair slot
    And the builder shows each marker's type and each checkpoint's number at its cell without blocking valid placement targets

  Scenario: Share the Start / Finish arch and full-width checkered line across Studio, Builder, and racing
    Given a course displays Start / Finish on a straight road in Studio, City Builder, or Mode 2 racing
    When the marker is rendered through the single production renderer
    Then it uses the shared semicircular white-and-jade arch
    And its checkered line spans the measured contiguous drivable asphalt width with 10 columns and 2 rows of alternating square checks without painting outside the road or bridging gaps

  Scenario: Keep road-aligned markings across views after a road edit
    Given a custom race-ready city has its Start / Finish on an uncovered straight road
    When the player replaces that road with the same piece turned a quarter turn and the cell remains eligible for Start / Finish
    Then the Start / Finish remains on the same cell and its white-and-jade arch and full-width checkered line align with the new road direction
    When the player races the updated city
    Then the same white-and-jade arch and full-width checkered line are visible at that cell without a floating marker pill

  Scenario: Keep Start / Finish readable beneath a bridge
    Given a race-ready city has its Start / Finish on an uncovered road
    When the player builds a bridge over the road and keeps the cell eligible for Start / Finish
    Then the city stays race-ready and Start / Finish remains identifiable at the same cell in City Builder
    When the player drives a valid close approach beneath the bridge in a race
    Then the white-and-jade arch and full-width checkered line remain recognizable from the chase camera, with the painted line aligned edge-to-edge on the lower road
    And cars can drive beneath the bridge without being obstructed by the marker

  Rule: Each marker identifies a road deck within its cell, and each deck in a cell holds at most one marker

    Scenario Outline: Place a marker on either eligible deck of a crossing
      Given two unmarked road decks in one cell are each eligible for <marker>
      When the player selects either deck and places <marker> in that cell
      Then the marker is recorded on the selected deck and shown at its road height

      Examples:
        | marker             |
        | Start / Finish     |
        | a route checkpoint |
        | a Repair slot      |

    Scenario: Number checkpoints directly above one another by placement order
      Given roads cross at steps 3 and 7 in a city with no route checkpoints
      When the player places a route checkpoint at step 7 and another in the same cell at step 3
      Then the upper checkpoint is number 1 and the lower checkpoint is number 2
      When the player attempts to place a Repair slot on either marked deck in that cell
      Then the placement is rejected and the checkpoints are unchanged

    Scenario: Check an existing marker without a recorded road step
      Given a saved marker omits its road step and its cell has exactly one driving height
      When race readiness is checked
      Then the marker resolves only if the road at that height is eligible for its type

    Scenario: An existing marker without a road step is ambiguous at a crossing
      Given a saved marker omits its road step and the roads in its cell have two distinct driving heights
      And only one of those decks is eligible for the marker type
      When race readiness is checked
      Then the snapshot is rejected because the marker does not identify a deck

  Rule: Start / Finish requires safe starting poses on drivable road for every selectable solo car and every selectable split-screen pairing

    Scenario Outline: Reject a Start / Finish deck that cannot support every car choice
      Given an unmarked deck with drivable road surface
      And the selected deck <limitation>
      When the player attempts to place Start / Finish on that deck
      Then placement is rejected and existing markers are unchanged

      Examples:
        | limitation                                                         |
        | cannot safely fit one selectable car at its solo starting pose     |
        | fits all solo starts but cannot safely fit one split-screen pairing |

  Rule: A route checkpoint requires local usable drivable ground for a car's centre to enter its cell

    Scenario: Reject road coverage that does not support car-centre entry on the selected deck
      Given an unmarked deck has only a sliver of drivable road surface in the cell that does not support car-centre entry
      When the player attempts to place a route checkpoint there
      Then placement is rejected and existing markers are unchanged

    Scenario: Place a checkpoint on a drivable crossing away from the piece anchor
      Given an unmarked cell has usable drivable ground for car-centre entry on a sweeping corner anchored in another cell
      When the player places a route checkpoint in that cell
      Then the checkpoint is recorded in that cell, not at the sweeping corner’s anchor

    Scenario: Place a checkpoint on an isolated straight
      Given an unmarked straight road cell can be entered on usable drivable ground from level lawn
      And neither end of the straight joins a matching road approach
      When the player places a route checkpoint on that straight
      Then the checkpoint is recorded in the cell without requiring a matched approach or a connected road route

  Rule: A Repair slot is eligible on a drivable road cell

    Scenario: Place a Repair slot on a drivable road without parking
      Given an unmarked drivable road cell without parking
      When the player places a Repair slot there
      Then the slot is recorded in that cell

  Rule: A block edit keeps markers that remain eligible on their original decks and removes newly ineligible markers in the same edit

    Scenario: Keep a marker on its original deck when another road is added
      Given a cell has one eligible road deck and a route checkpoint without a recorded road step
      When the player adds a second road deck and the original deck remains eligible
      Then the route checkpoint keeps its number and records its original deck's road step

    Scenario: Erase only the checkpoint on the erased deck
      Given checkpoints 1 and 2 occupy the lower and upper decks of the same crossing, respectively
      When the player erases the lower road
      Then checkpoint 1 is removed with that road
      And the upper checkpoint stays on the upper deck and is now numbered 1

    Scenario: Clear only the marker that loses road support in an edit
      Given two route checkpoints occupy different cells served by one sweeping corner
      When the player makes a valid replacement that leaves usable drivable ground for car-centre entry in checkpoint 2's cell but not in checkpoint 1's cell
      Then the replacement commits together with removal of checkpoint 1
      And checkpoint 2 remains in its original cell and is now numbered 1

    Scenario: Recheck race-readiness after a road edit clears Start / Finish
      Given a race-ready city with Start / Finish on a road that supports solo and split-screen starting poses for all available car choices
      When a valid block edit leaves Start / Finish without that support
      Then the edit commits and removes Start / Finish in the same edit
      And the edited city is not race-ready
```
