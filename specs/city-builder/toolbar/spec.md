---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-15T15:05:00Z"
verified: []
---

# Toolbar

## Context

Building a raceable city in [City builder](../spec.md) requires switching between roads, buildings, scenery, and race markers. A docked palette groups those choices while leaving room to work on the 3D city.

## Blueprint

The build palette is a Material-style side sheet docked beside the [Stage](../stage/spec.md) when space permits. It groups tools under **Roads**, **Buildings**, **Autumn Scenery & Terrain**, and **Race Markers**. It also offers an **Erase** tool for removing placed blocks.

For block placement, **Rotate** and **R** cycle the active angle clockwise through 0°, 90°, 180°, and 270°. The angle is visible before placement. The shortcut does not take over text entry.

### Architecture

- The toolbar exposes the player's active tool and placement angle to the editing workflow and does not own city state.

## Scenarios

```gherkin
Feature: Toolbar

  Scenario: Wrap the placement angle
    Given a road corner is selected at 270°
    When the player presses R outside a text entry control
    Then the active placement angle is 0°

  Scenario: Switch from a road block to a race marker
    Given a road block piece is selected in the toolbar
    When the player selects the Repair slot marker type
    Then the active placement selection becomes the Repair slot marker
```
