---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-28T11:38:33Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-28T11:42:52Z"
---

# Race marker presentation

## Context

Roadside structures and asphalt markings make a course recognisable from the editing view and at driving speed. [Stage](../spec.md) shows the same physical landmarks in both views. [Race markers](../../race-markers/spec.md) owns placement and race-readiness, and [Mode 2 racing](../../../mode-2/spec.md#race-progress-and-presentation) owns active-target guidance, including for hidden or off-screen targets.

## Blueprint

- [Studio](../../../studio/spec.md), City Builder and Mode 2 use a single production renderer for race markers.
- Presentation leaves marker eligibility and race-readiness to the headless city model. Physical marker geometry has no collision volume.
- Disposing the Builder or race view releases its marker rendering resources so they do not accumulate on remount.

## Scenarios

```gherkin
Feature: Race marker presentation

  Rule: The same physical marker designs appear on starter and custom courses

    Scenario: Recognise each marker design across Studio, Builder and racing
      Given Studio, City Builder or Mode 2 presents markers on a starter or custom course
      When the markers are in view
      Then their designs fit the warm autumn Kenney scenery and anime-style outlines
      And Start / Finish uses a semicircular arch with seven alternating Ceramic White and Light Jade bands and a Light Jade crown
      And the arch spans the road overhead when uncovered and is visibly distinct from the Racing Kit start-light gantry
      And the route checkpoints are road-integrated, scaled to the local road width and free of floating labels
      And the Repair slots read as trackside service bays with asphalt pit-box markings and props or signage that leave the driving lane clear

    Scenario: Paint the Start / Finish checks across straight asphalt
      Given Start / Finish marks a straight road deck
      When the marker is rendered
      Then the line follows the marked tile's road direction and spans the measured contiguous drivable asphalt from edge to edge
      And it uses 10 columns and 2 rows of alternating square checks
      And the painted width is independent of the fit of the arch supports

    Scenario Outline: Fit the Start / Finish line to the marked deck
      Given Start / Finish marks <road>
      When the marker is rendered
      Then the checkered line follows that deck's direction and surface profile across the measured contiguous drivable asphalt
      And the paint stays within the asphalt edges and leaves any gaps unpainted

      Examples:
        | road                     |
        | a bend                   |
        | a partial road deck      |
        | a graded road deck       |
        | a road beneath a bridge  |
        | an elevated road deck    |

  Rule: Marker presentation follows the marked deck

    Scenario: Keep a marker aligned when the ground beneath its road is painted
      Given a course has markers on its roads
      When the player changes the ground paint beneath the roads
      Then the markers still appear at the same cells and heights with the same road alignment

    Scenario: Align Start / Finish to the new road direction across views
      Given a custom race-ready city has Start / Finish on an uncovered straight road
      When the player replaces that road with the same piece turned a quarter turn and the cell remains eligible for Start / Finish
      Then the white-and-jade arch and full-width checkered line stay at that cell and align with the new road direction
      When the player races the updated city
      Then the same road-aligned arch and line are visible at that cell

  Rule: Markers stay identifiable in the editing and driving views

    Scenario: Inspect markers in City Builder
      Given a course has markers at valid placements
      When the player inspects those cells and road decks in City Builder
      Then the player can identify the marker types and read the checkpoint numbers
      And the marker presentation leaves the layout readable and valid cells targetable

    Scenario: Recognise physical markers from the chase camera
      Given a physical marker is in view and unobstructed
      When the player approaches it in Mode 2
      Then the marker type is readable from the chase camera without a floating marker pill

    Scenario: Recognise any marker type beneath a bridge
      Given a marker occupies an eligible lower deck beneath a bridge
      When the player drives a valid close approach in Mode 2
      Then its marker type is readable from the chase camera even if the upper deck hides its road paint from view

    Scenario: Keep Start / Finish readable when a bridge is added
      Given a race-ready city has Start / Finish on an uncovered road
      When the player builds a bridge over the road and the marked deck remains eligible
      Then Start / Finish remains identifiable at that cell in City Builder
      When the player drives a valid close approach beneath the bridge in a race
      Then the white-and-jade arch keeps its crown below the bridge with clearance for cars
      And the arch is recognisable from the chase camera even when the bridge hides the road paint
      And the checkered line remains aligned edge-to-edge on the lower road and is recognisable when visible
```
