---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-15T15:05:00Z"
verified: []
---

# Race markers

## Context

In [City builder](../spec.md), race markers turn a collection of streets into an open-city race course with tactical pit stops. Placing markers directly on the [Grid](../grid/spec.md) keeps course metadata aligned with the city layout while staying decoupled from rendering and UI.

## Blueprint

Three marker types can be placed at [Grid](../grid/spec.md) locations:

| Marker type | Role |
| --- | --- |
| Start / Finish checkpoint | Marks the race start and finish line |
| Route checkpoint | Pass-through point cleared in order during Mode 2 racing; racers may take any route between points |
| Repair slot | Designated pit spot where damaged cars can stop and unfold during Mode 2 racing |

- To be race-ready, a city requires a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot.
- Route checkpoints are numbered in placement order. Each new checkpoint is appended to the sequence and gets the next number; existing checkpoints keep their order and numbers. There is no standalone route checkpoint removal or reordering tool. When a road edit clears a checkpoint, the remaining checkpoints keep their relative order and are renumbered consecutively for Mode 2 racing.
- A city has at most one Start / Finish checkpoint; placing a new Start / Finish checkpoint on an unmarked road-block cell replaces the existing Start / Finish checkpoint.
- Every placed race marker occupies a [Grid](../grid/spec.md) cell containing a drivable block. Replacing the block with another drivable block keeps its marker. Erasing the block or replacing it with a non-drivable block clears its marker; race-readiness is evaluated against the edited city.
- A [Grid](../grid/spec.md) cell can hold at most one race marker.

### Constraints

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
    And cell B has no race marker
    When the player places a Start / Finish checkpoint on cell B
    Then cell B holds the Start / Finish checkpoint
    And cell A no longer holds a Start / Finish checkpoint

  Scenario: Reject marker placement on an empty cell
    Given a city has an empty grid cell without a placed road block
    When the player attempts to place a Repair slot on that cell
    Then the placement is rejected

  Scenario: Clear a checkpoint when its road is erased
    Given checkpoints 1 and 2 occupy distinct road cells
    When the player erases the road holding checkpoint 1
    Then its checkpoint is cleared
    And the remaining checkpoint is now numbered 1

  Scenario: Number route checkpoints in placement order
    Given cells A and B have road blocks and no markers
    And the city has no route checkpoints
    When the player places a route checkpoint at B and then another at A
    Then the checkpoint at B is number 1
    And the checkpoint at A is number 2

  Scenario: Author a course with a Start / Finish checkpoint, route checkpoints, and a Repair slot
    Given a city has placed road blocks on the grid
    When the player places a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot on distinct road-block cells
    Then the city records the Start / Finish checkpoint, the ordered route checkpoint sequence, and the Repair slot
```
