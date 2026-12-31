---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T16:41:50Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T18:32:14Z" # Title screen changes only
---

# City builder

## Context

Track Builder lets players build racing courses in an open city. They arrange streets with intersections and shortcuts, then race across checkpoints by any route ([vision.md](../../vision.md)). Compact controls keep the city in view while players edit, and racing directly from Builder lets them try the open city without navigating back through the launch menu. [Saved cities](saved-cities/spec.md) defines how the session chooses the current map. Separating headless city domain logic from Three.js rendering and browser UI keeps core behaviour unit-testable and lets visual and domain slices evolve independently.

Players can lay a road through a developed lot or change the ground beneath
scenery without clearing each piece first. Roads take precedence over terrain
elevation, and both take precedence over buildings and props. The tool shows
the resulting layout before confirmation. Undo and redo let players revise
recent layout and course edits without rebuilding them.

## Blueprint

### Editing

The [Toolbar](toolbar/spec.md) reports a tool ID to City Builder. City Builder supplies the active tool and its settings to the [Stage](stage/spec.md). The Stage supplies the target. The tool uses the city model to propose an edit, which the Stage previews and City Builder applies on confirmation.

### Child specs

- [Stage](stage/spec.md)
- [Toolbar](toolbar/spec.md)
- [Builder navigation](navigation/spec.md)
- [Builder race entry](race-entry/spec.md)
- [Test Drive](test-drive/spec.md)
- [Rotate selection](rotate-selection/spec.md)
- [Erase](erase/spec.md)
- [Elevate terrain](elevate-terrain/spec.md)
- [Paint terrain](paint-terrain/spec.md)
- [Markings](markings/spec.md)
- [Paint scenery](paint-scenery/spec.md)
- [Roads toolbar group](road-tool/spec.md)
- [Race markers toolbar group](race-marker-tool/spec.md)
- [Elevation](elevation/spec.md)
- [Grid](grid/spec.md)
- [Road placement](road-placement/spec.md)
- [Terrain editing](terrain-editing/spec.md)
- [Race markers](race-markers/spec.md)
- [Saved cities](saved-cities/spec.md)

### Constraints

- Keep headless city logic independent of Three.js rendering and browser input.
- Before handing off to [Mode 2 racing](../mode-2/spec.md), the shell selects and validates the saved city snapshot.
- Keep edit history in memory and save changes to the open city.
- Custom 3D model authoring tools beyond grid-snapped modular block placement are out of scope for v1.

## Scenarios

```gherkin
Feature: City builder

  Rule: Edit history applies to the open city's layout, terrain heights and paint, scenery paint, and race markers

    Successful placements, replacements, erasures, terrain edits, scenery paint
    edits, and marker edits each form one reversible edit. Automatic changes to
    roads, terrain, scenery and markers are part of the edit that caused them.
    Tool selection and rotation of the placement preview leave history untouched.

    Scenario: Reverse several edits and reapply them in order
      Given the player placed a road at 90°, replaced it with a different road at 180°, and added a Repair slot
      When the player undoes the last two edits
      Then the Repair slot is removed and the first road is restored at 90°
      When the player redoes those two edits
      Then the replacement returns at 180° and the Repair slot is restored
      And the displayed Stage and race readiness reflect each saved edit

    Scenario: Restore markers in their original order with their supporting road
      Given a race-ready city has two route checkpoints on separate roads and its only Repair slot on a third road
      When the player erases the road supporting checkpoint 1 and then erases the road supporting the Repair slot
      Then the remaining checkpoint is now numbered 1 and the city is no longer race-ready
      When the player undoes those two erasures
      Then both roads return with their original rotations, both route checkpoints have their original positions and numbers, and the Repair slot returns
      And the city is race-ready again
      When the player redoes both erasures
      Then both roads and their markers are removed again, the remaining checkpoint is numbered 1, and the city is no longer race-ready

    Scenario: Undo one painted cell
      Given the player painted two Grass cells with Sand one after the other
      When the player undoes once
      Then the second cell returns to Grass and the first stays Sand
      When the player redoes once
      Then both cells are Sand again

    Scenario: Reverse a whole-tile edit
      Given the last edit changed the ground, two road decks and a checkpoint together
      When the player undoes once
      Then the ground, both decks and the checkpoint return to their previous state
      When the player redoes once and reopens the city
      Then all changes from that edit are restored together

    Scenario: Save and reverse a completed terrain sculpting stroke as one edit
      Given the player is editing a saved city
      When the player releases a valid terrain sculpting stroke that changes several tiles
      Then all new heights are auto-saved together under the same city identity
      When the player undoes once
      Then all pre-stroke heights and any displaced scenery are restored and auto-saved together
      When the player redoes once
      Then all changes from the stroke are restored and auto-saved together
      And reopening the city shows the restored heights

    Scenario: Auto-save a restored snapshot in place
      Given the city library contains the open city and at least one other city
      When the player undoes or redoes an edit
      Then the restored layout, ground paint, scenery paint, and ordered markers are auto-saved under the open city's existing identity
      And reopening the saved city shows the restored layout and scenery with the same marker order
      And the library contains each city exactly once and the other cities keep their saved contents

    Scenario: Clear redo only after a new successful edit
      Given the player has undone an edit and can redo it
      When the player attempts an edit that leaves the city unchanged
      Then undo and redo availability are unchanged
      When the player makes a new successful edit
      Then that edit can be undone and the earlier edit can no longer be redone

    Scenario Outline: Start with empty history when another city opens
      Given the open city has edits available to undo and redo
      When the player <action>
      Then the open city has no edits available to undo or redo
      And the previously open city's saved state is preserved

      Examples:
        | action                             |
        | switches to a different saved city |
        | creates and opens a new city       |
```
