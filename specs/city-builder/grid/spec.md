---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-22T11:03:32Z"
verified: []
---

# Grid

## Context

Grid-snapped placement lets players assemble miniature streets, neighborhoods, and parks in [City builder](../spec.md) using modular Kenney pieces and generated buildings. Keeping grid data and validation headless allows core layout rules to be tested without Three.js or browser UI.

Independent ground paint lets players change the verge and surrounding ground without rebuilding the street. Separate terrain and road heights let a bridge keep a level deck across a valley and let roads cross at different heights in the same cell.

A large bend can carve a path through a hillside. Keeping the original landscape underneath lets players try different routes without having to sculpt the hill again.

Sculpting lets players shape a plateau and grade one approach while preserving cliffs around the rest of the plateau.

## Blueprint

Ordinary single-cell ground placements are recorded by integer cell coordinate, with at most one ordinary ground block per cell. The layout can also represent multiple distinct road decks at the same coordinate. Placements record their piece, grid location, and clockwise quarter-turn rotation. The [catalog](../../../src/city/catalog.ts) defines drivable connections and model bounds for vendored pieces, and identifies the styles for generated building blocks. Expanded kit pieces have occupied ground footprints distinct from model bounds; road surfaces and openings follow the same placement transform as those footprints. The assembled roundabout spans 1.5 × 1.5 grid units and is stored as one piece at an integer grid anchor with a quarter-turn rotation. Its fixed asset-derived offset is part of the piece's rotated placement transform, not a free placement adjustment.

For edits involving only ordinary single-cell blocks, a valid placement targeting an occupied cell replaces its block in one edit, and erasing a targeted block removes it. [Stage](../stage/spec.md) resolves pointer targets; Grid validates and commits the edit. Every committed grid edit applies the [race marker rules](../race-markers/spec.md) to all marked cells it affects.

### Constraints

