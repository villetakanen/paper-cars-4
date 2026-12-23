---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T17:52:44Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T20:44:38Z"
---

# Paint terrain

## Context

Paint terrain groups the ground materials in one toolbar slot, with a separate tool for each material. Painting changes the ground material of a grid cell while preserving its elevation and placed pieces. This lets a verge change from grass to pavement without disturbing the road or its grade.

[City Builder](../spec.md) · [Toolbar](../toolbar/spec.md) · [Terrain editing](../terrain-editing/spec.md) · [Selection](../stage/selection/spec.md) · [Surfaces](../../world/surfaces/spec.md)

## Scenarios

```gherkin
Feature: Paint terrain

  Rule: Each material is a tool in the Paint terrain category

    Scenario: Choose a material
      Given the Builder toolbar first appears
      When the player activates the slot and opens its group
      Then each of the following materials has a distinct tile icon showing its surface
        | Tool     |
        | Pavement |
        | Asphalt  |
        | Rock     |
        | Dirt     |
        | Sand     |
        | Grass    |
      When the player chooses Sand
      Then Sand is active and its icon occupies the Paint terrain slot

  Rule: Each material uses the single-cell selection model

    Scenario: Apply a material to the selected cell
      Given Sand is active and one cell on a grassy slope is selected
      When the tool previews the edit
      Then the preview shows the sand patch and its boundary with the grass
      When the edit is applied
      Then only the selected cell's ground material changes to Sand
      And the result matches the preview and follows the slope
      And terrain heights, placed pieces and race markers stay unchanged
```
