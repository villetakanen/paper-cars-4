---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-15T15:05:00Z"
verified: []
---

# Grid

## Context

Grid-snapped placement lets players assemble miniature streets, neighborhoods, and parks in [City builder](../spec.md) using modular Kenney pieces. Keeping grid data and validation headless allows core layout rules to be tested without Three.js or browser UI.

## Blueprint

The grid stores at most one catalog block per cell. Each block records its piece, integer grid coordinate, and clockwise quarter-turn rotation. The [catalog](../../../src/city/catalog.ts) defines drivable connections and model bounds for roads, buildings, and scenery and terrain.

Placing on an occupied cell replaces its block in one edit. Erasing removes the block. Each edit also applies the [race marker rules](../race-markers/spec.md) for that cell.

### Constraints

- Existing city layouts (including the preloaded starter city and reloaded cities) remain editable on the grid.
- Grid state and validation are headless and decoupled from Three.js rendering and browser UI.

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
```
