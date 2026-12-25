---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T06:18:36Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-25T06:18:36Z"
---

# Paint scenery

## Context

Scenery painting lets players choose how parts of the city are used. Adjacent cells painted with the same land use form a continuous woodland or industrial area. Each area fits the surrounding streets and ground, so the player can lay out a district one cell at a time without placing its individual objects.

[Woodland](woodland/spec.md) and [Industrial](industrial/spec.md) describe their respective scenery. Scenery uses the [Toolbar](../toolbar/spec.md) and [Selection](../stage/selection/spec.md) conventions. [Road placement](../road-placement/spec.md) and [Terrain editing](../terrain-editing/spec.md) own street and ground edits. [Race markers](../race-markers/spec.md) owns marker placement.

[City Builder](../spec.md) owns edit history, [Saved cities](../saved-cities/spec.md) owns persistence, and [Builder race entry](../race-entry/spec.md) supplies the saved city to racing. [Mode 2 racing](../../mode-2/spec.md) and [Vehicle physics](../../mode-2/vehicle-physics/spec.md) govern vehicle contact.

## Scenarios

```gherkin
Feature: Paint scenery

  Rule: The Scenery category paints one selected cell per confirmation

    Scenario: Choose a scenery tool
      Given the Builder toolbar is visible
      When the player opens the Scenery group
      Then the group offers Woodland, Industrial, and Clear scenery
      When the player chooses Woodland
      Then Woodland is active in the Scenery slot

    Scenario Outline: Change the selected cell's land use
      Given the selected cell has <before>
      And the selected cell is eligible for scenery painting
      When the player targets it with <tool>
      Then the preview shows <after> on that cell and any resulting changes to nearby scenery
      When the player confirms the preview
      Then the city matches the preview
      And the selected cell has <after>
      And distant scenery keeps its prior arrangement
      And other cells keep their land use
      And terrain materials, terrain heights, roads and race markers stay unchanged

      Examples:
        | before               | tool          | after                |
        | no painted scenery   | Woodland      | woodland scenery     |
        | woodland scenery     | Industrial    | industrial scenery   |
        | industrial scenery   | Clear scenery | no painted scenery   |

    Scenario: Browse cells with a scenery tool
      Given a scenery tool is active
      When the player moves the selection across several eligible cells without confirming
      Then only the current cell is selected and its proposed edit is visible
      And the city and edit history are unchanged

    Scenario Outline: Skip a cell occupied by a road
      Given the selected cell is occupied by a road
      When the player targets it with <tool> and attempts to confirm
      Then the road prevents scenery painting and the city and edit history are unchanged

      Examples:
        | tool          |
        | Woodland      |
        | Industrial    |
        | Clear scenery |

  Rule: Painted scenery fits its surroundings as part of the edit that changes them

    Scenario: Extend a painted area
      Given a woodland or industrial area borders an eligible unpainted cell
      When the player previews the same land use on that cell
      Then the scenery on both sides reads as one continuous area across the shared edge
      When the player confirms the edit
      Then the confirmed area has the same layout as the preview

    Scenario: Recover woodland after erasing a road
      Given the player has placed a road through painted Woodland
      When the player erases the road
      Then the underlying Woodland paint remains and trees and clearings return to fit the exposed ground

    Scenario: Keep individual placements when painting and clearing
      Given an individually placed building or prop occupies part of a lot
      When the player paints scenery there
      Then generated objects fit around the existing placement
      When the player applies Clear scenery there
      Then the land use clears and the individual placement remains unchanged

    Scenario: Fit scenery to a new street
      Given a road can be placed through a painted scenery area
      When the player previews the road
      Then the preview shows the street and any changes needed in the nearby scenery
      And the route and its approaches are clear
      When the player confirms the road placement
      Then the street and scenery match the preview
      And distant scenery keeps its prior arrangement
      When the player undoes the road placement once
      Then the street edit and the scenery changes are reversed together

    Scenario: Fit an industrial warehouse to sculpted ground
      Given an industrial warehouse spans several level painted cells
      And the player can safely raise one of those cells by one notch
      When the player previews raising that cell by one notch
      Then the preview shows the raised terrain and an industrial layout that fits it
      And the warehouse's former footprint no longer holds a building spanning the height change
      When the player confirms the terrain edit
      Then the terrain and scenery match the preview
      And the cells keep their existing Industrial land use and terrain materials
      When the player undoes the terrain edit once
      Then the previous terrain heights and scenery arrangement return together

  Rule: The same seed, land use, terrain and roads produce the same painted scenery regardless of edit order

    Scenario Outline: Paint the same area in either order
      Given two copies of a city have the same scenery seed
      When the player paints the same two adjoining cells with <tool> in opposite orders
      Then both cities display the same scenery arrangement

      Examples:
        | tool       |
        | Woodland   |
        | Industrial |

    Scenario: Build the street before or after painting an industrial area
      Given two copies of a city have the same scenery seed and an open level area with room for industrial development
      When the player places a street along the edge of the area and then paints the area Industrial in one city
      And the player paints the same cells Industrial and then places the same street in the other city
      And both cities have identical final terrain
      Then both cities display the same industrial layout and objects

  Rule: Each confirmed scenery edit can be reversed and survives reopening the city

    Scenario: Save and reverse a scenery replacement
      Given the player is editing a saved city with an area of adjacent woodland cells
      When the player changes one woodland cell to industrial
      Then the new land use and its resulting scenery arrangement are saved under the same city identity
      When the player undoes once
      Then the old land use and the previous arrangement return together
      When the player redoes once and reopens the city
      Then the new land use and its resulting arrangement return together

  Rule: Races use the painted scenery of the saved city

    Scenario Outline: Drive through the painted city
      Given a race-ready saved city has painted woodland and industrial areas
      When the player starts <mode> in that city
      Then the painted scenery has the same layout and objects as in Builder
      When a player's car strikes a building, tree or substantial prop
      Then contact with the object changes the car's motion
      When a car drives through small decorative objects on an otherwise clear path
      Then the small decorative objects leave the car's motion unchanged

      Examples:
        | mode         |
        | Time Trial   |
        | split-screen |
```
