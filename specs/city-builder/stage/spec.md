---
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T09:14:55Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-15T09:28:05Z"
---

# Stage

## Context

In [City builder](../spec.md), players need a readable view of the miniature city to inspect streets and place pieces directly on the grid. Presenting the city in a warm autumn miniature scene with subtle outlines and decorative foliage gives the miniature city a cohesive arcade look without a kraft-board base, while keeping the stage strictly as a presentation and targeting surface prevents Three.js rendering and browser input from absorbing headless city state.

## Blueprint

The stage renders the current city layout from [Grid](../grid/spec.md) and marker locations from [Race markers](../race-markers/spec.md), and targets grid placement using the active selection from [Toolbar](../toolbar/spec.md).

- The stage presents the city in a warm autumn miniature city scene with subtle outlines on Kenney models and without a kraft-board base.
- Kenney foliage is rendered as non-interactive, off-grid decorative scene dressing around the city; it is not selectable or editable and does not alter [Grid](../grid/spec.md) state, placement targeting, or city layout data.

### Architecture

- The stage does not own city layout, marker, or persistence state; it reads from and targets the headless domain models.
- The stage supports editing existing cities (such as the starter city or a reloaded city) as well as newly built layouts.

### Constraints

- Vendored CC0 Kenney asset kits (Road Block Kit plus Nature, city, and racing kits) retain each kit's `License.txt`, code provenance metadata (such as [src/city/catalog.ts](../../../src/city/catalog.ts)), and credit in [README.md](../../../README.md).
- The vendored Kenney city and racing kits are staged as available asset kits; stage scenery uses Road Block Kit models for placed streets and Nature foliage for non-interactive scene dressing.

## Scenarios

```gherkin
Feature: Stage

  Scenario: Target grid placement with an active selection
    Given the stage is presenting a city layout
    And a road block piece is selected in the toolbar
    When the player targets an allowed grid location on the stage to place it
    Then the stage requests placement of that piece at the targeted grid location
    And the rendered city reflects the updated grid state

  Scenario: Render warm autumn scenery without changing editable grid placement
    Given the stage is presenting a city layout in the warm autumn miniature scene
    When the player inspects the city and targets an allowed grid location for placement
    Then Kenney models render with subtle outlines, Kenney foliage appears as non-interactive decorative scene dressing, and no kraft-board base is shown
    And decorative foliage does not alter the editable grid or block valid placement targeting
```