- One world unit represents 16 metres. An ordinary grid cell measures 16 m × 16 m.
- Existing city layouts (including the preloaded starter city and reloaded cities) remain editable on the grid.
- [Mode 2 surface handling](../../mode-2/spec.md#driving-and-contact) derives drivable ground materials from the city layout, piece definitions, and placement transforms. A placed asphalt or dirt road supplies its road material over its transformed road surface. The five driving surfaces are road (asphalt), pavement, grass, sand, and dirt. Outside the road surface, the cell’s ground paint supplies grass or pavement. Raised scenery remains an obstacle.
- Grid state and validation are headless and decoupled from Three.js rendering and browser UI.
- Terrain tiles record four independent corner heights, including separate values for neighbouring tiles at the same boundary. A flat road deck records one height. A sloped road deck records a low endpoint, a higher endpoint, and the uphill cardinal direction. Terrain corners and road heights use integer steps from 0 through 20 inclusive. One step is 1.5 m. At a crossing with four steps between road surfaces, the upper road is 6 m above the lower road. Its 1.2 m slab leaves 4.8 m of clear height for a large truck, including when the roads are at steps 0 and 4. Placement, rendering and driving share the [surface profile](../../../src/city/profile.ts).
- Each generated building occupies exactly one editable cell. At every allowed rotation, its ground footprint stays within that cell and supplies the obstacle footprint for existing [Mode 2 driving contact](../../mode-2/spec.md#driving-and-contact). Decorative roof overhangs are not subject to the cell boundary and do not enlarge the contact footprint.

## Scenarios

```gherkin
Feature: Grid

  Terrain sculpting changes terrain heights while preserving ground paint, placed
  pieces, road shapes, rotations, deck heights, joins, and race markers.

  Scenario: Snap an ordinary single-cell road block to the grid
    Given a city grid is open for an ordinary single-cell edit
    When an ordinary single-cell road piece is placed at a targeted cell
    Then the grid records the piece and its active rotation at that cell's integer coordinate

  Scenario: Replace an ordinary single-cell road with a building
    Given an ordinary single-cell road occupies the target cell and the edit does not involve an expanded footprint
    When the player places a building at that cell with a 90° rotation
    Then the cell contains only the building at 90°

  Scenario: Place buildings side by side
    Given a generated building occupies a level cell
    And the adjacent level cell is vacant
    When the player places a rotated building in the adjacent cell
    Then each building's ground footprint stays inside its own cell
    And the two ground footprints do not overlap

  Scenario: Edit adjacent buildings independently
    Given generated buildings occupy adjacent cells A and B
    And both edits are ordinary single-cell edits
    When the player replaces the building on A
    Then the replacement occupies exactly one editable cell, A
    And B retains its original building and rotation
    When the player erases the replacement on A
    Then A is empty and B still retains its original building and rotation

  Scenario Outline: Resolve neighbouring heights on either side of a tile
    Given neighbouring terrain tiles differ by <steps> steps along their shared edge
    When the city is opened or edited
    Then the terrain forms <border> in either direction
    And mixed corners meet without gaps while preserving the plateau

    Examples:
      | steps | border            |
      | 0     | a seamless join   |
      | 1     | a gentle hill     |
      | 2     | a moderate hill   |
      | 3     | a steep hill      |
      | 4     | a vertical cliff  |
      | 5     | a vertical cliff  |

  Scenario Outline: Round a hill on otherwise level grass
    Given a flat stretch of grass at step 0
    When the player raises an isolated tile to step <height>
    Then the ground rises gradually from the surrounding grass to a rounded crest in both grid directions
    And the visible surface, placement targets and driving contact follow the same hill
    And the stored tile stays at step <height>

    Examples:
      | height |
      | 1      |
      | 2      |
      | 3      |

  Scenario: Preserve the cliff beside a graded approach
    Given a plateau stands four or more steps above the surrounding grass
    When the player grades one approach with Smooth
    Then edges with a remaining difference of four or more steps retain their vertical faces
    And the hill meets the ends of those faces without gaps

  Scenario: Rebuild a hillside road
    Given a straight road climbs one step on a hillside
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

  Scenario Outline: Keep unsafe edits out of the saved city
    Given the player is editing terrain with hills and cliffs
    When the player attempts <edit>
    Then the Builder explains why the placement is blocked
    And the city, markers and edit history stay unchanged

    Examples:
      | edit                                          |
      | a building on a slope                         |
      | a road turned across a one-step incline       |
      | a direct road connection across a cliff       |
      | a hillside cut with ends at different heights |
      | a hillside cut over a dip below road level    |

  Rule: Ground paint belongs to the terrain cell independently of placed pieces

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
      Given an empty cell is painted with Pavement
      When the player places a road on that cell
      Then the road covers the pavement within its driving footprint and the surrounding pavement remains
      When the player erases the road
      Then the whole cell shows its existing pavement paint

  Rule: Terrain and road decks retain their own heights

    Scenario: Record distinct terrain heights along a shared edge
      Given two terrain tiles share an edge
      When the layout records the first tile's corners at 0 and the second tile's corners at 4
      Then both tiles retain all four of their own corner heights, including the corners on the shared edge

    Scenario: Record two level roads in the same cell
      Given a cell has a level road deck at step 3
      When the layout records a second level road deck at step 7 in that cell
      Then both decks retain their individual heights, pieces, and rotations at the same cell coordinate

    Scenario Outline: Reject a road edit that requires choosing a deck
      Given two drivable decks occupy the targeted cell and automatic ground placement is active
      When the player attempts to <edit> a road there
      Then the edit is rejected and the Builder explains that the cell has multiple road decks
      And both decks, the terrain, the markers, and edit history are unchanged

      Examples:
        | edit    |
        | place   |
        | replace |
        | erase   |

    Scenario: Record the direction and endpoints of a slope
      Given a road deck rises from step 3 to step 4 toward the east
      When the layout is read
      Then the deck has a low endpoint at 3, a high endpoint at 4, and an eastward uphill direction

  Rule: Explicit road decks can be built one piece at a time

    In automatic ground placement and on explicitly selected decks, opposing
    road openings conflict when they are one to three steps apart. At four or
    more steps apart they can remain open ends on independent routes, provided
    the placement meets the other road rules.

    Scenario: Build a bridge approach with matching ramp ends
      Given there is room above the ground for a straight ramp from step 1 to step 4
      When the player places the ramp with its high end facing east
      And places a level road at step 1 to its west and another at step 4 to its east with aligned openings
      Then both joins meet at the ramp endpoints and form one continuous route

    Scenario: Extend two unfinished decks independently
      Given an unfinished level road at step 0 ends beside an empty cell
      When the player places an otherwise valid level road at step 4 in that empty cell with an opposing opening
      Then placement succeeds and the two roads form separate routes
      When the player extends either route through the same cells with matching openings at its own step
      Then only openings on that route join and the other route keeps its own deck

    Scenario Outline: Check the height gap between opposing openings
      Given an unfinished level road at step <step> opens toward an empty neighbouring cell on level ground at step 0
      When the player places an otherwise valid level road at step 0 in that cell with its opening facing the unfinished road, using either automatic ground placement or a selected deck
      Then Builder <result>

      Examples:
        | step | result                                                     |
        | 1    | rejects the placement and explains the height mismatch    |
        | 2    | rejects the placement and explains the height mismatch    |
        | 3    | rejects the placement and explains the height mismatch    |
        | 4    | places the road as a separate route with its own open end  |
        | 5    | places the road as a separate route with its own open end  |

    Scenario Outline: Reject an invalid explicit road placement
      Given the proposed edit is made on an explicitly selected road deck
      When the player attempts <edit>
      Then Builder explains the conflict
      And the layout, markers, edit history and saved city stay as they were

      Examples:
        | edit                                                                  |
        | a ramp rising four steps                                              |
        | a ramp on a non-straight piece                                        |
        | a ramp with an endpoint above step 20                                 |
        | joining a step 1 ramp exit to an aligned step 2 road opening          |
        | an adjacent join whose openings are at the same height but misaligned |
        | a road opening blocked by a cliff                                     |
        | placing a road where the terrain would bury it                        |

  Rule: Crossing road surfaces are at least four steps apart across their full overlap

    Scenario Outline: Check clearance between level roads in either placement order
      Given two level roads would cross at steps <lower> and <upper>
      When the player attempts to place them in either order
      Then Builder <result>

      Examples:
        | lower | upper | result                                               |
        | 0     | 3     | rejects the second road and explains the clearance   |
        | 0     | 4     | keeps both roads                                     |
        | 3     | 6     | rejects the second road and explains the clearance   |
        | 3     | 7     | keeps both roads                                     |

    Scenario Outline: Check the entire overlap with a rotated ramp
      Given a rotated straight ramp rises from step 3 to step 4
      And the flat crossing would overlap the ramp where its surface is above step 3
      When the player attempts to place both roads in either order with the flat crossing at step <upper>
      Then Builder <result>

      Examples:
        | upper | result                                             |
        | 7     | rejects the second road and explains the clearance |
        | 8     | keeps both roads                                   |

  Rule: Terrain sculpting authors only the tiles in the stroke

    Scenario Outline: Change each touched tile by one step
      Given each touched tile can safely move one step in the intended direction
      When the player completes a <tool> stroke that revisits one of those tiles
      Then every corner of each touched tile moves <change> exactly once

      Examples:
        | tool  | change   |
        | Raise | up       |
        | Lower | down     |

    Scenario Outline: Flatten touched tiles to the selected height
      Given a stroke across empty terrain is safe at step <height>
      When the player completes a Flatten stroke at step <height>
      Then all four corners of every touched tile are at step <height>

      Examples:
        | height |
        | 0      |
        | 20     |

    Scenario: Grade one straight approach between fixed endpoints
      Given five tiles lie in a straight strip with the first tile flat at step 0 and the last flat at step 4
      When the player completes a safe Smooth drag from the first tile to the last
      Then the strip has tile heights 0, 1, 2, 3, 4 in drag order
      And the endpoint heights and all stored heights outside the strip are unchanged
      And the surrounding hills and cliffs still follow the shared-edge rules

  Rule: A sculpting stroke must preserve existing placements and routes throughout the affected area

    Scenario Outline: Reject the entire stroke when any part is unsafe
      Given a sculpting stroke includes otherwise safe terrain changes
      When the player releases the stroke and any proposed change <conflict>
      Then Builder explains the conflict
      And all terrain heights and paint, placed pieces, race markers, edit history, and the saved city remain as they were before the stroke

      Examples:
        | conflict                                      |
        | changes ground occupied by a ground road      |
        | changes ground occupied by a building or prop |
        | would bury a road or obstruct a route         |
        | would break a road join                       |
        | would invalidate a placed piece's foundation  |
        | would leave an existing bridge unsupported    |

    Scenario: Sculpt exposed terrain under an existing bridge
      Given the proposed changes beneath an existing bridge leave ground roads, buildings, and props undisturbed
      And bridge supports can refit to the proposed terrain while both routes and their exits stay clear
      When the player completes the sculpting stroke
      Then the new terrain heights take effect and the supports fit that terrain

  Rule: Expanded kit pieces occupy their rotated ground footprint

    Scenario: Align a rotated road opening with an approach
      Given an expanded flat road piece has a north-facing opening before rotation
      When the player places it at 90° clockwise with a matching approach to its east
      Then its drivable surface meets the approach at the now east-facing opening
      And its occupied ground footprint follows the same quarter turn

    Scenario Outline: Join an assembled roundabout to ordinary approaches at each quarter turn
      Given ordinary road approaches match the assembled roundabout's openings at the chosen grid anchor and <rotation> clockwise
      When the player places the assembled roundabout at that anchor and rotation
      Then Grid records one roundabout at that anchor and rotation
      And the road surfaces meet edge to edge at the matching openings with no gap or overlap

      Examples:
        | rotation |
        | 0°       |
        | 90°      |
        | 180°     |
        | 270°     |

    Scenario Outline: Replace the whole roundabout only if the replacement fits
      Given an assembled roundabout is targeted for replacement
      When the player attempts an otherwise valid replacement that <overlap>
      Then <result>

      Examples:
        | overlap                            | result                                                                                 |
        | overlaps no remaining piece       | the replacement takes the place of the whole roundabout and other pieces remain intact |
        | overlaps any remaining piece      | the edit is rejected, leaving all pieces and markers unchanged                         |

    Scenario Outline: Reject actual overlap rather than reserving the enclosing area
      Given a candidate for placement or replacement and a placed piece not targeted for removal
      And at least one of the two has an expanded footprint
      When the player attempts the otherwise valid edit and the candidate's rotated footprint <relation>
      Then <result>

      Examples:
        | relation                                                             | result                                         |
        | intrudes into the placed piece's occupied ground                     | the edit is rejected without changing the city |
        | only abuts the placed piece at a join                                | the edit succeeds and both pieces remain       |
        | fits in empty ground inside the placed piece's bounding rectangle    | the edit succeeds and both pieces remain       |
        | fits in empty ground in cells touched by the placed piece            | the edit succeeds and both pieces remain       |

  Rule: Only the Racing Kit start-light gantry's posts occupy ground

    Scenario Outline: Straddle a road without stacking on occupied ground
      Given a player positions a Racing Kit start-light gantry to straddle an existing road, without targeting any piece for replacement
      When the player attempts the placement with <post_positions>
      Then <result>

      Examples:
        | post_positions                                     | result                                              |
        | both posts on unoccupied ground                    | the gantry is placed and the road remains unchanged |
        | a post overlapping the road's occupied ground      | the edit is rejected and the city remains unchanged |
        | a post overlapping another piece's occupied ground | the edit is rejected and the city remains unchanged |
```
