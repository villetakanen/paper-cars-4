---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T08:26:18Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T08:30:56Z"
---

# Paint terrain

## Context

Paint terrain groups the ground materials in one toolbar slot, with a separate tool for each material. Painting changes the ground material of a grid cell while preserving its elevation and placed pieces. This lets a verge change from grass to pavement without disturbing the road or its grade.

[City Builder](../spec.md) · [Toolbar](../toolbar/spec.md) · [Terrain editing](../terrain-editing/spec.md) · [Stage](../stage/spec.md) · [Surfaces](../../world/surfaces/spec.md)

## Scenarios

```gherkin
Feature: Paint terrain

  Rule: Each material is a tool in the Paint terrain category

    Scenario: Choose a material
      Given the Builder toolbar first appears
      And the Paint terrain slot shows Pavement
      When the player activates the slot and opens its group
      Then the tools appear in this order, each with a distinct tile icon showing its material
        | Tool     |
        | Pavement |
        | Asphalt  |
        | Rock     |
        | Dirt     |
        | Sand     |
        | Grass    |
      When the player chooses Sand
      Then Sand is active and its icon occupies the Paint terrain slot

    Scenario: Preview and paint a single tile
      Given Sand is active over a grassy slope
      When the player hovers over a tile
      Then the preview shows the sand patch and its boundary with the grass
      And moving away leaves the city unchanged
      When the player returns to the tile and clicks it
      Then only that tile's stored paint changes to Sand
      And the result matches the preview and follows the slope
      And terrain heights, placed pieces and race markers stay unchanged

    Scenario: Restore grass in one stroke
      Given a row of tiles painted Rock, Dirt and Pavement
      When the player drags Grass along the row using the Stage paint stroke
      Then the one-cell-wide stroke restores the row to the default grass
      And neighbouring tiles retain their assigned materials
      When the player undoes the stroke
      Then the original three materials and their contours return together
```
