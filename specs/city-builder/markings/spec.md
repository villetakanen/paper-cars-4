---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T20:04:08Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T20:13:38Z"
---

# Markings

## Context

Markings are visual shapes placed over existing surfaces in
[City Builder](../spec.md). They sit on [painted terrain](../paint-terrain/spec.md)
or a [road deck](../road-placement/spec.md) without changing the material beneath them.

A small kit of fixed shapes snaps to the Builder grid so pieces can line up
across a driving path or meet end to end. Repeated lines form braking stripes,
alternating cues trace a slalom, and four quarter circles join into a practice
ring. The kit uses the shared [Toolbar](../toolbar/spec.md),
[Selection](../stage/selection/spec.md) and [Rotate selection](../rotate-selection/spec.md).

## Blueprint

Marking placements are part of the ordinary [saved city](../saved-cities/spec.md)
snapshot. A marking is visual only. It adds no collision or driving geometry
and has no effect on surface material, grip or race progress.
[Surfaces](../../world/surfaces/spec.md) continues to govern the ground and road
materials beneath markings.

## Scenarios

```gherkin
Feature: Markings

  Rule: Players compose markings from fixed shapes on the Builder grid

    Scenario Outline: Choose a marking in the toolbar
      Given the City Builder toolbar is visible and the Build Palette is closed
      When the player opens the Markings group and chooses <tool>
      Then <tool> is active and the Build Palette remains closed

      Examples:
        | tool           |
        | Solid line     |
        | Dashed line    |
        | Arrow          |
        | Striped zone   |
        | Quarter circle |

    Scenario: Rotate a fixed marking preview
      Given the player has selected a marking tool
      When the player targets a grid cell on a surface that supports the marking
      Then the preview snaps to the cell's anchor and shows the tool's fixed footprint
      When the player turns it using Rotate selection
      Then the preview and footprint turn together by a quarter turn around the same anchor
      And the city changes only when the player confirms a placement

    Scenario Outline: Compose braking stripes, a slalom and a ring on ordinary asphalt
      Given a level area of ground is painted Asphalt and the Build Palette is closed
      When the player uses <input> to place repeated lines as braking stripes
      Then the snapped lines align across the intended driving path
      When the player uses the same input to place markings as alternating cues along a slalom path
      Then the cues alternate sides along that path
      When the player uses the same input to place four Quarter circles at matching grid positions and quarter-turn orientations
      Then their ends meet to form one broad continuous ring

      Examples:
        | input |
        | mouse |
        | touch |

    Scenario: Use only the kit's placement controls
      Given a marking tool is active
      When the player inspects its placement controls and drags across the Stage
      Then the controls offer fixed shapes at snapped locations with quarter-turn rotation
      And there are no controls for freehand drawing, arbitrary positioning, resizing or custom artwork
      And dragging lays down no marking

  Rule: The preview and placement belong to the chosen surface

    Scenario Outline: Preview a marking on its intended surface
      Given the player has selected a marking tool and <surface> can support its footprint
      When the player targets that surface
      Then the preview shows the marking on that surface over its existing material
      When the player confirms
      Then the placed marking matches the preview

      Examples:
        | surface                |
        | painted Asphalt ground |
        | a road deck            |

    Scenario: Keep a marking on one deck at a crossing
      Given two roads cross on separate decks over painted terrain
      When the player previews and confirms a marking on the chosen deck
      Then the marking appears only on that deck in the preview and after confirmation
      And it does not extend onto the other deck or ground underneath

  Rule: Markings remain readable from the driving camera

    Scenario: Drive past the practice cues
      Given painted Asphalt in the open city has braking stripes, alternating slalom cues and a ring made from the Markings kit
      When the player approaches each arrangement at driving speed
      Then the braking stripes, alternating cues and continuous ring are legible from the driving camera

  Rule: Each marking is independently editable and saved with its city

    Scenario: Undo and redo one placement
      Given the player has placed two markings
      When the player undoes once
      Then the second marking disappears and the first stays
      When the player redoes once
      Then the second marking returns to its original location, orientation and surface

    Scenario: Erase one marking and reopen the city
      Given two markings are placed on a road
      When the player erases one marking
      Then that marking disappears and the other marking and road stay in place
      When the player undoes the erase
      Then the erased marking returns to its original location, orientation and surface
      When the player redoes the erase and reopens the city
      Then only the other marking is present at its saved location and orientation on the road
```
