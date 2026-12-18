---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-18T06:48:12Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-18T06:51:51Z"
---

# Toolbar

## Context

Building a raceable city in [City builder](../spec.md) requires switching between roads, buildings, scenery, and race markers. A slim tray keeps the city in view. Browsing by road shape first lets builders find the street geometry before comparing verge treatments, and searching by name lets them find a piece without scrolling through every group. Rendering the actual pieces makes the tray a reference for how they will look on the city stage. The [Gate 0 asset disposition](../../../docs/design-notes/04-art-direction-and-gfx-engineering.md#5-gate-0-asset-disposition-record-approved) defines the approved scenery for the flat kit.

## Blueprint

- The toolbar exposes the player's active tool and placement angle to the editing workflow and does not own city state. [Stage](../stage/spec.md) owns placement targeting, [Grid](../grid/spec.md) validates block edits, and [Race markers](../race-markers/spec.md) governs marker eligibility.
- Piece thumbnails render the same catalog models or generated building styles as the Stage through its shared [`createGraphicStyle` cel/ink pipeline](../stage/spec.md#blueprint).

## Scenarios

```gherkin
Feature: Toolbar

  Scenario: Show the supported tools in a slim tray
    Given City Builder is open
    When the player looks for editing tools
    Then a slim translucent tray overlays the Stage instead of occupying a permanent side panel
    And it offers Roads, Buildings, Autumn Scenery & Terrain, Race Markers, and All as browsing categories
    And it offers Erase for removing placed blocks and Rotate for turning the active block
    And it shows only supported tools and placeable choices

  Scenario: Recognize a piece from its thumbnail
    Given the tray shows a placeable road, scenery piece, or building style
    When the player compares its thumbnail with the corresponding piece or style on the Stage
    Then the thumbnail shows actual piece geometry or a representative generated building of that style, not a generic icon
    And the model's colours and cel/ink treatment match the Stage for that piece or style

  Scenario Outline: Cycle and display the placement angle before placing a block
    Given a road corner is selected at 0°
    When the player activates <control> four times
    Then the displayed active placement angle advances clockwise to 90°, 180°, 270°, and back to 0°

    Examples:
      | control                        |
      | Rotate                         |
      | R outside a text entry control |

  Scenario: Deselect the active tool with Escape while editing
    Given an editing tool is selected and the Stage is editable
    And no sheet or chooser is open
    When the player presses Escape outside a text entry control
    Then the tool is deselected

  Scenario: Find flat road variants by shape and verge
    Given a city is open for editing
    When the player browses the road choices
    Then the tray groups flat Road Block Kit variants by shape first
    And choosing a shape lets the player choose among its pavement, grass, and no-verge variants where the kit provides them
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

  Scenario: Do not paint by dragging
    Given a building style or other block tool is selected on an editable Stage
    When the player drags across eligible cells without clicking them individually
    Then no blocks are placed or replaced by the drag

  Rule: Search filters by case-insensitive partial display name in the active category without changing the category or active tool

    Editing shortcuts do not fire while the search field has focus.

    Scenario: Search across all categories
      Given All is active
      When the player searches for "a"
      Then matching choices across the palette groups are visible, including Urban Road Corner and Repair slot
      And non-matching choices are excluded

    Scenario Outline: Place a search result and clear the query
      Given <category> is active and contains "<choice>"
      When the player searches for "<query>"
      Then "<choice>" is visible and every visible choice in the category matches "<query>" ignoring case
      When the player selects "<choice>" and clicks a cell eligible for it
      Then "<choice>" is placed at that cell
      When the player clears the query
      Then the full <category> list is visible, <category> is still active, and the selected tool is unchanged by clearing

      Examples:
        | category     | query  | choice            |
        | Roads        | CORNER | Urban Road Corner |
        | Race Markers | PAIR   | Repair slot       |

    Scenario: Search for and paint a generated building style
      Given a city is open for editing
      When the player opens Buildings
      Then the tray offers named generated building styles, not individual generated buildings or suburban house models
      When the player searches for part of a style's display name and selects the matching style
      And rotates it and clicks an eligible cell
      Then the selected style is placed at the displayed rotation
      When the player clicks a second eligible cell
      Then the same style is placed there at the displayed rotation
      When the player clears the search
      Then the full Buildings list returns with Buildings and the selected style still active

    Scenario: Keep a selected tool when there are no matches
      Given Roads is active with a road selected and no road display name contains "repair"
      And Race Markers contains "Repair slot"
      When the player searches for "repair"
      Then the tray shows a no-match message and does not show "Repair slot"
      And Roads and the selected road stay active

    Scenario: Return to editing after typing in search
      Given a road tool is selected at 0 degrees and search has focus
      When the player types "r"
      Then the query contains "r" and no editing shortcut fires, so the placement angle remains 0 degrees
      When the player moves focus to the Stage using the keyboard and presses R
      Then the placement angle is 90 degrees
```
