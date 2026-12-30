---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-30T14:45:11Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-30T15:34:42Z"
---

# Free Drive

## Context

Free Drive is a single-player game mode where the player can drive anywhere in a city, for as long as they like, without competing against a [clock or another driver](../spec.md).

Players can try an unfinished course as soon as they place a valid [Start / Finish marker](../../city-builder/race-markers/spec.md). It gives the car a starting point and direction before the rest of the route is laid out.

## Scenarios

```gherkin
Feature: Free Drive

  Rule: Free Drive requires a valid Start / Finish marker

    Scenario Outline: Block entry without a usable start
      Given City Builder or Playground supplies a city where Start / Finish is <condition>
      When the player tries to open Free Drive
      Then no drive starts and no alternative starting point is offered

      Examples:
        | condition |
        | missing   |
        | invalid   |

    Scenario: Drive with Start / Finish as the only marker
      Given City Builder or Playground supplies a city with a valid Start / Finish marker
      And the city has no route checkpoints or Repair slots
      When the player opens Free Drive
      Then the stationary Rally Car appears on the marked road deck at the position and heading determined by Start / Finish
      And the player sees the supplied city in the normal full-screen solo chase view
      And the speed readout shows zero and updates while driving
      And the view offers a visible exit action
      When the player uses the solo keyboard or touch controls
      Then the car responds immediately with normal Rally Car handling and vehicle physics, including grip from the surface beneath its tyres
      And normal driving audio accompanies the drive when sound is enabled

    Scenario: Explore a city with race markers
      Given the supplied city has valid race markers
      When the player opens Free Drive
      Then the drive begins without a countdown, race guidance, a timer, opponents, or scoring
      When the player crosses the checkpoints in race order and returns to Start / Finish
      Then the drive continues without a results screen or time limit

  Rule: Each drive is a fresh session

    Scenario: Exit and start another drive
      Given the player opens Free Drive from City Builder or Playground
      When the player drives and activates the exit action
      Then the originating view returns and the drive stops updating the chase view and playing driving audio
      And city saves, Time Trial personal bests, and Garage choices are preserved
      When the player opens Free Drive again
      Then the car starts stationary at the current Start / Finish position and heading
      And only the new drive's inputs affect the car, with one chase view and one set of driving sounds

  Rule: Racing keeps its own start and finish rules

    Scenario Outline: Race after leaving Free Drive
      Given the player has exited Free Drive on a city with Start / Finish as its only marker
      When the player attempts to start <mode> on that city
      Then no race starts and no other city is substituted
      When the player starts <mode> on a race-ready city
      Then the race begins from its starting grid with the normal countdown
      And driving through the supplied checkpoints in order and returning to Start / Finish completes the race

      Examples:
        | mode         |
        | Time Trial   |
        | Split-screen |
```
