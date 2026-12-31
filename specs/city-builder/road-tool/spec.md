---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T13:24:34Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T13:26:41Z"
---

# Roads toolbar group

## Context

Straight, Corner, Large Sweeping Corner and Launch Ramp share the Roads slot in the City Builder toolbar. Players choose the path of the street with these shapes. Automatic connections let them extend a street or add a branch without rebuilding the adjoining road.

Elevation gives Straight, Corner and Large Sweeping Corner control over the vertical path of the street. Following the terrain suits ordinary streets. Choosing a deck height lets a street cross above another, and a slope connects the raised section to its approaches. The player can build the entire route with the familiar road shapes.

Road placement can affect several pieces and the ground around them. Seeing
the finished road and every substitution before confirmation lets the player
assess the whole route at once.

## Blueprint

Roads is a category in the [Toolbar](../toolbar/spec.md). Each entry selects a City Builder tool that uses [Road placement](../road-placement/spec.md).

Launch Ramp places the dedicated two-tile piece described in [Launch ramps](../../mode-2/jumps/spec.md).

Straight, Corner and Large Sweeping Corner supply rotation and elevation independently to Road placement. Elevation is either terrain-following or an explicit deck. A level deck needs one height. For a slope the tool supplies a lower height, a rise and the uphill exit. Road placement resolves the resulting connections and clearance.

## Scenarios

```gherkin
Feature: Roads toolbar group

  Rule: Each tool lays asphalt along the chosen path

    Scenario: Choose a shape from the Roads toolbar group
      Given the City Builder toolbar is visible
      When the player opens the Roads group
      Then the player can choose Straight, Corner, Large Sweeping Corner or Launch Ramp directly
      And Launch Ramp has its own icon and the accessible name "Launch Ramp"
      And the Build Palette has no separate Launch Ramp entry

    Scenario: Return to Launch Ramp
      Given the player chose Launch Ramp from Roads and then switched to another group
      When the player activates the Roads slot
      Then Launch Ramp is selected again

    Scenario: Aim a launch ramp along an approach
      Given a flat, wide straight road ends facing east with two clear tiles ahead
      When the player previews Launch Ramp and rotates it to meet the road
      Then the preview shows a two-tile ramp with its low end adjoining the road and its open lip facing east
      When the player confirms
      Then the city contains the dedicated Launch Ramp as previewed
      When the player undoes once
      Then both tiles are clear and the original approach is restored
      When the player redoes the edit
      Then the same two-tile Launch Ramp returns with its open lip facing east
      When the player saves and reloads the city
      Then the ramp still meets the approach at its low end and its open lip faces east

    Scenario Outline: Lay asphalt over painted ground
      Given an empty stretch of painted ground that supports <shape>
      And elevation is at its default of following the terrain
      When the player chooses <shape> from Roads, rotates it and places it
      Then the asphalt road covers <area> in the chosen orientation
      And it follows the terrain and preserves the paint beneath it

      Examples:
        | shape                 | area           |
        | Straight              | one tile       |
        | Corner                | one tile       |
        | Large Sweeping Corner | multiple tiles |

  Rule: Elevation can change while the road shape and rotation stay selected

    Scenario Outline: Set a level deck and return to the terrain
      Given <shape> is previewed on level ground at notch 0
      When the player sets its height to notch 4
      Then the same shape and orientation appear at notch 4 above unchanged ground
      When the player restores terrain following
      Then the preview returns to the ground in the same orientation

      Examples:
        | shape                 |
        | Straight              |
        | Corner                |
        | Large Sweeping Corner |

    Scenario: Raise a crossing above a street
      Given a north–south Straight targets an east–west street at notch 0
      When the player sets the Straight to notch 4
      Then the preview shows the new road above the existing street
      When the player confirms
      Then the new road crosses above the unchanged street without forming a junction

  Rule: Straight and Large Sweeping Corner support a rise between exits

    Scenario: Connect a level approach to a bridge
      Given an eastbound approach ends at notch 1 one tile short of a bridge at notch 4
      When the player sets Straight to notch 1 with a rise of 3 towards the east in the gap
      Then the preview meets both roads at their respective heights
      When the player confirms
      Then the approach climbs continuously onto the bridge

    Scenario: Reverse the slope without turning the bend
      Given the preview of a Large Sweeping Corner rises from its west exit at notch 2 to its north exit at notch 4
      When the player chooses west as the uphill exit
      Then the west exit is at notch 4 and the north exit is at notch 2

    Scenario: Adjust the single-tile Corner
      Given Corner is selected
      When the player sets an explicit height
      Then the deck is level and no rise adjustment is available

  Rule: The preview shows the finished road edit under the white selection grid

    The preview uses the finished road materials. It shows the new road,
    changed road ends and junctions, local terrain changes and any displaced
    scenery or markers as they would appear after confirmation. Leaving the
    target without confirming removes its substitutions from view. A violation
    of the grid or road placement rules blocks the entire edit and clears
    the proposed result. The selection still identifies the target.

    Scenario: Preview the second tile of a street
      Given a single east–west straight on empty level ground
      When the player previews another Straight from Roads in line with it on the next tile
      Then the preview shows two road ends facing each other in their finished materials

    Scenario: Preview a crossing and undo it
      Given a level T-junction with its north arm missing
      When the player hovers a north–south Straight from Roads over the empty tile just north of it
      Then the preview shows both the four-way crossing and the new road end in their finished materials
      When the player moves away
      Then the city is unchanged
      When the player returns and clicks the same tile
      Then the city matches the preview
      When the player undoes once
      Then the T-junction returns and the northern tile is empty again

    Scenario: Preview, confirm and undo the full fit of a road
      Given a Large Sweeping Corner can join an existing street with a short adjoining grade
      And the placement needs a local terrain adjustment and displaces a building beyond the anchor
      When the player hovers over the target
      Then the new bend, the graded approach and the changed ground appear under the white grid
      And the displaced building is hidden while the preview is active
      When the player moves away without confirming
      Then the original roads, ground and building return to view and history is unchanged
      When the player returns and confirms the same edit
      Then the bend, approach, terrain adjustment and building removal take effect together
      When the player undoes once
      Then the previous roads, terrain and building are all restored
```
