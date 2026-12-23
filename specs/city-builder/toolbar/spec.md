---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T08:51:17Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-22T21:31:57Z"
---

# Toolbar

## Context

Building a raceable city in [City builder](../spec.md) requires switching between roads, buildings, scenery, and race markers. A slim tray keeps the city in view. Browsing by road shape helps builders find the street geometry. Separate ground paint tools let them choose the surrounding material, and searching by name helps them find a piece without scrolling through every group. Rendering the actual pieces makes the tray a reference for how they will look on the city stage. The [Gate 0 asset disposition](../../../docs/design-notes/04-art-direction-and-gfx-engineering.md#5-gate-0-asset-disposition-record-approved) defines the approved scenery for the flat kit.

A single vertical strip on the left keeps editing tools within reach while leaving the city in view. Each category takes one slot. Its icon shows the last tool chosen in that category, so players can return to it with one click. Opening the group lets them choose a different tool.

## Blueprint

### Component

`src/toolbar/toolbar.ts` renders a labelled `role="toolbar"` with `aria-orientation="vertical"`. The controls select editing modes, so they use native buttons rather than navigation links. Each category button controls a labelled group of tool buttons. The button exposes its displayed tool through its accessible name, its active state through `aria-pressed`, and its group through `aria-controls` and `aria-expanded`.

### Registration

`src/toolbar/registry.ts` exports an ordered list of categories using the types in `src/toolbar/types.ts`. Each category has a unique ID, a label and a non-empty ordered list of tools. Each tool has a globally unique ID, a label and an icon. The first tool supplies the initial icon for its category.

Register a tool by adding its definition to the category's list. Register a category by adding an entry to the registry. The component builds the strip and groups from those entries without branching on specific tool IDs.

### Selection

The toolbar tracks three values independently for each instance.

| State | Meaning |
| --- | --- |
| `activeTool` | The active tool ID, or `null` when no tool is active |
| `selectedByCategory` | The tool ID displayed in each category's slot |
| `openCategory` | The expanded category ID, or `null` when all groups are closed |

The component reports a selection change through `onSelectTool(tool: ToolId | null): void`. Opening or closing a group leaves the selection unchanged and emits no selection change. Clearing the active tool preserves the remembered choices.

### Build palette

- The toolbar exposes the player's active tool and placement angle to the editing workflow and does not own city state. [Stage](../stage/spec.md) owns placement targeting, [Grid](../grid/spec.md) validates block edits, and [Race markers](../race-markers/spec.md) governs marker eligibility.
- Piece thumbnails render the same catalog models or generated building styles as the Stage through its shared [`createGraphicStyle` cel/ink pipeline](../stage/spec.md#blueprint).

## Scenarios

```gherkin
Feature: Toolbar

  Scenario: Show one slot per category
    Given one category is registered with two tools
    When the toolbar first appears
    Then a single vertical strip on the left shows one button with the first tool's icon
    And the group is closed

  Scenario: Activate the displayed tool in one click
    Given a category's displayed tool is inactive
    When the player clicks its strip button
    Then the displayed tool becomes active
    And the button shows it is active without opening the group

  Scenario: Toggle the active tool's group
    Given the displayed tool is active and its group is closed
    When the player clicks its strip button
    Then the group opens and shows all its tools in registration order
    When the player clicks the same strip button again
    Then the group closes and the same tool remains active

  Scenario: Choose another tool in the group
    Given a group is open with its first tool active
    When the player clicks the second tool's icon in the group
    Then the second tool becomes active
    And its icon replaces the first tool's icon in the same strip slot
    And the group closes

  Scenario: Return to a remembered tool
    Given the player chose the second tool in a category
    And that tool is no longer active
    When the player clicks the category's strip button
    Then the second tool becomes active again without opening the group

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

  Scenario: Find a single road choice for each distinct geometry
    Given a city is open for editing
    When the player browses the road choices
    Then the tray groups flat Road Block Kit choices by shape
    And choices that differ only by their original verge treatment appear as a single road choice
    And the shape set includes straights, corners including sweeping corners, junctions, crossings, parking pieces, narrow roads, transitions, ends, and open edges
    And the tray offers both the roundabout parts and the assembled roundabout
    And flat dirt roads are identified separately within the road choices
    And the existing covered underpass remains available, without adding elevated road pieces to the kit

  Scenario: Find approved scenery and racing props
    Given a city is open for editing
    When the player browses the tray
    Then it offers the Gate 0-approved Road Block Kit native pine and broadleaf trees and grey rocks
    And it offers the approved Nature Kit autumn oaks, detailed and fat fall trees, and boulder
    And it offers the approved Racing Kit red and white barriers, pylons, start-light gantry, and covered grandstand as placeable scenery distinct from race markers
    And the existing raised grass and raised sand remain available as raised terrain choices

  Scenario: Choose a ground material on the left toolbar
    Given a city is open for editing
    When the player selects a [Paint terrain](../paint-terrain/spec.md) tool
    Then the rotation control is disabled and the rotation readout is hidden

  Scenario: Select a terrain sculpting tool
    Given a city is open for editing
    When the player browses Autumn Scenery & Terrain
    Then Raise, Lower, Flatten, and Smooth are available
    When the player selects a sculpting tool
    Then the player can see the grid square dimensions and height per step in metres
    When the player selects Flatten
    Then a height picker offers every whole step from 0 through 20 inclusive
    And each choice shows its target height in metres alongside the step number

  Scenario: Choose automatic ground placement or a fixed road step
    Given the city is open in Builder
    When the player opens the road height picker
    Then automatic ground placement is available and starts selected on opening Builder
    And the picker offers explicit whole steps from 0 through 20 with their heights in metres
    When the player adjusts an explicit road step using the step controls
    Then the active step changes by the chosen increment of ±1 or ±4 within the allowed range

  Scenario Outline: Choose a grade for a straight road
    Given a straight road is selected at explicit step <start>
    When the player views the grade thumbnails
    Then Flat and ramps rising one, two or three steps are offered
    And choices whose upper endpoint would exceed step 20 are disabled
    When the player selects <grade>
    Then the toolbar displays exit step <exit>

    Examples:
      | start | grade               | exit |
      | 3     | Flat                | 3    |
      | 3     | rise of one step    | 4    |
      | 3     | rise of two steps   | 5    |
      | 17    | rise of three steps | 20   |
      | 20    | Flat                | 20   |

  Scenario: Switch from a road block to a race marker
    Given a road block piece is selected in the toolbar
    When the player selects the Repair slot marker type
    Then the active placement selection becomes the Repair slot marker

  Rule: Undo and Redo controls reflect the open city's edit history

    Scenario: Show compact history controls
      Given a city is open for editing
      When the player views the editing controls
      Then compact Undo and Redo controls are visible
      And each control is disabled whenever its corresponding history is empty

    Scenario Outline: Invoke edit history from the controls or keyboard
      Given the relevant edit is available and the city is open for editing
      And no sheet or chooser is open and focus is outside editable fields
      When the player uses <input>
      Then City Builder <result>

      Examples:
        | input                                | result                         |
        | Undo control                         | undoes the latest edit         |
        | Cmd+Z or Ctrl+Z                      | undoes the latest edit         |
        | Redo control                         | redoes the last undone edit    |
        | Cmd+Shift+Z or Ctrl+Shift+Z or Ctrl+Y | redoes the last undone edit    |

    Scenario Outline: Leave history shortcuts to the focused editable field
      Given edit history is available and <field> has focus
      When the player presses a keyboard shortcut for Undo or Redo
      Then City Builder leaves the keystroke to the field and the city stays unchanged

      Examples:
        | field                       |
        | the palette search field    |
        | the new-city name field     |
        | another editable text field |

  Rule: Search filters by case-insensitive partial display name in the active category without changing the category or active tool

    Editing shortcuts do not fire while the search field has focus.

    Scenario: Search across all categories
      Given All is active
      When the player searches for "a"
      Then matching choices across the palette groups are visible, including Road Corner and Repair slot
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
        | Roads        | CORNER | Road Corner       |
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
