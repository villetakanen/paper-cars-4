---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T17:54:03Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T20:44:38Z"
---

# Selection

## Context

A selection is the set of grid cells targeted by the active tool. It defines where an edit applies, independently of how the cells were selected.

## Blueprint

The [Stage](../spec.md) owns Selection. The active tool sets the selection model through the Selection API and receives selection changes and confirmations.

A selection has an anchor cell and a set of cells determined by the model. Mouse and touch supply the anchor. The tool uses the selection and its settings to propose an edit. [Grid](../../grid/spec.md) determines overlap from the piece’s footprint.

## Scenarios

```gherkin
Feature: Selection

  Rule: The tool sets the selection model

    Scenario Outline: Select from an anchor
      Given the active tool has set the <model> model
      When the player <action> cell A
      Then A is the anchor and the selected cells are <cells>
      And the tool receives the selection without changing the city

      Examples:
        | model       | action      | cells                              |
        | single-cell | hovers over | A alone                            |
        | single-cell | taps        | A alone                            |
        | 2×2         | hovers over | a square of four cells including A |
        | 2×2         | taps        | a square of four cells including A |

    Scenario: Rotate a Large Sweeping Corner
      Given the tool uses the 2×2 model with A as the northwest cell
      When the player rotates the bend clockwise by a quarter turn
      Then A remains the anchor and becomes the northeast cell of the selected square

    Scenario: Adjust elevation
      Given a road is selected for placement
      When the player moves to the tool controls and changes elevation
      Then the same cells remain selected and the preview updates in place

    Scenario: Select a blocked location
      Given the tool cannot apply an edit at the selected location
      When the player tries to confirm
      Then the location stays selected and the city is unchanged

  Rule: Confirmation applies to the whole selection

    Scenario: Confirm with the mouse
      Given a valid selection under the pointer
      When the player clicks its anchor
      Then the tool receives one confirmation and the previewed edit is applied once
      When the pointer leaves both the Stage and the active tool controls
      Then the selection and preview clear

    Scenario: Move a touch selection before confirming
      Given the player has tapped A and lifted their finger
      When the player taps a different anchor B
      Then the selection moves to B and the city is unchanged
      When the player taps B again with a valid preview
      Then the tool receives one confirmation for the selection anchored at B
      And the previewed edit is applied once and the selection clears
      When the player taps another cell
      Then a new selection starts without confirming another edit

    Scenario: Drag without confirming
      Given an editing tool is active
      When the player drags across the grid with the mouse or a finger and releases
      Then the tool receives no confirmation and the city is unchanged
      And a finger drag leaves the selection unchanged
```
