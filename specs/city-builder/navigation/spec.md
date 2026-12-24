---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T19:39:03Z"
verified: []
---

# Builder navigation

## Context

Players can race the current city, open a saved city, or return to launch from
[City Builder](../spec.md). The navigation rail keeps these destinations
separate from the editing toolbar and gives the city more room on compact
screens. The expanded rail gives players the names of the actions and the
status of the open city.

[Toolbar](../toolbar/spec.md) · [Race entry](../race-entry/spec.md) · [Saved cities](../saved-cities/spec.md) · [Race markers](../race-markers/spec.md)

The [UI Chrome system](../../../DESIGN.md#5-ui-chrome-hud--typography-system)
guides the rail's appearance.

## Blueprint

The web rail follows the Material 3 modal wide navigation rail model for
interaction and responsive behaviour. A collapsed rail can offer direct icon
actions. The expanded rail pairs icons with labels and uses a scrim to block
input to the rest of the interface. Both states overlay the
[Stage](../stage/spec.md), whose viewport and camera framing are independent
of navigation.
[Material 3 ModalWideNavigationRail](https://developer.android.com/reference/kotlin/androidx/compose/material3/ModalWideNavigationRail.composable)

## Scenarios

```gherkin
Feature: Builder navigation

  Rule: Collapsed navigation adapts to viewport width and leaves the Stage edge to edge

    Scenario: Show only the navigation toggle on a compact screen
      Given the viewport is less than 600 CSS pixels wide
      When the player opens a city in Builder
      Then the collapsed navigation shows only the hamburger button
      And compact navigation controls overlay the Stage without reserving space for a header or sidebar

    Scenario: Offer direct navigation on tablet and desktop widths
      Given the viewport is at least 600 CSS pixels wide
      When the player opens a city in Builder
      Then the hamburger button and direct icons for Saved cities, Back to menu, and Race, in that order, are above the left editing toolbar
      And each icon can activate its action without opening the rail
      And compact navigation controls overlay the Stage without reserving space for a header or sidebar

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
      And the editing controls and Stage are unavailable for interaction while the rail is open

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
        | action                   |
        | activates the Close icon |
        | presses Escape           |
        | clicks or taps the scrim |

    Scenario Outline: Follow a navigation action
      Given the player is editing a race-ready city
      When the player activates <action> from the expanded rail or its available direct icon
      Then <result>
      And activating the control does not edit the city beneath it

      Examples:
        | action       | result                      |
        | Race         | the race mode chooser opens |
        | Saved cities | the saved-city sheet opens  |
        | Back to menu | the launch menu opens       |

  Rule: Icon-only controls use bare, upright icons in both rail states

    Scenario: Hover over an icon-only control
      Given an icon-only navigation control is available, including Close when the rail is expanded
      When the player hovers over it
      Then the icon turns action yellow and remains bare
```
