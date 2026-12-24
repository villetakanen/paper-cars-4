---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T16:52:36Z"
verified: []
---

# Selection

## Context

A selection identifies the grid cells the player is targeting with the active
tool. Keeping that location identifiable when an edit is unavailable lets the
player adjust the tool or complete a choice at the same target. The tool's
preview shows what would change, which can include cells beyond the selection.

[Rotate selection](../../rotate-selection/spec.md) defines the piece rotation controls.

## Blueprint

The [Stage](../spec.md) owns Selection. The active tool supplies the selection
model and receives selection changes and confirmations through the Selection
API. It assesses the selection and owns the proposed edit and its preview.
Selection presents the targeted cells and the tool's assessment. The tool
uses the city model for its edit rules, including footprint overlap from
[Grid](../../grid/spec.md).

## Scenarios

```gherkin
Feature: Selection

  Rule: The anchor is the primary tile and the tool's model determines the selected cells

    The player can identify the primary tile whenever a selection exists,
    including among the other selected cells of a multi-cell selection.

    Scenario Outline: Select from an anchor
      Given the active tool has set the <model> model
      And there is no current selection
      When the player <action> cell A
      Then A is identifiable as the primary tile and the selected cells are <cells>
      And the tool receives the selection without changing the city

      Examples:
        | model       | action      | cells                              |
        | single-cell | hovers over | A alone                            |
        | single-cell | taps        | A alone                            |
        | 2×2         | hovers over | a square of four cells including A |
        | 2×2         | taps        | a square of four cells including A |

    Scenario: Rotate a Large Sweeping Corner
      Given the tool uses the 2×2 model with A as the northwest cell
      When the player turns the bend clockwise by a quarter turn using Rotate selection
      Then the selected square turns around A
      And A remains identifiable as the primary tile and becomes the square's northeast cell
      And the tool reassesses the turned selection without changing the city

    Scenario: Adjust elevation
      Given a road is selected for placement
      When the player moves to the tool controls and changes elevation
      Then the same cells and primary tile stay selected
      And the assessment and any edit preview update in place

  Rule: Selection stays identifiable across all tool assessments

    Ready means the tool can apply a proposed change. Blocked means an edit
    rule rejects the proposal. Incomplete means the player must make a choice
    before the tool can proceed. Unchanged means the tool has nothing to edit.

    Scenario Outline: Present the tool's assessment of a selected location
      Given <setup>
      When the player targets the cell
      Then the primary tile and selected cells are identifiable
      And the assessment is <assessment> and the player can tell <meaning>

      Examples:
        | setup                                                                         | assessment | meaning                                        |
        | Straight is active and a road fits on empty ground                             | Ready      | the proposed edit can be confirmed             |
        | a building tool targets the occupied footprint of a road                      | Blocked    | the road prevents the edit                      |
        | a checkpoint tool needs a deck choice at a crossing with two eligible decks    | Incomplete | which choice is needed before confirmation     |
        | Sand is active and the ground already has Sand                                | Unchanged  | the tool would make no change                  |

    Scenario: Keep the same selection when a setting changes eligibility
      Given a Straight targeting A can cross an existing road on a separate deck
      And the selected height provides the required clearance
      When the player lowers the proposed road until it violates the clearance rule
      Then A stays selected and the assessment changes from Ready to Blocked
      And the previous edit preview clears
      When the player restores the height that provides clearance
      Then the assessment returns to Ready and the tool previews the crossing at A
      And the city is unchanged

    Scenario: Complete the deck choice at a crossing
      Given a checkpoint tool reports Incomplete at the selected crossing
      When the player chooses an eligible road deck
      Then the crossing stays selected and the assessment changes to Ready
      And the tool identifies the chosen deck as the checkpoint target
      And both decks stay unmarked until confirmation

    Scenario: Show a road edit that affects a neighbouring cell
      Given a level T-junction is missing its north arm
      And the next two tiles to its north are empty and level with the junction
      When the player targets the first of those tiles with a north–south Straight on the same deck
      Then only the targeted tile is selected and identifiable as the primary tile
      And the tool's preview shows both the new road end and the junction becoming a crossing

  Rule: Confirmation applies the entire previewed edit when the tool is Ready

    Scenario Outline: Keep the target when confirmation is unavailable
      Given the tool assesses the selected location as <assessment>
      When the player tries to confirm
      Then the location stays selected with the same assessment
      And the tool receives no confirmation and the city and edit history are unchanged

      Examples:
        | assessment |
        | Blocked    |
        | Incomplete |
        | Unchanged  |

    Scenario: Confirm with the mouse
      Given the tool is Ready and its edit preview is shown at the selection under the pointer
      When the player clicks its anchor
      Then the tool receives one confirmation for the whole selection
      And the entire previewed edit is applied once, including any previewed changes outside the selected cells
      When the pointer leaves both the Stage and the active tool controls
      Then the selection and preview clear
      And the confirmed city stays visible

    Scenario: Move a touch selection before confirming
      Given the player has tapped A and lifted their finger
      And A remains selected after the lift
      When the player taps a different anchor B
      Then the selection moves to B and the city is unchanged
      When the player taps B again with a Ready assessment and its edit preview shown
      Then the tool receives one confirmation for the selection anchored at B
      And the previewed edit is applied once and the selection clears
      When the player taps another cell
      Then a new selection starts without confirming another edit

    Scenario: Drag without confirming
      Given an editing tool that confirms through click or tap is active
      When the player drags across the grid with the mouse or a finger and releases
      Then the tool receives no confirmation and the city is unchanged
      And a finger drag leaves the selection unchanged
```
