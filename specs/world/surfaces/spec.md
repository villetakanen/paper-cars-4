---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T08:22:01Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T08:30:56Z"
---

# Surfaces

## Context

A sandy bank or a paved plaza can have a slanted edge even though the city records one material per terrain cell. The visible edge tells players where one surface ends and the next begins.

[World](../spec.md) · [Paint terrain](../../city-builder/paint-terrain/spec.md) · [Mode 2 racing](../../mode-2/spec.md)

## Blueprint

The material catalogue is ordered from highest to lowest priority for competing diagonals.

| Material | Visual identity |
| --- | --- |
| Pavement | Pale architectural stone |
| Asphalt | Deep slate road surfacing |
| Rock | Faceted grey bedrock |
| Dirt | Earthy brown soil |
| Sand | Warm, pale ochre |
| Grass | Green meadow |

Anchor each terrain material at the cell centre using the paint recorded by [Terrain editing](../../city-builder/terrain-editing/spec.md). Derive contours procedurally from the local arrangement of materials. All six use the same geometric rules. The arrangement of straight segments creates the impression of irregularity without random offsets or noise.

Use the same contours to draw exposed terrain and identify its material at a point. Resolve a road on its own deck within its rotated driving footprint. Its material there is Asphalt or Dirt. The terrain beneath it retains its own material.

## Scenarios

```gherkin
Feature: Surfaces

  Rule: A point takes the material of the surface at that location and level

    Scenario: Cross a clipped corner within one cell
      Given an isolated Rock cell in Grass
      When the player follows the ground from its centre through a clipped corner
      Then the material changes from Rock to Grass at the visible edge
      And the change occurs before leaving the cell

    Scenario: Distinguish a bridge from the ground beneath it
      Given an asphalt bridge spans a sandy bank
      When the player views the deck and the ground directly below it
      Then the deck is Asphalt and the bank below is Sand at the same horizontal position

    Scenario: Follow the edge of a rotated road
      Given a rotated dirt road crosses Pavement
      When the player follows the ground from the road centre onto the exposed verge
      Then the material changes from Dirt to Pavement at the road footprint

  Rule: Exposed ground has crisp, continuous boundaries

    Scenario: Paint an isolated patch
      Given a tile with Grass in all eight neighbouring cells
      When the player paints the tile Rock
      Then the rock forms a slightly asymmetric, roughly octagonal patch around the tile centre
      And sharp straight edges separate rock from grass

    Scenario: Give a protruding tile slanted shoulders
      Given a grassy area with a north-south strip of Asphalt
      When the player paints one tile immediately east of the middle of the strip with Asphalt
      Then the exposed ground has this arrangement at the nine tile centres
        | Asphalt | Grass   | Grass |
        | Asphalt | Asphalt | Grass |
        | Asphalt | Grass   | Grass |
      And the asphalt edge slopes out towards the protrusion and back into the strip
      And no tile seams appear inside the asphalt

    Scenario: Meet at a shared junction
      Given Pavement, Sand and Grass meet on a hillside
      When the player repaints the Sand with Dirt
      Then the adjoining contours meet without gaps, overlaps or blurred bands
      And distant boundaries stay unchanged
      When the player reopens the saved city
      Then the same contours appear

    Scenario: Join a diagonal run
      Given a field of Grass
      When the player paints three diagonally consecutive tiles with Dirt
      Then a continuous strip of dirt runs through all three centres
      And the strip has visible width across both shared corners

  Rule: Material priority resolves only competing diagonals

    Scenario Outline: Connect the higher-priority material across a shared corner
      Given four exposed tiles in a two-by-two square
      And one diagonal pair is <higher> and the other is <lower>
      When the player views the shared corner
      Then a continuous strip of <higher> joins its two tiles across the corner
      And the two <lower> patches stay separated at that corner
      And painting the same arrangement in reverse order gives the same result

      Examples:
        | higher   | lower   |
        | Pavement | Asphalt |
        | Asphalt  | Rock    |
        | Rock     | Dirt    |
        | Dirt     | Sand    |
        | Sand     | Grass   |
        | Pavement | Grass   |
```
