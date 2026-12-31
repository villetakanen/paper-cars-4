---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-30T21:27:06Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-30T21:29:50Z"
---

# Test Drive

## Context

Test Drive connects [City Builder](../spec.md) to [Free Drive](../../mode-2/free-drive/spec.md).
The open city supplies the landscape and its [Start / Finish marker](../race-markers/spec.md)
determines the car’s starting position and heading. A stretch of asphalt and a
starting point are enough to begin experimenting.

## Blueprint

Builder supplies [Free Drive](../../mode-2/free-drive/spec.md) with a snapshot
of the open city at each launch. Builder retains the editing session while
Free Drive runs.

## Scenarios

```gherkin
Feature: Test Drive

  Rule: Test Drive is independent of race readiness

    Scenario: Drive with only a starting point
      Given the open city's only marker is a valid Start / Finish
      When the player activates DRIVE
      Then Free Drive starts in the open city at the marker’s position and heading

    Scenario: The open city has no usable start
      Given Start / Finish is missing or invalid in the open city
      When the player tries to start Test Drive
      Then the player stays in Builder with the same city open
      And no drive starts and no alternative start is offered

  Rule: Each drive uses the current layout

    Scenario: Try a higher hill
      Given the player drove over a grassy hill in Test Drive and returned to Builder
      When the player raises the hill one notch and activates DRIVE again
      Then the player can drive over the hill at its new height

  Rule: Test Drive preserves the editing session

    Scenario: Resume editing after a drive
      Given the player has made several edits and undone the last one
      And the player has framed the hill in the Builder camera
      When the player takes a Test Drive and exits
      Then Builder shows the same city layout from the same camera position, angle and zoom
      And the undo and redo histories are identical to those before the drive
      And city saves, race records and Playground defaults are unchanged
```
