---
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-14T12:25:09Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-14T12:52:00.942Z"
---

# Grid

## Context

Grid-snapped placement lets players assemble readable miniature streets, intersections, and shortcuts in [City builder](../spec.md) using modular pieces from Kenney's [Road Block Kit](https://kenney.nl/assets/road-block-kit). Keeping grid data and validation headless allows core layout rules to be tested without Three.js or browser UI.

## Blueprint

The grid stores a city's placed modular road blocks from Kenney's [Road Block Kit](https://kenney.nl/assets/road-block-kit) at snapped grid coordinates and hosts grid locations for [Race markers](../race-markers/spec.md).

### Constraints

- Existing city layouts (including the preloaded starter city and reloaded cities) remain editable on the grid.
- Grid state and validation are headless and decoupled from Three.js rendering and browser UI.

## Scenarios

```gherkin
Feature: Grid

  Scenario: Snap a modular road block to the grid
    Given a city grid is open for editing
    When a Road Block Kit piece is placed at a targeted grid location
    Then the grid records the piece snapped to that grid coordinate
```
