---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T12:59:30Z"
verified: []
---

# Elevate terrain

## Context

Rise and Lower let players move a whole tile without selecting its contents individually. Smooth grades a strip between its endpoints. Flatten sets touched tiles to a chosen height. A preview lets players check the proposed change before committing it.

[City builder](../spec.md) · [Toolbar](../toolbar/spec.md) · [Elevation](../elevation/spec.md)

## Blueprint

The `elevate-terrain` category contains Rise, Lower, Smooth and Flatten with distinct icons. The Toolbar remembers the group's last selection. The legacy panel retains Raise and Lower for sculpting, with no duplicate Smooth or Flatten controls.

Smooth and Flatten use the existing [Stage](../stage/spec.md) stroke previews and [Terrain editing](../terrain-editing/spec.md) rules. Only Flatten shows a target height picker beside the Stage. Switching tools preserves the chosen height.

Only Rise and Lower use the following click rules. They share a pointer handler. The handler pairs a single grid coordinate with a signed change in notches (`rise` = +1, `lower` = −1). Preview and commit use the same tile and direction. The preview is read-only.

For mouse clicks, commit only on release of the primary button over the original tile after a valid press. Once movement exceeds the click tolerance, cancel the pending click for the rest of that gesture. Holding the button starts no repeat timer.

## Scenarios

```gherkin
Feature: Elevate terrain

  Scenario: Return to Flatten
    Given the player chose notch 4 in the Flatten height picker
    When the player selects a tool in another group
    Then the picker disappears
    When the player returns via the Elevate terrain strip button
    Then Flatten is active and the picker beside the Stage shows notch 4

  Scenario Outline: Sculpt with the legacy panel closed
    Given the legacy panel is closed and the player selects <tool> from Elevate terrain
    When the player drags across eligible tiles
    Then the Stage previews the full stroke without changing the city
    When the player releases the valid stroke
    Then the city matches the preview and autosaves
    And one Undo restores the previous city and one Redo reapplies the stroke
    And the legacy panel remains closed

    Examples:
      | tool    |
      | Smooth  |
      | Flatten |

  Scenario: Preview, confirm and undo the full elevation edit
    Given Rise or Lower is active
    When the player hovers over a tile that can move in that direction
    Then the tool highlights the tile and previews the resulting elevation, all adjusted approaches and any changes to nearby terrain, markers and scenery
    When the player moves away without confirming
    Then the original layout returns to view and the city and history are unchanged
    When the player returns and confirms the same move
    Then the city matches the preview
    When the player undoes once
    Then the previous terrain, roads, scenery and markers all return together
    When the player redoes once
    Then the full elevation edit is reapplied

  Scenario: Explain a blocked move
    Given Rise or Lower is active
    When the player hovers over a tile that cannot move in that direction
    Then the tool warns why the move is unavailable
    When the player clicks the blocked tile
    Then the tool submits no edit

  Scenario Outline: Request one notch per click
    Given <tool> is active
    When the player clicks an eligible tile once
    Then the tool requests one notch <direction> for the whole-tile edit defined by Elevation

    Examples:
      | tool  | direction |
      | Rise  | up        |
      | Lower | down      |

  Scenario: Dragging cancels the click
    Given Rise or Lower is active
    When the player presses on a tile, drags across other tiles and releases
    Then the tool submits no edit for any tile, including the first

  Scenario: Holding does not repeat
    Given Rise or Lower is active
    When the player presses and holds the primary mouse button on an eligible tile
    Then the tool submits no edit while the button is held
    When the player releases without dragging
    Then the tool submits exactly one edit
```
