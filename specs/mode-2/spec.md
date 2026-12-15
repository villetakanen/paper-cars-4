---
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T09:14:55Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-15T09:28:05Z"
---

# Mode 2 racing

## Context

[City Builder](../city-builder/spec.md) supplies the course for a two-player, shared-keyboard race. The selected city must determine what players actually drive and in which order they clear checkpoints. A first playable run establishes this without requiring the papercraft damage and repair loop from [Paper Car Mechanics](../../vision.md#paper-car-mechanics).

## Blueprint

- Two players drive distinct cars simultaneously with WASD and the arrow keys in a split-screen view of the same city.
- Each player has an independent high angled top-down follow camera oriented relative to their own car's heading rather than a fixed compass direction:
  - At spawn, each camera initializes behind its own car's starting heading.
  - Through turns, the camera smoothly follows the car's heading along the shortest angular path without spinning a full rotation across angle wraparound.
  - Forward speed adds a modest forward look-ahead that increases with speed and settles back toward the car when stopping.
  - Reversing does not flip the view around.
  - Turning in one player's pane does not reorient the other player's camera.
- Both cars start on the city's Start / Finish cell. Each player's progress advances only on entering their next required checkpoint; entering a later checkpoint early does not clear it. After clearing every checkpoint in order, the player must enter Start / Finish again to finish. Spawning there is not a finish. The first player to finish wins the run.
- Players choose how to reach each checkpoint. The first playable rule set permits travel across gaps between road tiles rather than only allowing connected street paths. Repair slots are visible but do not repair cars in this slice.
- Mode 2 renders the supplied city using the miniature city scenery defined in [Stage](../city-builder/stage/spec.md) and presents its race HUD in a dark translucent shell. Decorative scene dressing does not alter collisions, driving across gaps, or checkpoint and finish rules.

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

  Scenario: Follow a player's heading independently across angle wraparound
    Given a race has started with each camera initialized behind its own car
    When Player 1 turns across the heading wraparound boundary while Player 2 drives straight
    Then Player 1's camera smoothly follows Player 1's new heading without spinning a full rotation
    And Player 2's camera orientation is unchanged

  Scenario: Look ahead at speed and keep orientation in reverse
    Given a race is underway with Player 1 stopped
    When Player 1 accelerates forward
    Then Player 1's camera shifts its aim modestly ahead of the car in proportion to forward speed
    When Player 1 slows to a stop and then reverses
    Then the forward look-ahead settles back toward the car
    And reversing does not flip Player 1's view around

  Scenario: Present Stage scenery and race HUD without altering race rules
    Given a race-ready city snapshot is loaded into Mode 2
    When the race starts and players drive toward their required checkpoints
    Then both views render the miniature city scenery defined in Stage with the race HUD in a dark translucent shell
    And decorative scene dressing does not alter collisions, gap traversal, or checkpoint progression
```
