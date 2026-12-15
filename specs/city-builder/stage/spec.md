---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-15T15:05:00Z"
verified: []
---

# Stage

## Context

In [City builder](../spec.md), players need a readable view of the miniature city to inspect streets and place pieces directly on the grid. Presenting the city in a warm autumn miniature scene with subtle outlines and decorative foliage gives the miniature city a cohesive arcade look without a kraft-board base, while keeping the stage strictly as a presentation and targeting surface prevents Three.js rendering and browser input from absorbing headless city state.

## Blueprint

The stage renders the current city layout from [Grid](../grid/spec.md) and marker locations from [Race markers](../race-markers/spec.md), and targets grid placement using the active selection from [Toolbar](../toolbar/spec.md).

- The stage presents the city in a warm autumn miniature city scene with subtle outlines on Kenney models and without a kraft-board base.
- Off-grid Kenney foliage is non-interactive scene dressing and does not alter grid state or placement targeting. Trees placed from the palette, by contrast, are editable catalog blocks.
- Hovering a targetable cell with a block selected shows a translucent 3D preview snapped to the cell with the active placement rotation. Clicking uses the same cell and orientation, including when replacing an occupied cell.
- Clicking a block with **Erase** selected, or right-clicking a block on an editable stage, requests its removal.

### Architecture

- The stage does not own city layout, marker, or persistence state; it reads from and targets the headless domain models.
- The stage supports editing existing cities (such as the starter city or a reloaded city) as well as newly built layouts.

### Constraints

- Vendored CC0 Kenney asset kits (Road Block Kit plus Nature, city, and racing kits) retain each kit's `License.txt`, code provenance metadata (such as [src/city/catalog.ts](../../../src/city/catalog.ts)), and credit in [README.md](../../../README.md).
- Placed blocks render with the vendored model defined by the grid catalog.

## Scenarios

```gherkin
Feature: Stage

  Scenario: Target grid placement with an active selection
    Given the stage is presenting a city layout
    And a road block piece is selected in the toolbar
    When the player hovers an allowed grid location on the stage
    Then a translucent 3D preview shows the selected piece and its active orientation at that location
    When the player clicks that location
    Then the stage requests placement at the previewed cell and rotation
    And the rendered city reflects the updated grid state

  Scenario: Render warm autumn scenery without changing editable grid placement
    Given the stage is presenting a city layout in the warm autumn miniature scene
    When the player inspects the city and targets an allowed grid location for placement
    Then Kenney models render with subtle outlines, Kenney foliage appears as non-interactive decorative scene dressing, and no kraft-board base is shown
    And decorative foliage does not alter the editable grid or block valid placement targeting
```
