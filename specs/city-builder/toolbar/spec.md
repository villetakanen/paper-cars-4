---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-17T21:06:41Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-17T21:16:56Z"
---

# Toolbar

## Context

Building a raceable city in [City builder](../spec.md) requires switching between roads, buildings, scenery, and race markers. A docked palette groups those choices while leaving room to work on the 3D city. Searching by name lets builders find a piece without scrolling through every group. The [Gate 0 asset disposition](../../../docs/design-notes/04-art-direction-and-gfx-engineering.md#5-gate-0-asset-disposition-record-approved) defines the approved scenery for the flat kit.

## Blueprint

The build palette is a Material-style side sheet docked beside the [Stage](../stage/spec.md) when space permits. It groups tools under **Roads**, **Buildings**, **Autumn Scenery & Terrain**, and **Race Markers**. It also offers an **Erase** tool for removing placed blocks.

Search filters the catalog pieces and race marker choices in the active category. A choice matches when its display name contains the query, ignoring case. With **All** active, search covers all palette groups.

If no choices match, the palette shows a no-match message. Clearing the query restores the full list for the active category. Changing or clearing the query does not change the active category or selected tool, even if the filter hides the selected tool. Selecting a result uses the normal tool selection and [Stage](../stage/spec.md) placement workflow.

Editing shortcuts do not fire while the search field has focus. The player can move focus from search to the stage using the keyboard.

For block placement, **Rotate** and **R** cycle the active angle clockwise through 0°, 90°, 180°, and 270°. The angle is visible before placement. The shortcut does not take over text entry.

### Architecture

- The toolbar exposes the player's active tool and placement angle to the editing workflow and does not own city state.

## Scenarios

```gherkin
Feature: Toolbar

  Scenario: Wrap the placement angle
    Given a road corner is selected at 270°
    When the player presses R outside a text entry control
    Then the active placement angle is 0°

  Scenario: Find flat road variants by shape and verge
    Given a city is open for editing
    When the player browses the road choices
    Then the tray groups flat Road Block Kit variants by shape and verge family, offering pavement, grass, and no-verge variants where the kit provides them
    And the shape set includes straights, corners including sweeping corners, junctions, crossings, parking pieces, narrow roads, transitions, ends, and open edges
    And the tray offers both the roundabout parts and the assembled roundabout
    And flat dirt roads are identified separately within the road choices
    And the existing covered underpass remains available, without adding elevated road pieces to the kit

  Scenario: Find approved scenery and racing props
    Given a city is open for editing
    When the player browses the tray
    Then it offers the Gate 0-approved Road Block Kit turf, native pine and broadleaf trees, and grey rocks
    And it offers the approved Nature Kit autumn oaks, detailed and fat fall trees, and boulder
    And it offers the approved Racing Kit red and white barriers, pylons, start-light gantry, and covered grandstand as placeable scenery distinct from race markers
    And turf is the only flat terrain choice
    And the existing raised grass and raised sand remain available as raised terrain choices

  Scenario: Switch from a road block to a race marker
    Given a road block piece is selected in the toolbar
    When the player selects the Repair slot marker type
    Then the active placement selection becomes the Repair slot marker

  Scenario Outline: Place a search result and clear the query
    Given <category> is active and contains "<choice>"
    When the player searches for "<query>"
    Then "<choice>" is visible and every visible choice in the category matches "<query>" ignoring case
    When the player selects "<choice>" and clicks a cell eligible for it
    Then "<choice>" is placed at that cell
    When the player clears the query
    Then the full <category> list is visible, <category> is still active, and the selected tool is unchanged by clearing

    Examples:
      | category | query  | choice            |
      | Roads    | CORNER | Urban Road Corner |
      | Markers  | PAIR   | Repair slot       |

  Scenario: Search for and paint a generated building style
    Given a city is open for editing
    When the player opens Buildings
    Then the palette offers named generated building styles instead of suburban house models
    When the player searches for part of a style's display name and selects the matching style
    And rotates it and clicks an eligible cell
    Then the selected style is placed at the displayed rotation
    When the player clears the search
    Then the full Buildings list returns with Buildings and the selected style still active

  Scenario: Keep a selected tool when there are no matches
    Given Roads is active with a road selected and no road display name contains "repair"
    And Markers contains "Repair slot"
    When the player searches for "repair"
    Then the palette shows a no-match message and does not show "Repair slot"
    And Roads and the selected road stay active

  Scenario: Return to editing after typing in search
    Given a road tool is selected at 0 degrees and search has focus
    When the player types "r"
    Then the query contains "r" and the placement angle remains 0 degrees
    When the player moves focus to the stage using the keyboard and presses R
    Then the placement angle is 90 degrees
```
