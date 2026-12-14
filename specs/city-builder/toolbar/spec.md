---
generated:
  by: google-ai-ultra/gemini-4-neon
  at: "2026-12-14T12:18:35Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-14T12:52:00.942Z"
---

# Toolbar

## Context

Building a raceable city in [City builder](../spec.md) requires switching between modular road blocks and race markers. A dedicated selection surface keeps piece and marker choices accessible without coupling palette UI to headless city state.

## Blueprint

The toolbar lets the player select modular road pieces from Kenney's [Road Block Kit](https://kenney.nl/assets/road-block-kit) for [Grid](../grid/spec.md) placement and marker types (`Start / Finish`, `Route checkpoint`, `Repair slot`) for [Race markers](../race-markers/spec.md) to apply on the [Stage](../stage/spec.md).

### Architecture

- The toolbar exposes the player's current piece or marker selection to the editing workflow and does not own city state.

## Scenarios

```gherkin
Feature: Toolbar

  Scenario: Switch from a road block to a race marker
    Given a road block piece is selected in the toolbar
    When the player selects the Repair slot marker type
    Then the active placement selection becomes the Repair slot marker
```
