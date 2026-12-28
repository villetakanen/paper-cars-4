---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-28T11:38:04Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-28T11:42:52Z"
---

# Race markers

## Context

Race markers turn streets built in [City Builder](../spec.md) into an open-city course. Start / Finish marks where the race begins and ends. Route checkpoints set the order of the course while leaving players free to choose their path between them. A Repair slot marks a pit spot.

A marker belongs to a particular road deck, so a course can use both levels of a crossing. The [Race markers toolbar group](../race-marker-tool/spec.md) handles targeting and previews. [Race marker presentation](../stage/race-markers/spec.md) defines the shared artwork.

## Blueprint

A [marker coordinate](../../../src/city/markers.ts) records its integer [Grid](../grid/spec.md) cell and an optional road elevation step. A sloped road is identified by its low endpoint step and its profile determines the surface height in the marked cell. [Saved cities](../saved-cities/spec.md) owns persistence.

Headless eligibility uses placed road geometry, the [Mode 2 starting pose and deck-entry rules](../../mode-2/spec.md#race-progress-and-presentation), and the distinction between road decks and [launch ramps](../../mode-2/jumps/spec.md).

## Scenarios

```gherkin
Feature: Race markers

  Rule: A city is race-ready only with a valid grid and a complete set of eligible markers

    The city needs one Start / Finish, at least one route checkpoint and at least one Repair slot. Every marker must identify an eligible deck in its cell.

    Scenario Outline: Reject an incomplete or ineligible course
      Given the city has a valid grid and <problem>
      When race readiness is checked
      Then the city is not race-ready

      Examples:
        | problem                                                  |
        | no Start / Finish                                        |
        | no route checkpoints                                     |
        | no Repair slots                                          |
        | the required markers plus a marker on an ineligible deck |

  Rule: A marker uses the road in its own cell on the selected deck

    Start / Finish needs safe starting poses as defined by Mode 2. A route checkpoint needs local drivable ground on which a car's centre can enter the marked cell. A Repair slot needs a drivable road deck. Launch ramps are ineligible for every marker type.

    Scenario Outline: Check eligibility on the selected deck
      Given an unmarked target is <target>
      When the player applies <marker> there
      Then the edit is <result>

      Examples:
        | target                                                          | marker           | result   |
        | a deck that fails the Mode 2 starting pose requirements           | Start / Finish   | rejected |
        | a road sliver that cannot support car-centre entry               | Route checkpoint | rejected |
        | an isolated straight that a car can enter across level lawn       | Route checkpoint | accepted |
        | a drivable road deck without parking                             | Repair slot      | accepted |
        | an empty cell                                                    | Repair slot      | rejected |
        | a launch ramp                                                    | Repair slot      | rejected |

    Scenario: Record a checkpoint in the cell it marks
      Given a sweeping corner provides usable drivable ground for car-centre entry in a cell away from its anchor
      When the player places a route checkpoint there
      Then the checkpoint identifies that cell and deck

    Scenario Outline: Resolve a saved marker without a recorded road step
      Given a saved marker omits its road step
      And its cell has <driving_heights>
      When race readiness is checked
      Then the marker <outcome>

      Examples:
        | driving_heights                                         | outcome                                  |
        | a single driving height eligible for the marker type    | resolves to that deck                    |
        | a single driving height ineligible for the marker type  | fails validation                         |
        | two driving heights, one eligible for the marker type   | fails validation because it is ambiguous |

  Rule: Each deck in a cell holds at most one marker and the city holds at most one Start / Finish

    Applying a type to an empty eligible deck places that marker. Applying the same type removes the marker. Applying a different type replaces the marker if the deck is eligible for the new type.

    Each successful marker edit leaves roads intact and forms one undoable edit.

    Scenario Outline: Apply a marker to one deck of a crossing
      Given a crossing has a marker on its lower deck and <occupancy> on its upper deck
      And the upper deck is eligible for a Repair slot
      When the player applies Repair slot to the upper deck
      Then the upper deck <result>
      And the lower deck keeps its marker

      Examples:
        | occupancy          | result                           |
        | no marker          | gains a Repair slot              |
        | a Repair slot      | becomes unmarked                 |
        | a route checkpoint | holds a Repair slot in its place |

    Scenario: Reject an ineligible replacement as a whole
      Given the city has Start / Finish and a Repair slot on separate decks
      And the Repair slot's deck is ineligible for Start / Finish
      When the player applies Start / Finish to the Repair slot's deck
      Then the edit is rejected
      And both markers and undo and redo availability are unchanged

    Scenario Outline: Move the city's only Start / Finish in one reversible edit
      Given Start / Finish is on deck A and eligible deck B <previous_state>
      When the player applies Start / Finish to deck B
      Then only deck B holds Start / Finish and deck A is unmarked
      When the player undoes once
      Then Start / Finish returns to deck A and deck B returns to its former state
      When the player redoes once
      Then only deck B holds Start / Finish and deck A is unmarked

      Examples:
        | previous_state           |
        | is unmarked              |
        | holds a route checkpoint |
        | holds a Repair slot      |

  Rule: Checkpoints are numbered consecutively in placement order

    Each new route checkpoint goes at the end of the sequence, including when it replaces a different marker. Removing a checkpoint closes the gap in numbering and preserves the relative order of those that remain.

    Scenario: Edit two checkpoints in the same cell independently
      Given a crossing with two eligible road decks in a city with no route checkpoints
      When the player places one checkpoint on the upper deck and then one on the lower deck
      Then they are numbered 1 and 2, respectively
      When the player replaces checkpoint 1 with a Repair slot
      Then the lower checkpoint stays on its deck and becomes checkpoint 1
      When the player undoes once
      Then both checkpoints return to their original decks and numbers
      When the player redoes once
      Then the upper deck holds the Repair slot and the lower checkpoint is numbered 1 again

  Rule: A block edit retains markers that remain eligible on their decks and clears newly unsupported markers in the same edit

    Scenario: Keep a marker on its original deck when a crossing is built
      Given a checkpoint without a recorded road step is on the only deck in its cell
      When the player adds a second deck and the original deck remains eligible
      Then the checkpoint retains its number and records the original deck's road step

    Scenario Outline: Clear only the checkpoints that lose support
      Given checkpoints 1 and 2 are on <decks>
      When a valid block edit <change>
      Then checkpoint 1 is removed with that edit
      And checkpoint 2 remains on its original deck in its original cell and is now numbered 1

      Examples:
        | decks                                              | change                                         |
        | the lower and upper decks of a crossing             | erases the lower road                          |
        | distinct cells of a sweeping corner                | replaces the corner and only cell 2 stays eligible |
        | separate road pieces                               | erases the piece that supports checkpoint 1    |

    Scenario: Lose race readiness when a block edit clears Start / Finish
      Given a race-ready city with Start / Finish on an eligible deck
      When a valid block edit leaves Start / Finish ineligible
      Then the edit removes Start / Finish and the city is no longer race-ready

    Scenario: Preserve the course when painting beneath its roads
      Given a race-ready city with Start / Finish, route checkpoints and Repair slots
      When the player changes the ground paint beneath the roads
      Then the city stays race-ready
      And the markers retain their cells, decks and order
```
