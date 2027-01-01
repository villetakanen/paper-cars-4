---
generated:
  by: openai-codex/gpt-6
  at: "2027-01-01T17:59:48Z"
verified:
  - by: human:ville-takanen
    at: "2027-01-01T19:45:04Z"
---

# Free Drive

## Context

Free Drive is a single-player game mode where the player can drive anywhere in a city, for as long as they like, without competing against a [clock or another driver](../spec.md).

Players can try an unfinished course as soon as they place a valid [Start / Finish marker](../../city-builder/race-markers/spec.md). It gives the car a starting point and direction before the rest of the route is laid out.

[Playground](../../title-screen/spec.md) supplies a bundled Airfield for practising braking, steering and slides in any Garage car with the same Free Drive controls as Builder Test Drive. Its layout uses ordinary Builder roads, [painted terrain](../../city-builder/paint-terrain/spec.md) and [markings](../../city-builder/markings/spec.md).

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

    Scenario Outline: Drive with Start / Finish as the only marker
      Given <origin> supplies a city with a valid Start / Finish marker
      And the city has no route checkpoints or Repair slots
      When the player <action>
      Then Free Drive starts directly with a stationary <car> on the marked road deck at the position and heading determined by Start / Finish
      And the player sees the supplied city in the normal full-screen solo chase view
      And the speed readout shows zero and updates while driving
      And the view offers a visible exit action
      When the player uses the solo keyboard or touch controls
      Then the car responds immediately with its normal handling and vehicle physics, including grip from the surface beneath its tyres
      And normal driving audio, including that car's engine sound, accompanies the drive when sound is enabled

      Examples:
        | origin       | action                              | car                |
        | City Builder | activates DRIVE                     | Rally Car          |
        | Playground   | starts driving from the solo Garage | selected car model |

  Rule: Free Drive begins immediately and has no race progression

    Scenario: Explore a city with race markers
      Given the supplied city has valid race markers
      When the player opens Free Drive
      Then the drive begins without a countdown, race guidance, a timer, opponents, or scoring
      When the player crosses the checkpoints in race order and returns to Start / Finish
      Then the drive continues without a results screen or time limit

    Scenario: Start Playground in the chosen car
      Given the player has chosen any car in the Playground Garage
      When the player activates the action to start Free Drive
      Then the selected model spawns at Airfield's clear Start / Finish position and heading, shared by every car
      And the player can drive immediately without a countdown, race markers, checkpoint guidance, a timer, opponents, scoring or results
      And the player can choose another car by exiting Free Drive and reopening Playground
      And the choice does not change car selections for Time Trial or Split-screen

  Rule: Airfield is a practice layout built from ordinary city edits

    Scenario: Drive around Airfield
      Given the player starts Free Drive on Airfield
      When the player drives from its valid Start / Finish on an ordinary road
      Then the flat painted asphalt practice area has clear approaches from the road and room to extend the city at its edges
      And repeated braking marks cross a driving path and alternating cues trace a slalom
      And four fixed Quarter circle markings form a broad practice circle
      And the practice area has open space to drive donuts
      And the city has no route checkpoints or Repair slots

    Scenario: Reproduce Airfield in Track Builder
      Given the player opens an empty city in Track Builder
      When the player recreates Airfield's terrain, road, markings and Start / Finish using the toolbar tools
      Then the resulting city has the same playable layout and starting pose in Test Drive
      And no step requires using the Build Palette

  Rule: Each drive is a fresh session

    Scenario: Exit and start another drive
      Given the player opens Free Drive from City Builder or Playground
      When the player drives and activates the exit action
      Then the originating view returns and the drive stops updating the chase view and playing driving audio
      And city saves, Time Trial personal bests, and race Garage choices are preserved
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
