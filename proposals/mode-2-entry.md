---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-14T19:03:09Z"
verified: []
---

# Mode 2 entry integration

**Decision record:** the product owner approved the entry flow and the first playable receiver on 2026-12-14. The receiving contract and race rules are now in [Mode 2 racing](../specs/mode-2/spec.md). This proposal records the remaining [issue #5](https://github.com/villetakanen/paper-cars-4/issues/5) integration.

## Context

The [City Builder handoff](../specs/city-builder/spec.md) is complete when the selected city starts a playable race through the normal entry flow. A standalone receiver preview does not supply that integration.

## Blueprint

- The launch view offers **Race starter city** and **Open City Builder**. Both work on a clean profile without creating or saving a city first. The race shortcut uses the current starter entry, including saved edits, rather than reverting to the factory layout if the saved starter is not race-ready.
- City Builder offers **Race this city** for the city currently open, including reopened saved cities. Both actions use the existing readiness check and send the selected city snapshot to Mode 2.
- An unavailable or unready city does not start a race, select another city, or change saved data. The current view explains why entry is unavailable. City Builder remains accessible when the starter cannot race. Leaving a race returns to the view from which it was started.

## Scenarios

```gherkin
Feature: Mode 2 entry integration

  Scenario: Choose racing or editing on a clean profile
    Given the game has no saved city data
    When the player chooses Race starter city
    Then a playable two-player race starts on the preloaded starter city
    And no saved city data is created by starting the race
    When the player leaves the race and chooses Open City Builder
    Then the same starter city opens for editing

  Scenario: Race on the currently open saved city
    Given the player reopened a race-ready saved city whose streets and checkpoint order differ from the starter
    When the player chooses Race this city
    Then Mode 2 runs a race on that city's streets and checkpoint sequence

  Scenario: Keep a draft intact when race entry is unavailable
    Given an open saved city has no repair slot
    When the player attempts to race that city
    Then no race starts and no other city is substituted
    And the city's saved streets and markers are unchanged
```
