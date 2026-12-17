---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-17T15:39:50Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-17T16:30:14Z"
---

# Grid

## Context

Grid-snapped placement lets players assemble miniature streets, neighborhoods, and parks in [City builder](../spec.md) using modular Kenney pieces and generated buildings. Keeping grid data and validation headless allows core layout rules to be tested without Three.js or browser UI.

## Blueprint

The grid stores at most one catalog block per cell, without stacking. Each block records its piece, integer grid coordinate, and clockwise quarter-turn rotation. The [catalog](../../../src/city/catalog.ts) defines drivable connections and model bounds for vendored pieces, and identifies the styles for generated building blocks.

Placing on an occupied cell replaces its block in one edit. Erasing removes the block. Each edit also applies the [race marker rules](../race-markers/spec.md) for that cell.

### Constraints

- Existing city layouts (including the preloaded starter city and reloaded cities) remain editable on the grid.
- Grid state and validation are headless and decoupled from Three.js rendering and browser UI.
- Each generated building occupies exactly one editable cell. At every allowed rotation, its ground footprint stays within that cell and supplies the obstacle footprint for existing [Mode 2 driving contact](../../mode-2/spec.md#driving-and-contact). Decorative roof overhangs are not subject to the cell boundary and do not enlarge the contact footprint.

## Scenarios

```gherkin
Feature: Grid

  Scenario: Snap a modular road block to the grid
    Given a city grid is open for editing
    When a Road Block Kit piece is placed at a targeted grid location
    Then the grid records the piece and its active rotation at that grid coordinate

  Scenario: Replace an occupied cell
    Given a road occupies a grid cell
    When the player places a building at that cell with a 90° rotation
    Then the cell contains only the building at 90°

  Scenario: Edit adjacent buildings independently
    Given the player has painted generated buildings on adjacent cells A and B
    When the player replaces the building on A
    Then the replacement occupies exactly one editable cell, A
    And B retains its original building and rotation
    When the player erases the replacement on A
    Then A is empty and B still retains its original building and rotation
```
