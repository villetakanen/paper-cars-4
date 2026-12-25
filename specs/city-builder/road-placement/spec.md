---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T21:44:17Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-25T06:18:36Z" # Scenery painting changes only
---

# Road placement

## Context

Players choose where a street runs. Road placement adapts the pieces that meet it so players can extend a dead end or branch off a street without rebuilding it. The target distinguishes replacement from branching. Placing a straight across a street replaces the targeted section. Stopping one tile short and pointing into the street lets the neighbouring section become a junction.

Matching openings form a continuous road. Separate decks let a second route cross above the first. Road placement can clear scenery and fit the ground around a road so the player can lay a route without preparing every lot first.

[City builder](../spec.md) · [Grid](../grid/spec.md) · [Elevation](../elevation/spec.md) · [Roads toolbar group](../road-tool/spec.md) · [Paint scenery](../paint-scenery/spec.md)

## Blueprint

Road placement runs in the headless city model without DOM or Three.js dependencies. Planning leaves the city unchanged.

| Placement | Data |
| --- | --- |
| Input | Current city, road shape, rotation, target cell and height choice (follow terrain or use an explicit deck) |
| Success | One proposed edit containing the placed road, displaced scenery, terrain changes and all changes to neighbouring pieces. Preview and commit use this same edit. |
| Failure | A reason for rejection and no partial edit |

Validate the resulting layout as a whole, including changes to neighbours.

| Check | Constraint |
| --- | --- |
| [Catalogue geometry](../../../src/city/catalog.ts) | Rotate the road surface, footprint and openings together. |
| Deck profile | A level deck stores one height. A graded two-exit road stores both endpoint heights and identifies the higher exit. |
| Clearance | Check the entire overlap of two decks. Four notches separate the surfaces by 6 m, leaving 4.8 m below a 1.2 m slab. |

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

  Rule: Roads can displace scenery and fit local terrain

    Road placement checks the full rotated footprint for conflict. It can fit
    terrain under and immediately around the road, clear its exits and grade
    short adjoining approaches where the resulting layout preserves required
    clearance and keeps connected roads joined. The terrain retains its paint.
    The targeted road can still be
    replaced according to the deck and shape rules below.

    Scenario: Lay a sweeping corner through occupied lots
      Given a Large Sweeping Corner fits the existing roads
      And an individually placed building and prop conflict with the bend on different tiles beyond its anchor
      When the player places the bend
      Then the bend is placed and both conflicting pieces are removed whole
      And nearby individually placed scenery outside the conflict, including scenery in empty space inside the bend's bounding rectangle, stays in place

    Scenario: Fit a road to local ground and an adjoining approach
      Given a proposed road meets the line of an existing street
      And a terrain obstruction and a height mismatch at the join can be resolved by fitting the nearby terrain and grading an adjoining approach
      When the player places the road
      Then the two roads form a continuous driving surface without a terrain obstruction
      And the adjoining approach keeps its connection at the far end
      And terrain outside the local fit keeps its stored heights

    Scenario Outline: Reject unsuitable ground for a road when a safe fit is unavailable
      Given the player is placing a road on uneven ground
      And local terrain fitting and adjoining grades cannot provide a valid fit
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
      And neither exit can be graded to meet the other without violating a road constraint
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
        | a road opening whose cliff obstruction cannot be cleared safely       |
        | a road that local terrain fitting cannot keep clear of the ground      |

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

  Rule: The chosen shape replaces the targeted road on its deck. Only neighbouring tiles can become junctions.

    Scenario: Replace a section of a street
      Given a level east–west street with empty ground to the north and south
      When the player places a north–south Straight on the middle tile of the street
      Then that tile contains a north–south straight with no east or west opening

    Scenario: Build a junction from the adjacent tile
      Given a level east–west street with empty ground to the north and south
      When the player places a north–south Straight just south of its middle tile
      Then the middle tile becomes a T-junction with a new arm to the south
      And the new tile is a road end opening north
      When the player places a north–south Straight just north of the junction
      Then the junction becomes a four-way crossing
      And the new tile is a road end opening south

  Rule: A straight with exactly one connection becomes a regular road end where one fits

    This applies to the straight being placed and to existing straights joined
    by the new shape. The end occupies the same tile and opens toward
    the connection.

    Scenario: Start a street
      Given empty level ground
      When the player places an east–west Straight
      Then both openings remain available and only one tile is occupied

    Scenario: Add the second tile
      Given a single east–west straight on empty level ground
      When the player places a second east–west straight in line beside it
      Then the street occupies exactly two tiles with road ends facing each other
      And one undo restores the original straight and the empty tile

    Scenario: Extend the two-tile street
      Given two road ends facing each other on level ground
      When the player extends the street in line by one tile
      Then the middle tile becomes a straight
      And the two outer tiles are road ends facing inward

    Scenario: Fill the gap between two streets
      Given two level streets in line with one empty tile between them
      And the closed tips of their road ends face the gap
      When the player fills the gap with a Straight along the same line
      Then both ends reopen and all three tiles form a continuous straight

    Scenario: Finish beside a curve
      Given a level street with one empty tile before the closed side of a curve
      When the player extends the street straight into that tile
      Then the new tile is a road end connected back to the street
      And the curve stays unchanged

    Scenario: Keep a ramp where a road end cannot fit
      Given a hillside where an uphill straight fits but a level road end would not
      When the player extends a street one tile uphill into empty ground
      Then the new tile remains a graded straight with its uphill opening free

  Rule: Each exit can join a neighbouring road without changing the course of a curve

    A matching opening connects directly. Where the terrain and deck allow,
    an approach from the side adds an arm to a neighbouring straight or fills
    the missing arm of a T-junction. This applies at both exits of the placed shape.

    Scenario: Start with a bend
      Given empty level ground
      When the player places a Corner
      Then the bend keeps both openings and occupies only its own tile

    Scenario: Join a single straight with a corner
      Given an isolated straight on level ground
      When the player connects a Corner to one opening of the straight
      Then the straight becomes a road end opening toward the corner
      And the corner keeps its bend and its free exit

    Scenario: Connect both exits of a sweeping corner
      Given a level gap between the side of a straight street and the open end of a curve
      When the player fits a Large Sweeping Corner across the gap
      Then the straight street gains a T-junction at the first exit
      And the second exit joins the existing curve without reshaping it

    Scenario: Face the closed side of a curve
      Given a curve on otherwise empty level ground
      When the player places a Corner with one exit facing the closed side of that curve
      Then both curves keep their shape and orientation
      And no extra road tiles appear
```
