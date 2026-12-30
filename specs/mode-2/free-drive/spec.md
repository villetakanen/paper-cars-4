---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-30T07:56:07Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-30T08:00:00Z"
---

# Free Drive

## Context

Free Drive is a single-player game mode where the player can drive anywhere in a city, for as long as they like, without competing against a [clock or another driver](../spec.md).

## Scenarios

```gherkin
Feature: Free Drive

  Rule: Free Drive needs a valid starting position and heading

    Scenario: Drive straight onto painted terrain
      Given City Builder or Playground supplies a city with drivable painted terrain and no roads or race markers
      And the city has a valid starting position and heading for the car
      When the player opens Free Drive
      Then the stationary Rally Car appears at that position and heading in the normal full-screen solo chase view of the supplied city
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
      Then the car starts stationary at the newly supplied position and heading
      And only the new drive's inputs affect the car, with one chase view and one set of driving sounds

  Rule: Racing keeps its own start and finish rules

    Scenario Outline: Race after leaving Free Drive
      Given the player has exited Free Drive on a city without race markers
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
