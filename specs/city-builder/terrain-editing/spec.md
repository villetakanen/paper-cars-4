---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T16:52:36Z"
verified: []
---

# Terrain editing

## Context

Players can paint a verge without rebuilding the road or grade an approach while keeping the rest of a plateau intact.

[City builder](../spec.md) · [Paint terrain](../paint-terrain/spec.md) · [Grid](../grid/spec.md) · [Elevation](../elevation/spec.md) · [Stage](../stage/spec.md)

## Blueprint

Each terrain tile stores its paint and four independent corner heights. Neighbouring tiles can record different heights at the same boundary. A sculpting stroke resolves its terrain changes and any scenery removals together.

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

  Rule: Sculpting stores height changes only in the touched tiles

    Scenario Outline: Change each touched tile by one notch
      Given each touched tile can safely move one notch in the intended direction
      When the player completes a <tool> stroke that revisits one of those tiles
      Then every corner of each touched tile moves <change> exactly once

      Examples:
        | tool  | change |
        | Raise | up     |
        | Lower | down   |

    Scenario Outline: Flatten touched tiles to the selected height
      Given a stroke across empty terrain is safe at notch <height>
      When the player completes a Flatten stroke at notch <height>
      Then all four corners of every touched tile are at notch <height>

      Examples:
        | height |
        | 0      |
        | 20     |

    Scenario: Grade one straight approach between fixed endpoints
      Given five tiles lie in a straight strip with the first tile flat at notch 0 and the last flat at notch 4
      When the player completes a safe Smooth drag from the first tile to the last
      Then the strip has tile heights 0, 1, 2, 3, 4 in drag order
      And the endpoint heights and all stored heights outside the strip are unchanged
      And the surrounding hills and cliffs still follow the shared-edge rules

  Rule: A stroke preserves roads and can remove incompatible scenery

    Sculpting preserves paint, road shapes, road rotations, deck heights,
    joins and road markers. It removes placed scenery that cannot remain
    compatible with the new terrain.

    Scenario: Shape a slope through an occupied lot
      Given flattening a lot would leave its building's foundation incompatible with the new ground
      And the change keeps nearby roads and their approaches usable
      When the player previews the Flatten stroke
      Then the new ground is shown with the incompatible building removed
      When the player confirms the stroke
      Then the ground changes and the building is removed in the same edit
      And nearby compatible scenery and roads remain
      When the player undoes once
      Then the previous ground and building return together

    Scenario Outline: Reject the entire stroke when any part is unsafe
      Given a sculpting stroke includes otherwise safe terrain changes
      When the player releases the stroke and any proposed change <conflict>
      Then Builder explains the conflict
      And all terrain heights and paint, placed pieces, race markers, edit history, and the saved city remain as they were before the stroke

      Examples:
        | conflict                                      |
        | changes ground occupied by a ground road      |
        | would bury a road or obstruct a route         |
        | would break a road join                       |
        | would leave an existing bridge unsupported    |

    Scenario: Sculpt exposed terrain under an existing bridge
      Given the proposed changes beneath an existing bridge leave ground roads, buildings, and props undisturbed
      And bridge supports can refit to the proposed terrain while both routes and their exits stay clear
      When the player completes the sculpting stroke
      Then the new terrain heights take effect and the supports fit that terrain
```
