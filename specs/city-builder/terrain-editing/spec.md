---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T08:29:35Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T08:30:56Z" # Ground paint and map membership only
  - by: human:ville-takanen
    at: "2026-12-23T07:17:26Z"
---

# Terrain editing

## Context

Players can paint a verge without rebuilding the road or grade an approach while keeping the rest of a plateau intact.

[City builder](../spec.md) · [Paint terrain](../paint-terrain/spec.md) · [Grid](../grid/spec.md) · [Stage](../stage/spec.md)

## Blueprint

Each terrain tile stores its paint and four independent corner heights. Neighbouring tiles can record different heights at the same boundary. A sculpting stroke changes only terrain heights. It preserves paint, placed pieces, rotations, road shapes, deck heights, joins and markers.

## Scenarios

```gherkin
Feature: Terrain editing

  Scenario: Keep both sides of a shared edge
    Given two adjacent tiles have all corners at notch 0
    When the player flattens one tile to notch 4
    Then that tile records four corners at notch 4
    And the other tile retains four corners at notch 0

  Rule: Painting an empty cell adds it to the city map

    Scenario Outline: Extend the map with a single painted cell
      Given an empty cell just beyond the city bounds has no saved terrain tile
      When the player paints that cell with <material>
      Then the city bounds include the painted cell
      And neighbouring cells remain unrecorded if only their visible contours changed
      When the player reopens the saved city
      Then the cell is still part of the map with <material> at its centre

      Examples:
        | material |
        | Pavement |
        | Asphalt  |
        | Rock     |
        | Dirt     |
        | Sand     |
        | Grass    |

  Rule: Paint changes the exposed ground

    Scenario: Start with grass in an unpainted cell
      Given a cell has no ground paint
      When the player views that cell
      Then exposed terrain in that cell is grass

    Scenario Outline: Paint a terrain cell with or without a road
      Given a terrain cell contains <contents>
      When the player applies <paint> to the cell
      Then the exposed terrain uses <paint>
      And the terrain corner heights are unchanged
      And any road keeps its piece, deck height, rotation, surface material, footprint, and joins

      Examples:
        | contents                           | paint    |
        | exposed grass with no placed piece | Pavement |
        | a sloped road over grass           | Pavement |
        | a rotated road over pavement       | Grass    |
        | two stacked road decks             | Pavement |

    Scenario: Keep ground paint when placing and erasing a road
      Given an empty cell and all eight surrounding cells are painted with Pavement
      When the player places a road on that cell
      Then the road covers the pavement within its driving footprint and the surrounding pavement remains
      When the player erases the road
      Then the whole cell shows its existing pavement paint
```
