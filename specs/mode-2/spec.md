---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-14T19:03:09Z"
verified: []
---

# Mode 2 racing

## Context

[City Builder](../city-builder/spec.md) supplies the course for a two-player, shared-keyboard race. The selected city must determine what players actually drive and in which order they clear checkpoints. A first playable run establishes this without requiring the cardboard damage and repair loop from the [vision](../../vision.md#mode-2-split-screen-racing).

## Blueprint

- Two players drive distinct cars simultaneously with WASD and the arrow keys. Each has an angled top-down follow camera in a split-screen view of the same city.
- Both cars start on the city's Start / Finish cell. Each player's progress advances only on entering their next required checkpoint; entering a later checkpoint early does not clear it. After clearing every checkpoint in order, the player must enter Start / Finish again to finish. Spawning there is not a finish. The first player to finish wins the run.
- Players choose how to reach each checkpoint. The first playable rule set permits travel across gaps between road tiles rather than only allowing connected street paths. Repair slots are visible but do not repair cars in this slice.

### Architecture

- The receiver accepts a race-ready snapshot of the existing [city definition](../../src/city/markers.ts): city identity, cell size, placed pieces with coordinates and rotations, Start / Finish, ordered route checkpoints, and repair slots. The supplied snapshot is the source for both rendering and race progress. Mode 2 does not reorder its checkpoints, substitute another city, or write to the saved-city library.
- The receiver uses the existing [grid and marker prerequisites](../city-builder/race-markers/spec.md), without adding a connectivity requirement. An unready snapshot does not start a race.
- Driving and progression are headless. Browser input and Three.js presentation consume their state without owning the course or deciding checkpoint order. Leaving a race returns control to its caller without changing the saved city.

## Scenarios

```gherkin
Feature: Mode 2 racing

  Scenario: Run the supplied city instead of a default course
    Given a race-ready city snapshot whose streets and marker locations differ from the starter
    When Mode 2 starts a race on that snapshot
    Then both cars start at the supplied Start / Finish
    And both views present the supplied streets and markers
    And each player must clear the supplied route checkpoint sequence

  Scenario: Enter a later checkpoint early
    Given checkpoint 1 is the next required checkpoint for Player 1
    When Player 1 enters checkpoint 2 first
    Then checkpoint 1 remains the next required checkpoint for Player 1
    And Player 2's progress is unchanged

  Scenario: Complete the run after clearing checkpoints
    Given neither player has finished
    And Player 2 has cleared every route checkpoint in order
    When Player 2 re-enters Start / Finish
    Then Player 2 wins the run
```
