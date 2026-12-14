---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-14T19:19:49Z"
verified: []
---

# City builder

## Context

Paper Cars 4 pairs city construction with open-city racing: players build miniature streets with intersections and shortcuts rather than a single fixed track corridor, then race across checkpoints by any route ([vision.md](../../vision.md)). Separating headless city domain logic from Three.js rendering and browser UI keeps core behaviour unit-testable and lets visual and domain slices evolve independently.

## Blueprint

Players can switch into City builder to create a new city or open and edit a saved city's layout and race markers, and hand off a race-ready city definition—its placed road blocks, Start / Finish checkpoint, ordered route checkpoints, and repair slots—to [Mode 2 split-screen racing](../mode-2/spec.md).

The launch view offers **Race starter city** and **Open City Builder** on a clean profile without requiring a save. The race shortcut uses the current starter entry, including saved edits. **Race this city** uses the saved snapshot of the city open in City Builder. Both race actions use the existing grid and marker prerequisites. An unavailable or unready city does not start a race, select another city, or change saved data; the current view explains why. Leaving a race returns to the view it started from, with the same city reopened when leaving back to City Builder.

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
- Custom 3D model authoring tools beyond grid-snapped modular block placement are out of scope for v1.

## Scenarios

```gherkin
Feature: City builder

  Scenario: Choose starter racing or editing on a clean profile
    Given the game has no saved city data
    When the player chooses Race starter city
    Then a playable race starts on the preloaded starter city without creating a save
    When the player leaves the race and chooses Open City Builder
    Then the same starter city opens for editing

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
