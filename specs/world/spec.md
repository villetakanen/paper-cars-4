---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T08:22:01Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T08:30:56Z"
---

# World

## Context

Players build and drive in the same city. A feature of the landscape should keep its position and identity when the player switches from the overhead view to a chase camera.

[Surfaces](surfaces/spec.md) defines the materials that cover the city and where they meet. [City Builder](../city-builder/spec.md) owns how players edit the city. [Mode 2 racing](../mode-2/spec.md) owns how cars respond to it.

## Scenarios

```gherkin
Feature: World

  Scenario: Recognise the same landscape from the car
    Given a saved city has a wedge of asphalt extending into grass beside a hill
    When the player launches a race from that city and approaches the hill
    Then the wedge reaches the same point on the hill as in City Builder
    And the boundary follows the same contour in both views
```
