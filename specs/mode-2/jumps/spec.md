---
generated:
  by: openai-codex/gpt-6
  at: '2026-12-31T13:24:36Z'
verified:
  - by: human:ville-takanen
    at: "2026-12-31T13:26:41Z"
---

# Launch ramps

## Context

A launch ramp lets builders put a deliberate gap in a race route. The striped curbs identify an open launch lip rather than a connected bridge approach. The lip uses the same loss-of-support rules as other driving surfaces in [Vehicle physics](../vehicle-physics/spec.md); ordinary bumps can also send a car airborne at speed without a launch piece. [Mode 2 racing](../spec.md#scenarios) owns marked-deck entry for checkpoints and Start / Finish in both race modes.

## Scenarios

```gherkin
Feature: Launch ramps

  Scenario: Build a jump across a break in the road
    Given a flat stretch of wide straight road in City Builder
    When the player chooses Launch Ramp from Roads, rotates it to meet the road and places it
    Then the ramp occupies two tiles with the low end facing the approach
    And the high end is an open launch edge, not a road join
    And the ramp stays in place when the city is saved and reopened

  Scenario: Keep race markers off the launch ramp
    Given a launch ramp is in the city
    When the player tries to place a Start / Finish, checkpoint, or Repair slot on it
    Then the ramp does not accept the marker
    And eligible approach or landing roads still accept markers

  Scenario Outline: Clear a gap under power
    Given a race-ready city with a straight run-up to a launch ramp
    And a lower road continues one tile beyond its lip
    When a car drives straight off the lip at speed in <mode>
    Then all four wheels lose support at the open lip
    And the car carries its takeoff momentum over the gap, descends under gravity and lands on the lower road
    And it can drive on after landing

    Examples:
      | mode         |
      | Time Trial   |
      | split-screen |

  Scenario: Try a jump in the default city without changing the race route
    Given the player starts a race on the default Paper Harbor Commons layout
    When they drive east along Market Street and continue past its eastern junction at speed
    Then the launch ramp sends the car over the gap onto the paved runout
    And the original checkpoints remain reachable without taking the jump

  Scenario: Fall short without enough speed
    Given the same gap and a clear surface below it
    When a car rolls slowly off the launch edge
    Then it falls onto the surface it reaches rather than being pulled to the far side
```
