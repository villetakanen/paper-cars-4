---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T08:38:11Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T09:38:55Z"
---

# Erase

## Context

Erase is the City Builder tool for removing individual blocks from a layout. Players can remove a block regardless of when it was placed, even after reopening a saved city with an empty undo history.

[Toolbar](../toolbar/spec.md) · [Stage targeting and right-click erase](../stage/spec.md) · [Mouse and touch selection](../stage/selection/spec.md) · [City Builder edit history](../spec.md) · [Saved cities and autosave](../saved-cities/spec.md) · [Race marker support](../race-markers/spec.md)

## Scenarios

```gherkin
Feature: Erase

  Scenario: Remove a whole corner from a reopened city
    Given the player has reopened a saved city containing a multi-tile Large Sweeping Corner
    And the city has an empty undo history
    When the player selects Erase and confirms on an occupied tile beyond the corner's anchor
    Then the entire Large Sweeping Corner is removed
    When the player undoes once
    Then the entire corner returns to its original position and rotation

  Scenario: Find Erase on the toolbar
    Given the player opens City Builder
    When the toolbar appears
    Then Erase is the only tool in its group

  Scenario: Select Erase and switch back to another tool
    Given the player is editing a city with Corner active
    When the player selects the button with the accessible name Erase in the vertical toolbar
    Then Erase is the active editing tool
    And its button shows the active state visually and exposes it through aria-pressed
    When the player selects Corner
    Then Corner is the active editing tool
    And the Erase button's visual and accessible states indicate that Erase is inactive

  Scenario Outline: Remove a misplaced road and resume building
    Given the player placed a Straight in the wrong spot and later placed a Corner elsewhere
    And Corner is active and the Build Palette is closed
    When the player selects Erase from the vertical toolbar
    And confirms the Straight on the Stage with <input>
    Then the Straight is removed and the later Corner stays in place
    And the Build Palette remains closed
    When the player selects the remembered Corner from the toolbar
    Then Corner is active again without opening the Roads group

    Examples:
      | input |
      | mouse |
      | touch |

  Scenario: Browse the Build Palette
    Given the player is editing a city
    When the player views the Build Palette
    Then the palette omits Erase
```
