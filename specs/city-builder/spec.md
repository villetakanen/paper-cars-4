---
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-14T12:36:01Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-14T12:52:00.942Z"
---

# City builder

## Context

Paper Cars 4 pairs city construction with open-city racing: players build miniature streets with intersections and shortcuts rather than a single fixed track corridor, then race across checkpoints by any route ([vision.md](../../vision.md)). Separating headless city domain logic from Three.js rendering and browser UI keeps core behaviour unit-testable and lets visual and domain slices evolve independently.

## Blueprint

Players can switch into City builder to create a new city or open and edit a saved city's layout and race markers, and hand off a race-ready city definition—its placed road blocks, Start / Finish checkpoint, ordered route checkpoints, and repair slots—to [Mode 2 split-screen racing](../mode-2/spec.md).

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

  Scenario: Hand off a race-ready city to Mode 2 racing
    Given a player has built or edited a race-ready city with modular road blocks, a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot
    When the player enters Mode 2 racing with that city
    Then Mode 2 receives the city's placed road blocks, Start / Finish checkpoint, ordered route checkpoint sequence, and Repair slot
```
