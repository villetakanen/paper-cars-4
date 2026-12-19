---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-19T15:09:01Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-19T15:17:03Z"
---

# Grid

## Context

Grid-snapped placement lets players assemble miniature streets, neighborhoods, and parks in [City builder](../spec.md) using modular Kenney pieces and generated buildings. Keeping grid data and validation headless allows core layout rules to be tested without Three.js or browser UI.

## Blueprint

The grid does not support stacking. Ordinary single-cell blocks are recorded by integer cell coordinate, with at most one such block per cell. Placements record their piece, grid location, and clockwise quarter-turn rotation. The [catalog](../../../src/city/catalog.ts) defines drivable connections and model bounds for vendored pieces, and identifies the styles for generated building blocks. Expanded kit pieces have occupied ground footprints distinct from model bounds; road surfaces and openings follow the same placement transform as those footprints. The assembled roundabout spans 1.5 × 1.5 grid units and is stored as one piece at an integer grid anchor with a quarter-turn rotation. Its fixed asset-derived offset is part of the piece's rotated placement transform, not a free placement adjustment.

For edits involving only ordinary single-cell blocks, a valid placement targeting an occupied cell replaces its block in one edit, and erasing a targeted block removes it. [Stage](../stage/spec.md) resolves pointer targets; Grid validates and commits the edit. Every committed grid edit applies the [race marker rules](../race-markers/spec.md) to all marked cells it affects.

### Constraints

- Existing city layouts (including the preloaded starter city and reloaded cities) remain editable on the grid.
- [Mode 2 surface handling](../../mode-2/spec.md#driving-and-contact) derives drivable ground materials from the existing flat layout, piece definitions, and placement transforms. A placed asphalt or dirt road supplies its road material over its transformed road surface. The five driving surfaces are road (asphalt), pavement, grass, sand, and dirt. Pavement and grass verges retain their material outside the road surface. No new fields are required in existing saved layouts, and raised scenery remains an obstacle.
- Grid state and validation are headless and decoupled from Three.js rendering and browser UI.
- Each generated building occupies exactly one editable cell. At every allowed rotation, its ground footprint stays within that cell and supplies the obstacle footprint for existing [Mode 2 driving contact](../../mode-2/spec.md#driving-and-contact). Decorative roof overhangs are not subject to the cell boundary and do not enlarge the contact footprint.

## Scenarios

```gherkin
Feature: Grid

  Scenario: Snap an ordinary single-cell road block to the grid
    Given a city grid is open for an ordinary single-cell edit
    When an ordinary single-cell Road Block Kit piece is placed at a targeted cell
    Then the grid records the piece and its active rotation at that cell's integer coordinate

  Scenario: Replace an ordinary single-cell road with a building
    Given an ordinary single-cell road occupies the target cell and the edit does not involve an expanded footprint
    When the player places a building at that cell with a 90° rotation
    Then the cell contains only the building at 90°

  Scenario: Edit adjacent buildings independently
    Given generated buildings occupy adjacent cells A and B
    And both edits are ordinary single-cell edits
    When the player replaces the building on A
    Then the replacement occupies exactly one editable cell, A
    And B retains its original building and rotation
    When the player erases the replacement on A
    Then A is empty and B still retains its original building and rotation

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
