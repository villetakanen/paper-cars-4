---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T14:15:21Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T14:15:21Z"
---

# Race markers toolbar group

## Context

In [City builder](../spec.md), the Race markers group gives players a way to turn streets into a course directly on the road. Previews let players check which deck and markers an edit affects before confirming. The group follows the shared [Toolbar](../toolbar/spec.md) and [Selection](../stage/selection/spec.md) interactions. [Race markers](../race-markers/spec.md) defines deck eligibility, occupancy and checkpoint order. [Race marker presentation](../stage/race-markers/spec.md) defines the marker artwork.

## Scenarios

```gherkin
Feature: Race markers toolbar group

  Scenario Outline: Choose a race marker tool without using the Build Palette
    Given the vertical City Builder toolbar is visible and the player has not used the Build Palette
    When the player opens the Race markers group
    Then one toolbar slot offers Start / Finish, Route checkpoint and Repair slot
    And each tool's icon resembles its corresponding production marker artwork
    When the player chooses <tool>
    Then <tool> is active without using the Build Palette

    Examples:
      | tool             |
      | Start / Finish   |
      | Route checkpoint |
      | Repair slot      |

  Rule: The tool previews the edit on the selected deck before confirmation

    Scenario Outline: Preview the result of targeting a deck
      Given Repair slot is active and the selected road deck is eligible for it
      And the selected deck <occupancy>
      When the tool assesses the selection
      Then the assessment is Ready and the preview shows <result>
      And the tool leaves any marker on another deck in the same cell in place
      When the player confirms the edit
      Then the city matches the preview

      Examples:
        | occupancy              | result                                             |
        | has no marker          | a new Repair slot on the selected deck             |
        | has a route checkpoint | a Repair slot replacing the selected checkpoint    |
        | has a Repair slot      | removal of the Repair slot from the selected deck  |

    Scenario Outline: Show the next checkpoint number
      Given the city has checkpoints 1 and 2 and Route checkpoint is active
      When the player targets an eligible road deck that <occupancy>
      Then the preview identifies the proposed checkpoint as number 3
      When the player leaves the target without confirming
      Then the preview clears and the city keeps its original markers

      Examples:
        | occupancy              |
        | has no marker          |
        | has a Repair slot      |

    Scenario: Preview relocating Start / Finish
      Given Start / Finish is at A and its tool is active
      When the player targets an eligible unmarked road deck at B
      Then the preview shows Start / Finish at B and its removal at A
      When the player confirms the edit
      Then Start / Finish is at B and absent from A

  Rule: The tool preserves the city when it cannot propose an edit

    Scenario: Require a deck choice at an ambiguous crossing
      Given Route checkpoint is active and the player targets a crossing with two road decks
      When neither deck is selected
      Then the assessment is Incomplete and the tool asks the player to choose a deck
      And there is no proposed marker edit and the city is unchanged
      When the player chooses an eligible unmarked deck
      Then the crossing stays selected and the preview identifies the checkpoint on that deck

    Scenario: Block an invalid replacement
      Given Start / Finish is at A and its tool is active
      And a Repair slot occupies a road deck at B that cannot support safe starting poses
      When the player targets that deck at B
      Then the assessment is Blocked and there is no proposed marker edit
      When the player attempts to confirm
      Then the Repair slot at B, Start / Finish at A and the edit history are unchanged
```
