---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-15T15:05:00Z"
verified: []
---

# Saved cities

## Context

Players should be able to race or start editing immediately on launch without building from scratch, maintain multiple saved cities across browser sessions, and keep edits automatically without manual save steps ([City builder](../spec.md)). Separating persistence from rendering and UI keeps storage behaviour testable in isolation.

## Blueprint

- City builder maintains a local library of saved cities across sessions.
- On first launch, the library includes a race-ready preloaded starter city containing placed road blocks from [Grid](../grid/spec.md) and a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot from [Race markers](../race-markers/spec.md), so players can jump straight into racing or start editing right away.
- Players can open and edit any saved city in the library (including the starter city) or create a new city.
- Edits to an open city auto-save in place to that city, replacing its previous saved state rather than creating a copy.
- Saved cities persist all placed [Grid](../grid/spec.md) blocks with their rotations and all [Race markers](../race-markers/spec.md) with route-checkpoint order across sessions. A block replacement or erase and its marker changes are saved together.
- Persistence logic is headless and decoupled from Three.js rendering and browser UI.

## Scenarios

```gherkin
Feature: Saved cities

  Scenario: Preloaded starter city is immediately race-ready on first launch
    Given the game is launched for the first time with no prior local save data
    When the saved cities library is initialized
    Then the library contains a race-ready preloaded starter city with placed road blocks, a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot

  Scenario: Auto-save edits in place to an existing city across sessions
    Given a player opens an existing saved city from the library
    When the player modifies its blocks or race markers and reloads the library in a later session
    Then that saved city reflects the updated blocks with their rotations and race markers with route-checkpoint order preserved
    And the edit did not create a duplicate city entry

  Scenario: Persist a newly created city across sessions
    Given a player creates a new city in the library and places road blocks, a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot
    When the library is reloaded in a later session
    Then the newly created city is present with the same road blocks and race markers and its route-checkpoint order preserved
```
