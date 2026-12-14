---
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-14T12:25:09Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-14T12:52:00.942Z"
---

# Stage

## Context

In [City builder](../spec.md), players need a readable tabletop view of the miniature city to inspect streets and place pieces directly on the grid. Keeping the stage strictly as a presentation and targeting surface prevents Three.js rendering and browser input from absorbing headless city state.

## Blueprint

The stage renders the current city layout from [Grid](../grid/spec.md) and marker locations from [Race markers](../race-markers/spec.md), and targets grid placement using the active selection from [Toolbar](../toolbar/spec.md).

### Architecture

- The stage does not own city layout, marker, or persistence state; it reads from and targets the headless domain models.
- The stage supports editing existing cities (such as the starter city or a reloaded city) as well as newly built layouts.

## Scenarios

```gherkin
Feature: Stage

  Scenario: Target grid placement with an active selection
    Given the stage is presenting a city layout
    And a road block piece is selected in the toolbar
    When the player targets an allowed grid location on the stage to place it
    Then the stage requests placement of that piece at the targeted grid location
    And the rendered city reflects the updated grid state
```
