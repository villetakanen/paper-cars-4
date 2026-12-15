---
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-15T09:14:55Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-15T09:28:05Z"
---

# City builder

## Context

Paper Cars 4 pairs city construction with open-city racing: players build miniature streets with intersections and shortcuts rather than a single fixed track corridor, then race across checkpoints by any route ([vision.md](../../vision.md)). Presenting the entry menu and editing controls in a dark translucent UI shell keeps focus on the 3D city while surfacing all primary play modes clearly. Separating headless city domain logic from Three.js rendering and browser UI keeps core behaviour unit-testable and lets visual and domain slices evolve independently.

## Blueprint

Players can switch into City builder to create a new city or open and edit a saved city's layout and race markers, and hand off a race-ready city definition—its placed road blocks, Start / Finish checkpoint, ordered route checkpoints, and repair slots—to [Mode 2 split-screen racing](../mode-2/spec.md).

The launch view uses a dark translucent UI shell and stacks three primary actions in order—**1 Player**, **2 Player**, and **City Builder**:

- **1 Player** displays an inline notice that Time Trial is coming while keeping the launch menu usable, without raising errors or creating or modifying saved data regardless of profile.
- **2 Player** starts a race on the current starter city entry, including saved edits, without creating a save on a clean profile.
- **City Builder** opens the current starter city entry, including saved edits, for editing without creating a save on a clean profile.

**Race this city** uses the saved snapshot of the city open in City Builder. Both race actions (**2 Player** and **Race this city**) use the existing grid and marker prerequisites. An unavailable or unready city does not start a race, select another city, or change saved data; the current view explains why. Leaving a race returns to the view it started from, with the same city reopened when leaving back to City Builder.

City builder (Mode 1) composes five child capabilities:

| Child spec | Responsibility |
| --- | --- |
| [Stage](stage/spec.md) | Presents the current city layout and marker locations, and targets placement on the grid |
| [Toolbar](toolbar/spec.md) | Selects modular road pieces and race marker types to apply on the stage |
| [Grid](grid/spec.md) | Owns headless grid-snapped road block placement and layout editing |
| [Race markers](race-markers/spec.md) | Owns headless Start/Finish, ordered route checkpoint, and repair slot placement and rules |
| [Saved cities](saved-cities/spec.md) | Manages the local library of saved cities, including the preloaded starter city and automatic in-place persistence across sessions |

### Constraints

- Headless domain logic ([Grid](grid/spec.md), [Race markers](race-markers/spec.md), [Saved cities](saved-cities/spec.md)) stays decoupled from Three.js scene/mesh rendering and browser input/UI ([Stage](stage/spec.md), [Toolbar](toolbar/spec.md)).
- The launch view and City Builder UI use a dark translucent UI shell rather than cardboard/parchment styling.
- Custom 3D model authoring tools beyond grid-snapped modular block placement are out of scope for v1.

## Scenarios

```gherkin
Feature: City builder

  Scenario: Choose starter racing or editing on a clean profile
    Given the game has no saved city data
    When the launch view opens
    Then it presents 1 Player, 2 Player, and City Builder stacked in order
    When the player chooses 2 Player
    Then a playable race starts on the preloaded starter city without creating a save
    When the player leaves the race and chooses City Builder
    Then the same starter city opens for editing without creating a save

  Scenario: Select 1 Player before Time Trial is available
    Given the launch view is open with or without saved city data
    When the player chooses 1 Player on the launch view
    Then an inline notice states that Time Trial is coming
    And the launch menu remains usable with no errors and no saved data is created or modified

  Scenario: Hand off a race-ready city to Mode 2 racing
    Given a player has built or edited a race-ready city with modular road blocks, a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot
    When the player enters Mode 2 racing with that city
    Then Mode 2 receives the city's placed road blocks, Start / Finish checkpoint, ordered route checkpoint sequence, and Repair slots

  Scenario: Keep a draft intact when attempting race entry
    Given the open saved city has no repair slot
    When the player chooses Race this city
    Then no race starts and no other city is substituted
    And the city's saved streets and markers are unchanged
```
