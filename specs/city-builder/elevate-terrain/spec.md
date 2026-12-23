---
generated:
  by: openai-codex/gpt-6.3-astra
  at: "2026-12-23T16:56:36Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T20:44:38Z"
---

# Elevate terrain

## Context

Rise and Lower let players move a whole tile without selecting its contents individually. A preview lets players check the proposed change before committing it.

[City builder](../spec.md) · [Toolbar](../toolbar/spec.md) · [Elevation](../elevation/spec.md)

## Blueprint

The `elevate-terrain` category contains two tools with distinct icons. Both use the same pointer handler. The handler pairs a single grid coordinate with a signed change in notches (`rise` = +1, `lower` = −1). Preview and commit use the same tile and direction. The preview is read-only.

For mouse clicks, commit only on release of the primary button over the original tile after a valid press. Once movement exceeds the click tolerance, cancel the pending click for the rest of that gesture. Holding the button starts no repeat timer.

## Scenarios

```gherkin
Feature: Elevate terrain

  Scenario: Preview a possible move
    Given Rise or Lower is active
    When the player hovers over a tile that can move in that direction
    Then the tool highlights the tile and previews the resulting elevation
    And the tile and its contents remain unchanged until the player clicks

  Scenario: Explain a blocked move
    Given Rise or Lower is active
    When the player hovers over a tile that cannot move in that direction
    Then the tool warns why the move is unavailable
    When the player clicks the blocked tile
    Then the tool submits no edit

  Scenario Outline: Request one notch per click
    Given <tool> is active
    When the player clicks an eligible tile once
    Then the tool requests one notch <direction> for the ground and everything on that tile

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
