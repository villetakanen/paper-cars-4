---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T07:18:37Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-24T07:24:26Z"
---

# Rotate selection

## Context

[City Builder](../spec.md) lets players turn a piece at its selected location
before placing it. [Selection](../stage/selection/spec.md) defines the anchor
and selected cells.

## Scenarios

```gherkin
Feature: Rotate selection

  Scenario: Find the rotation control
    Given the player is editing a city
    When the player targets a valid cell with a piece tool
    Then a Rotate selection icon is visible at the bottom left of the screen
    And the icon is separate from the toolbar

  Scenario Outline: Turn a piece in place before placement
    Given a piece preview is active at anchor cell A
    When the player <action>
    Then the preview and its footprint turn together by 90 degrees <direction> as viewed from above
    And A remains the anchor
    And the city is unchanged until the player confirms placement

    Examples:
      | action                                 | direction        |
      | presses R                              | clockwise        |
      | clicks the Rotate selection icon       | clockwise        |
      | taps the Rotate selection icon         | clockwise        |
      | presses L                              | counterclockwise |
      | Shift-clicks the Rotate selection icon | counterclockwise |

  Rule: The chosen rotation carries over to another anchor or piece tool

    Scenario: Move a turned preview to another anchor
      Given the player has turned a Large Sweeping Corner preview 90 degrees clockwise at anchor cell A
      When the player targets another valid anchor cell B
      Then the preview and its footprint move to B in the same orientation

    Scenario: Keep the chosen rotation when switching piece tools
      Given the player has turned a Corner preview 90 degrees clockwise from its default orientation
      When the player switches to Large Sweeping Corner and targets a valid anchor
      Then the Large Sweeping Corner preview is turned 90 degrees clockwise from its own default orientation
```
