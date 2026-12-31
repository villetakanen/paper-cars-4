---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T12:06:14Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T12:21:56Z"
---

# Platform support

## Context

Solo driving keeps the road ahead and the live HUD in view while the steering
and pedal controls are in use. Track Builder keeps editing tools alongside an
interactive view of the city so the target of an edit stays visible.

## Blueprint

Layouts use the full viewport exposed by the installed app in chromeless mode.
They reserve no space for browser controls. The dimensions are representative
viewports in CSS pixels.

| Mode | Environment | Input | Representative viewport |
| --- | --- | --- | --- |
| Solo driving | Landscape phone | Touch, plus Tilt in Time Trial where available | 844 × 390 (iPhone 14), 915 × 412 (Pixel 8), or larger |
| Solo driving | Laptop | Keyboard | — |
| Track Builder | Landscape iPad | Touch | 1024 × 768 |
| Track Builder | Laptop | Pointer and keyboard | 1024 × 600, 1280 × 800 |

Phone editing is outside the support target. Support for iPad portrait editing is
undecided.

Each feature owns its controls and accessibility requirements.
[Mode 2 racing](../mode-2/spec.md) also governs split-screen.
[Free Drive](../mode-2/free-drive/spec.md), the
[Builder toolbar](../city-builder/toolbar/spec.md) and
[Stage navigation](../city-builder/stage/pan-and-zoom/spec.md) own their
respective controls. Platform support sets no general WCAG conformance level or
requirement for keyboard-only editing.

The single collapsed menu button required by
[Builder navigation](../city-builder/navigation/spec.md) applies wherever
Builder is open, including widths outside the supported editing layouts.

## Scenarios

```gherkin
Feature: Platform support

  Rule: Driving keeps the road and live HUD visible alongside active controls

    Scenario: Render active touch driving on a landscape phone
      Given Time Trial is active with Touch at a supported landscape phone viewport
      When the driving layout renders
      Then the road ahead and race HUD are visible
      And the on-screen steering and pedal controls are visible and operable in the same viewport

    Scenario: Render active keyboard driving on a laptop
      Given Time Trial is active with Keyboard in a laptop viewport
      When the driving layout renders
      Then the road ahead and race HUD are visible while keyboard driving controls are operable

  Rule: Builder keeps the Stage and editing controls available together

    Scenario: Render the editor on a landscape iPad or laptop
      Given a city is loaded in Track Builder at a supported editing viewport
      When the editing workspace renders
      Then the city Stage and editing toolbar are visible together
      And the Stage and editing controls are operable with the supported input for that environment
```
