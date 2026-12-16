---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-15T19:55:03Z"
verified: []
---

# City builder

## Context

Paper Cars 4 pairs city construction with open-city racing: players build miniature streets with intersections and shortcuts rather than a single fixed track corridor, then race across checkpoints by any route ([vision.md](../../vision.md)). Presenting the entry menu and editing controls in a dark translucent UI shell keeps focus on the 3D city while surfacing all primary play modes clearly. Separating headless city domain logic from Three.js rendering and browser UI keeps core behaviour unit-testable and lets visual and domain slices evolve independently.

## Blueprint

Players can switch into City builder to create a new city or open and edit a saved city's layout and race markers, and hand off a race-ready city definition—its placed blocks, Start / Finish checkpoint, ordered route checkpoints, and repair slots—to [Mode 2 split-screen racing](../mode-2/spec.md).

The launch view uses a dark translucent UI shell and stacks three primary actions in order—**1 Player**, **2 Player**, and **City Builder**:

- **1 Player** opens [Time Trial](../mode-2/spec.md) on the last city opened in City Builder during the current app session, or the current starter city entry on a fresh launch. It uses the current saved snapshot, including saved edits.
- **2 Player** starts a race on the current starter city entry, including saved edits, without creating a save on a clean profile.
- **City Builder** opens the current starter city entry, including saved edits, for editing without creating a save on a clean profile.

**Race this city** uses the saved snapshot of the city open in City Builder. All three race actions use the existing grid and marker prerequisites. An unavailable or unready city does not start a race, select another city, or change saved cities; the current view explains why. City Builder can return to the launch menu without discarding the active city for Time Trial. Leaving a race or cancelling car selection returns to the view it started from, with the same city reopened when returning to City Builder.

City builder (Mode 1) composes five child capabilities:

| Child spec | Responsibility |
| --- | --- |
| [Stage](stage/spec.md) | Presents the current city layout and marker locations, and targets placement on the grid |
| [Toolbar](toolbar/spec.md) | Selects tools and placement rotation from the build palette |
| [Grid](grid/spec.md) | Owns headless grid-snapped block placement and layout editing |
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

  Scenario: Start Time Trial on a fresh launch
    Given the game has no saved city data and no city has been opened in City Builder
    When the player chooses 1 Player and selects a car
    Then a solo race starts on the preloaded starter city without creating a city save

  Scenario: Open Time Trial on the last city opened in City Builder
    Given the player opens a different race-ready saved city in City Builder and returns to the launch menu
    When the player chooses 1 Player and selects a car
    Then the solo race uses that city's saved layout and markers

  Scenario: Do not substitute a different city for an unready Time Trial course
    Given the player opens an unready city in City Builder and returns to the launch menu
    When the player chooses 1 Player
    Then the launch menu explains why that city cannot be raced
    And no race starts and saved cities are unchanged

  Scenario: Hand off a race-ready city to Mode 2 racing
    Given a player has built or edited a race-ready city with modular road blocks, a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot
    When the player enters Mode 2 racing with that city
    Then Mode 2 receives the city's placed blocks and rotations, Start / Finish checkpoint, ordered route checkpoint sequence, and Repair slots

  Scenario: Keep a draft intact when attempting race entry
    Given the open saved city has no repair slot
    When the player chooses Race this city
    Then no race starts and no other city is substituted
    And the city's saved streets and markers are unchanged
```
