---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T07:15:06Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T07:17:26Z"
---

# Road placement

## Context

Players build a route one piece at a time. Matching openings form a continuous road. Separate decks let a second route cross above the first.

[City builder](../spec.md) · [Grid](../grid/spec.md) · [Elevation](../elevation/spec.md)

## Blueprint

The [catalog](../../../src/city/catalog.ts) supplies road geometry and openings. Rotate the road surface, footprint and openings together. A level deck records one height. A graded two-exit road records both endpoint heights and identifies the higher exit.

Measure clearance across the entire overlap of two decks. Four notches separate the road surfaces by 6 m. A 1.2 m slab leaves 4.8 m of clear height below it.

## Scenarios

```gherkin
Feature: Road placement

  Scenario: Rotate a road and its openings together
    Given an expanded road has a north-facing opening
    When the player rotates it 90 degrees clockwise and places it
    Then its footprint turns with it and the opening meets a matching approach to the east

  Scenario: Join a roundabout to its approaches
    Given a roundabout has three or four matching approaches
    When the player places it at any quarter-turn rotation
    Then it forms one piece at the selected anchor
    And each opening meets its approach edge to edge without gaps or overlaps

  Scenario: Retain the uphill direction
    Given a road climbs east from notch 3 to notch 4
    When the player reopens the layout
    Then the west exit is at notch 3 and the east exit is at notch 4

  Scenario: Rebuild a hillside road
    Given a straight road climbs one notch on a hillside
    When the player erases it and places a straight road aligned with the slope
    Then the road follows the same uphill direction and meets the same elevations

  Scenario Outline: Cut a level bend into a hillside
    Given both ends of a <bend> meet level ground at the same height across their full width
    And the ground under the curved road rises above that height and never falls below it
    When the player places the corner
    Then the road stays level between its ends
    And the exposed hillside follows the curved road edge in Builder and racing
    And a car can drive through the bend without hitting the former hillside across the road
    And the road keeps its selected surface and the verge follows the ground paint
    When the player erases the corner
    Then the original hillside and its paint are visible again
    When the player undoes the erase
    Then the same corner and hillside cut return

    Examples:
      | bend                       |
      | Large Sweeping Corner      |
      | Large Open Sweeping Corner |

  Scenario Outline: Cut a graded bend into a hillside
    Given the exits of a <bend> meet the ground at notches 4 and 6 across their respective widths
    And the hillside rises above the graded deck without dipping below it
    When the player places the bend
    Then the road follows the curve from notch 4 to notch 6
    And the hillside is cut back along the sloping road edge
    And a car can drive the bend in either direction without hitting the former hillside

    Examples:
      | bend                       |
      | Large Sweeping Corner      |
      | Large Open Sweeping Corner |

  Scenario Outline: Reject unsuitable ground for a road
    Given the player is placing a road on uneven ground
    When the proposed placement would create <conflict>
    Then the placement is blocked with an explanation
    And the city, markers and history stay unchanged

    Examples:
      | conflict                                     |
      | a road turned across a one-notch incline     |
      | a direct connection across a cliff           |
      | a hillside cut with exits four notches apart |
      | a hillside cut over a dip below road level   |

  Rule: Explicit road decks can be built one piece at a time

    Scenario: Build a bridge approach with matching ramp ends
      Given there is room above the ground for a straight ramp from notch 1 to notch 4
      When the player places the ramp with its high end facing east
      And places a level road at notch 1 to its west and another at notch 4 to its east with aligned openings
      Then both joins meet at the ramp endpoints and form one continuous route

    Scenario: Extend two unfinished decks independently
      Given an unfinished level road at notch 0 ends beside an empty cell
      When the player places an otherwise valid level road at notch 4 in that empty cell with an opposing opening
      Then placement succeeds and the two roads form separate routes
      When the player extends either route through the same cells with matching openings at its own notch
      Then only openings on that route join and the other route keeps its own deck

    Scenario Outline: Check the height gap between opposing openings
      Given an unfinished level road at notch <notch> opens toward an empty neighbouring cell on level ground at notch 0
      When the player places an otherwise valid level road at notch 0 in that cell with its opening facing the unfinished road, using either automatic ground placement or a selected deck
      Then the placement <result>

      Examples:
        | notch | result                                         |
        | 1     | fails with a height mismatch explanation       |
        | 2     | fails with a height mismatch explanation       |
        | 3     | fails with a height mismatch explanation       |
        | 4     | creates a separate route with its own open end |
        | 5     | creates a separate route with its own open end |

    Scenario Outline: Reject an invalid explicit road placement
      Given the proposed edit is made on an explicitly selected road deck
      When the player attempts <edit>
      Then Builder explains the conflict
      And the layout, markers, edit history and saved city stay as they were

      Examples:
        | edit                                                                  |
        | a ramp rising four notches                                            |
        | a ramp on a piece other than a straight or a large bend               |
        | a ramp with an endpoint above notch 20                                |
        | joining a notch 1 ramp exit to an aligned notch 2 road opening        |
        | an adjacent join whose openings are at the same height but misaligned |
        | a road opening blocked by a cliff                                     |
        | placing a road where the terrain would bury it                        |

  Rule: Crossing road surfaces are at least four notches apart across their full overlap

    Scenario Outline: Check clearance between level roads in either placement order
      Given two level roads would cross at notches <lower> and <upper>
      When the player attempts to place them in either order
      Then the placement <result>

      Examples:
        | lower | upper | result                                                 |
        | 0     | 3     | fails with a clearance explanation for the second road |
        | 0     | 4     | keeps both roads                                       |
        | 3     | 6     | fails with a clearance explanation for the second road |
        | 3     | 7     | keeps both roads                                       |

    Scenario Outline: Check the entire overlap with a rotated ramp
      Given a rotated straight ramp rises from notch 3 to notch 4
      And the flat crossing would overlap the ramp where its surface is above notch 3
      When the player attempts to place both roads in either order with the flat crossing at notch <upper>
      Then the placement <result>

      Examples:
        | upper | result                                                 |
        | 7     | fails with a clearance explanation for the second road |
        | 8     | keeps both roads                                       |
```
