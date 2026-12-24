---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T16:52:36Z"
verified: []
---

# Elevation

## Context

Moving a built tile changes how it meets the surrounding city. Elevation preserves the shape of the tile and the relative heights of contents that can move with it. Roads stay in the layout. Scenery can be removed when it cannot remain compatible after the move. Road exits can form approaches, while the sides of raised roads form cliffs.

[City builder](../spec.md) · [Elevate terrain](../elevate-terrain/spec.md) · [Grid](../grid/spec.md)

## Blueprint

Measure elevation in whole notches from 0 through 20 inclusive. Convert to in-game metres by multiplying by 1.5. The base is 0 m and the highest level is 30 m.

Resolve a move and its immediate neighbours as one edit. Compare the absolute height difference at each border. For a piece spanning multiple tiles, evaluate each border at the tile where it occurs. Only an exit can lead to a road ramp. Distinguish automatic ramps from manually authored slopes so that changing an approach can remove an automatic ramp without flattening a manual one.

A large bend has two exit nodes. Use their elevations to grade the deck along the curve. At each position along the curve, the full width of the road has the same elevation. Recalculate the cut wherever the surrounding terrain intersects the resulting deck.

A roundabout has one exit node per opening, for a total of three or four. Each node records the elevation at its own opening.

The visible surface, placement targets and driving contact use the same [height profile](../../../src/city/profile.ts). Neighbouring terrain meets without gaps, including where a rounded hill meets a cliff.

## Scenarios

```gherkin
Feature: Elevation

  Scenario: Move the ground and contents together
    Given a sloping tile and all its contents can move up one notch
    When the tile rises
    Then all four terrain corners and every piece on the tile rise by one notch
    And the slope and the relative heights of the pieces are preserved

  Scenario: Move a road tile when a prop cannot remain
    Given a road tile can rise with its road and road marker
    And a prop cannot remain compatible with the move
    When the player raises the tile by one notch
    Then the road and marker rise with the ground
    And the prop is removed as part of the same edit
    When the player undoes once
    Then the tile, road, marker and prop return to their previous state

  Scenario Outline: Grade a large bend between its two exits
    Given a large bend has one exit at notch <first>
    When an elevation change puts the other exit at notch <second>
    Then the road through the bend <result>
    And the same rule applies in either driving direction

    Examples:
      | first | second | result                                       |
      | 4     | 4      | stays level at notch 4                       |
      | 4     | 5      | rises one notch along the curve              |
      | 4     | 7      | rises three notches along the curve          |
      | 4     | 2      | descends two notches along the curve         |
      | 4     | 8      | cannot form a continuous ramp across the gap |

  Scenario: Raise an existing hillside bend without changing its grade
    Given a large bend cuts through a hillside with both exits at notch 4
    When the player raises the whole bend by one notch
    Then both exits move to notch 5 and the bend remains level
    And the cut follows the raised deck wherever it still intersects the hillside
    And lower ground outside the exits does not prevent the move

  Scenario: Move a crossing
    Given a tile has roads at notches 0 and 4 and a checkpoint on the upper road
    When the tile rises by one notch
    Then the roads are at notches 1 and 5
    And the checkpoint stays on the upper road and the clearance is unchanged

  Scenario: Preserve a manually authored ramp
    Given a manual ramp runs from notch 2 to notch 4
    When its tile moves down one notch
    Then the ramp runs from notch 1 to notch 3 in the same direction

  Scenario Outline: Resolve an ordinary terrain border
    Given two terrain tiles share an edge away from roads
    When their heights differ by <difference> notches
    Then the border forms <surface> in either direction when edited or reopened
    And mixed corners meet without gaps while preserving the plateau

    Examples:
      | difference | surface         |
      | 0          | a level join    |
      | 1          | a gentle hill   |
      | 2          | a moderate hill |
      | 3          | a steep hill    |
      | 4          | a cliff         |
      | 5          | a cliff         |

  Scenario Outline: Round a hill on otherwise level grass
    Given a flat stretch of grass at notch 0
    When an isolated tile rises to notch <height>
    Then the ground rises gradually from the surrounding grass to a rounded crest in both grid directions
    And the visible surface, placement targets and driving contact follow the same hill
    And the stored tile stays at notch <height>

    Examples:
      | height |
      | 1      |
      | 2      |
      | 3      |

  Scenario: Preserve the cliff beside a graded approach
    Given a plateau stands four or more notches above the surrounding grass
    When the player grades one approach
    Then edges with a remaining difference of four or more notches retain their vertical faces
    And the hill meets the ends of those faces without gaps

  Scenario Outline: Resolve a road exit
    Given a road exit faces an aligned approach with room for a ramp
    When the height difference is <difference> notches
    Then the exit has <result>

    Examples:
      | difference | result                                   |
      | 0          | a level connection                       |
      | 1          | an automatic ramp spanning one notch     |
      | 2          | an automatic ramp spanning two notches   |
      | 3          | an automatic ramp spanning three notches |
      | 4          | a road end at a cliff with no ramp       |
      | 5          | a road end at a cliff with no ramp       |

  Scenario: Leave an open end when a ramp cannot fit
    Given a road exit and its approach differ by one to three notches
    And the adjoining geometry cannot form a ramp
    When the elevation changes
    Then the move succeeds with the road ending at the gap
    And the upper road remains open as a jump

  Scenario: Form a cliff along the side of a road
    Given a road border has no exit
    When the ground across that border differs by one notch or more
    Then a cliff forms along the border and no ramp appears

  Scenario Outline: Match approaches to the actual roundabout exits
    Given a roundabout with <count> exits has an approach at each opening
    When the approaches are graded
    Then each approach uses the height of the exit node it meets
    And no other point along the perimeter acts as an exit

    Examples:
      | count |
      | 3     |
      | 4     |

  Scenario Outline: Adjust connecting roads only at roundabout exits
    Given a roundabout is level with the surrounding ground and its connecting roads
    And each exit has room for a ramp
    When the roundabout road is one notch <position> the surrounding ground
    Then the connecting roads slope <direction> toward the roundabout at its exits
    And at non-exit tiles the road sits <position> the ground with a cliff at the border
    And no approach ramp forms at a non-exit tile

    Examples:
      | position | direction |
      | above    | up        |
      | below    | down      |

  Scenario: Adjust only immediate approaches and restore them when level
    Given a level street at notch 0 runs across five straight road tiles
    When the middle tile rises to notch 1
    Then the middle road stays level at notch 1
    And the two adjacent roads become ramps leading up to it
    And the two outermost roads stay level at notch 0
    When the middle tile returns to notch 0
    Then both automatic ramps return to flat roads

  Scenario Outline: Reject the entire move if any height would exceed the limits
    Given <constraint>
    When the player requests one notch <direction> for the tile
    Then the move is rejected with a height-limit explanation
    And all terrain, contents and approaches remain unchanged

    Examples:
      | constraint                                     | direction |
      | a terrain corner is already at notch 0         | down      |
      | the upper end of a ramp is already at notch 20 | up        |
```
