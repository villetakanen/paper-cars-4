---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-27T07:12:56Z"
verified: []
---

# Elevation

## Context

Moving a built tile changes how it meets the surrounding city. Elevation preserves the shape of the tile and the relative heights of contents that can move with it. Streets stay driveable across existing joins so players can change their elevation without rebuilding the route. Players can use road placement to build separate decks or leave an opening for a jump. Scenery can be removed when it cannot remain compatible after the move.

[City builder](../spec.md) · [Elevate terrain](../elevate-terrain/spec.md) · [Grid](../grid/spec.md) · [Road placement](../road-placement/spec.md)

## Blueprint

Measure elevation in whole notches from 0 through 20 inclusive. Convert to in-game metres by multiplying by 1.5. The base is 0 m and the highest level is 30 m.

For a piece spanning multiple tiles, evaluate each border at the tile where it occurs. A single road grade spans at most three notches. Automatic grades retain their original level separately from manually authored slopes.

A large bend has two exit nodes. Use their elevations to grade the deck along the curve. At each position along the curve, the full width of the road has the same elevation. Recalculate the cut wherever the surrounding terrain intersects the resulting deck.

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
    And its other exit is at notch <second>
    When the player drives from the first exit to the second
    Then the road <result>
    And the same deck is driveable in reverse

    Examples:
      | first | second | result                                |
      | 4     | 4      | stays level at notch 4                |
      | 4     | 5      | rises one notch along the curve       |
      | 4     | 7      | rises three notches along the curve   |
      | 4     | 2      | descends two notches along the curve  |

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

  Scenario: Form a cliff along the side of a road
    Given a road border has no exit
    When the ground across that border differs by one notch or more
    Then a cliff forms along the border and no ramp appears

  Rule: Whole-tile Rise and Lower preserve existing road joins

    Every pair of road exits joined before a move stays joined across its
    full width and driveable in both directions. Keep the requested tile
    movement and the shapes and orientations of the roads. Grade immediate
    approaches where they can absorb the change and extend the adjustment
    along joined roads as far as needed. Keep compatible roads and terrain
    outside the required adjustment at their original heights.

    Scenario Outline: Grade immediate approaches and restore them when level
      Given a level street at notch 0 runs across five straight road tiles
      When the player uses Rise <height> times on the middle tile
      Then the middle road stays level at notch <height>
      And the two adjacent roads become ramps spanning <height> notches
      And the two outermost roads stay level at notch 0
      When the player lowers the middle tile back to notch 0
      Then both automatic ramps return to level roads

      Examples:
        | height |
        | 1      |
        | 2      |
        | 3      |

    Scenario Outline: Distribute a grade across more than one approach tile
      Given a level street at notch 0 runs across seven straight road tiles
      When the player uses Rise <height> times on the middle tile
      Then the middle road is level at notch <height>
      And every original join remains continuous
      And no ramp spans more than three notches
      And the two outermost roads stay level at notch 0

      Examples:
        | height |
        | 4      |
        | 5      |

    Scenario: Raise the starter corner beside a pedestrian crossing
      Given the starter city's Corner at (3,-3) joins the pedestrian crossing to the west and the straight to the south
      When the player uses Rise on the Corner
      Then the Corner and the pedestrian crossing each rise one notch and stay level
      And the crossing's west approach and the Corner's south approach connect at their new heights
      And the original joins at the far ends of the adjusted approaches stay driveable

    Scenario: Grade both straight approaches to a single-tile Corner
      Given a level single-tile Corner at notch 1 joins a straight road on each side
      And each straight continues into a level street at notch 1
      When the player uses Lower on the Corner
      Then both Corner exits are at notch 0
      And the two adjacent straights slope down to the Corner
      And the far end of each approach still joins its level street at notch 1

    Scenario: Continue an adjustment through consecutive level-only pieces
      Given the adjoining section of a street contains several consecutive pieces that must stay level
      And the street continues to a straight that can absorb the change
      When the player raises or lowers a tile at the start of that section
      Then the level-only pieces shift in the same direction as needed to keep their joins
      And the grade reaches the straight and joins the rest of the street at its original height

    Scenario: Move a road connected to a manually authored approach
      Given a manually authored straight ramp runs from notch 1 to notch 2
      And the level road at its high end is the target of Rise
      And a valid adjustment can keep the ramp and its uphill direction
      When the player raises the level road to notch 3
      Then the ramp joins it at notch 3 and keeps its connection to the lower approach
      And the ramp remains manually authored and slopes uphill toward the raised road

    Scenario: Preserve an existing gap and an open jump exit
      Given a street has an upper exit facing a separate lower road and an open launch ramp exit
      When the player uses Rise or Lower on a road joined to that street
      Then the already-joined exits remain connected
      And the two separate routes remain separate
      And the launch ramp exit remains open

    Scenario Outline: Reject the entire move when the requested translation exceeds the height limits
      Given <constraint>
      When the player requests one notch <direction> for the tile
      Then the move is rejected with a height-limit explanation
      And all terrain, contents and approaches remain unchanged

      Examples:
        | constraint                                     | direction |
        | a terrain corner is already at notch 0         | down      |
        | the upper end of a ramp is already at notch 20 | up        |

    Scenario: Reject a move when no valid adjustment can keep the joins
      Given a requested translation is within the height limits
      And every way to preserve the existing joins would violate a hard constraint such as required road clearance
      When the player attempts the move
      Then Builder explains the blocking constraint
      And the terrain, roads, scenery, markers, saved city and edit history remain unchanged
```
