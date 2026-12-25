---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T21:44:17Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-25T06:18:36Z" # Scenery painting changes only
---

# Builder race entry

## Context

Players can try a course they have just edited in [City Builder](../spec.md).
Racing the current save gives them the city and checkpoint order they just
built. Returning to the same city lets them continue editing after a run.

[Builder navigation](../navigation/spec.md) · [Saved cities](../saved-cities/spec.md) · [Mode 2 racing](../../mode-2/spec.md)

## Blueprint

Builder selects the open city by its saved identity and validates its current
saved snapshot under [Grid](../grid/spec.md) and [Race markers](../race-markers/spec.md)
before handing it off to Mode 2.

## Scenarios

```gherkin
Feature: Builder race entry

  Rule: Builder races the exact current saved snapshot of the open city

    Scenario Outline: Race the just-saved city without returning to launch
      Given the player is editing <city> in City Builder
      And the player has just placed a road at a chosen rotation, painted pavement beneath it, and added a route checkpoint on it
      And the edits have auto-saved and the city remains race-ready
      When the player opens Race, chooses <mode>, and confirms the required car choices
      Then <mode> starts directly from Builder
      And the race uses the open city's saved identity, terrain heights and paint, scenery paint and its seed, all placed blocks and their rotations, Start / Finish, ordered route checkpoints, and Repair slots
      And the course includes the newly saved road at its chosen rotation, the pavement around it, and the new checkpoint at the end of the sequence

      Examples:
        | city                     | mode         |
        | the starter city         | Time Trial   |
        | the starter city         | Split-screen |
        | a non-starter saved city | Time Trial   |
        | a non-starter saved city | Split-screen |

    Scenario Outline: Explain why the open city cannot be raced
      Given the open city's saved snapshot <condition>
      When the player attempts to start a race from Builder
      Then they remain in Builder and see why the race cannot start
      And no race starts, no other city is selected, and saved cities are unchanged

      Examples:
        | condition                                                                     |
        | is missing a Repair slot                                                      |
        | is unavailable                                                                |
        | has all required markers but Start / Finish cannot support safe starting poses |

  Rule: Returning from car selection or racing goes back to Builder without writing city saves

    Scenario Outline: Reopen the same city in Builder when it is still available
      Given the player entered car selection or racing from City Builder and that city is still available
      When the player <action>
      Then City Builder reopens the same city
      And keyboard focus returns to the Race control
      And the return does not write city saves

      Examples:
        | action                |
        | cancels car selection |
        | leaves the race       |

    Scenario Outline: Return to Builder when the originating city was removed
      Given the player entered car selection or racing from City Builder
      And the originating city was removed from saved cities while Builder was closed
      When the player <action>
      Then the player returns to City Builder
      And Builder explains that the originating city is no longer available
      And the return does not write city saves or recreate the removed city

      Examples:
        | action                |
        | cancels car selection |
        | leaves the race       |
```
