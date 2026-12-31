---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-30T21:27:06Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-30T21:29:50Z"
---

# Builder navigation

## Context

[City Builder](../spec.md) gives players a standalone DRIVE button to test
the current city. The navigation rail offers Race, Saved cities and Back to
menu. It stays separate from the editing toolbar at every screen size.
The expanded rail shows the action labels and the status of the open city.

[Toolbar](../toolbar/spec.md) · [Test Drive](../test-drive/spec.md) · [Race entry](../race-entry/spec.md) · [Saved cities](../saved-cities/spec.md) · [Race markers](../race-markers/spec.md)

The [UI Chrome system](../../../DESIGN.md#5-ui-chrome-hud--typography-system)
guides the rail's appearance.

## Blueprint

The web rail follows the Material 3 modal wide navigation rail model for
modal interaction. Navigation sits alongside the Builder workspace, outside
the editing toolbar container. The expanded rail pairs icons with labels and
uses a scrim to block input to the rest of the interface. Both states overlay the
[Stage](../stage/spec.md), whose viewport and camera framing are independent
of navigation. The menu button, scrim and rail are the shared
[Menu](../../menu/spec.md), filled with Builder's choices.
[Material 3 ModalWideNavigationRail](https://developer.android.com/reference/kotlin/androidx/compose/material3/ModalWideNavigationRail.composable)

## Scenarios

```gherkin
Feature: Builder navigation

  Rule: Collapsed navigation leaves the Stage edge to edge

    Scenario: Show a single menu button at every viewport width
      Given the player is editing a city
      When navigation is collapsed
      Then the collapsed rail’s only control is a hamburger with three bold strokes
      And it overlays the Stage without reserving space for a header or sidebar
      And Builder shows a DRIVE button in the lower right corner

  Rule: Players can start Test Drive directly from Builder

    Scenario: Drive without opening the Build Palette
      Given the player is editing a city with a valid Start / Finish
      And navigation is collapsed and the Build Palette is closed
      When the player activates DRIVE
      Then Test Drive starts without opening the Build Palette
      And the action does not edit the city beneath the button

  Rule: The expanded rail is modal over the same city view

    Scenario: Open navigation and identify the current city
      Given the player is editing a saved city and navigation is collapsed
      When the player activates the hamburger button
      Then a dark translucent navigation rail expands on the left over the Stage
      And the expanded rail shows the open city's name and race readiness
      And it shows Saved cities and Back to menu with their icons
      And a labelled, brand-green Race action at the bottom of the rail fades toward its trailing edge
      And any editor identity shown reads “Paper Cars · Track Builder”
      And the Stage keeps the same viewport and camera framing
      And DRIVE, the editing controls and the Stage are unavailable for interaction while the rail is open

    Scenario: Read updated race readiness after a saved edit
      Given the open city is race-ready
      When a saved edit removes its only Repair slot
      And the player opens navigation
      Then the rail shows that the open city is no longer race-ready

    Scenario Outline: Dismiss navigation and resume editing
      Given the navigation rail is expanded over the open city
      When the player <action>
      Then navigation collapses and editing is available again
      And the city and its camera framing keep their prior state
      And the dismissal does not place or erase anything in the city

      Examples:
        | action                     |
        | activates the Close button |
        | presses Escape             |
        | clicks or taps the scrim   |

    Scenario Outline: Follow a navigation action
      Given the player is editing a race-ready city
      When the player activates <action> from the expanded rail
      Then <result>
      And activating the control does not edit the city beneath it

      Examples:
        | action       | result                      |
        | Race         | the race mode chooser opens |
        | Saved cities | the saved-city sheet opens  |
        | Back to menu | the launch menu opens       |

  Rule: Icon-only controls use bare, upright icons in both rail states

    Scenario: Hover over an icon-only control
      Given an icon-only navigation control is available, including the menu button in both its states
      When the player hovers over it
      Then the icon turns action yellow and remains bare
```
