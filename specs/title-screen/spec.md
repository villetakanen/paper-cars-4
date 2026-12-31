---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T16:42:04Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T18:32:14Z"
---

# Title screen

## Context

The title screen is the game's entry point. Players can start a solo Time
Trial, race another player in split-screen or open
[Track Builder](../city-builder/spec.md) to edit a course.

The live backdrop shows players the current map before they start Time Trial.

## Blueprint

The title screen uses the version imported from the root [package.json](../../package.json)
by [src/app.ts](../../src/app.ts). Each build picks up the full package version.

## Scenarios

```gherkin
Feature: Title screen

  Rule: Launch menu style and action order do not depend on saved edits, and car selection shares the launch menu style

    Scenario: Preview the current map
      Given the app supplies the current map
      When the launch menu is shown
      Then a live render of the current map is visible behind the menu with gentle camera motion
      And the launch menu uses dark translucent surfaces rather than cardboard or parchment styling
      And it shows “Slicks & Stunts over three.js”
      And the summary reads “Build open-grid streets and race across the tracks.”
      And it uses the Paper Cars logo, display type for headings, and one primary UI accent harmonized with the Northern Dusk palette
      And it clearly distinguishes the three ordered actions, stacked as 1 Player (labelled Race), 2 Player (labelled Split-screen), and Track Builder in that order
      And Race is the sole primary action and launches Time Trial mode, while Split-screen and Track Builder are secondary
      And showing the launch menu does not write a city save

  Rule: The version identifies the build and links to the project

    Scenario Outline: Read the build version on mobile and desktop
      Given the game was built with package version <version>
      When the title screen appears with the drawer closed
      Then a small, readable link labelled "<label>" appears at the bottom of the screen
      And it stays clear of the main actions on mobile and desktop
      And the version appears nowhere else on the title screen or in its drawer

      Examples:
        | version    | label       |
        | 0.6.1      | v0.6.1      |
        | 0.6.1-rc.1 | v0.6.1-rc.1 |

    Scenario: Follow the version link with a keyboard
      Given the title screen is visible
      When the player tabs to the version link
      Then the link has visible focus
      And its accessible name identifies the version and the Paper Cars 4 repository on GitHub
      When the player activates the link
      Then the browser opens https://github.com/villetakanen/paper-cars-4

  Rule: Launch shortcuts refuse an unavailable city or any failure of the Grid or Race markers prerequisites without substituting a course or altering saves

    Scenario Outline: Explain why the launch shortcut's targeted city cannot be raced
      Given the city targeted by <action> <condition>
      When the player attempts to race it from the launch menu
      Then they remain at the launch menu and it explains why the race cannot start
      And no race starts, no other city is selected, and saved cities are unchanged

      Examples:
        | action   | condition                                                                     |
        | 1 Player | is missing a Repair slot                                                      |
        | 2 Player | is missing a Repair slot                                                      |
        | 1 Player | is unavailable                                                                |
        | 2 Player | is unavailable                                                                |
        | 1 Player | has all required markers but Start / Finish cannot support safe starting poses |
        | 2 Player | has all required markers but Start / Finish cannot support safe starting poses |

  Rule: Cancelling car selection or leaving a race entered from a launch shortcut returns to the launch menu without writing city saves

    Scenario Outline: Return to the launch menu regardless of course availability
      Given the player entered car selection or racing from the launch menu
      When the player <action>
      Then the launch menu and its actions are visible again
      And keyboard focus returns to the shortcut that initiated entry
      And the return does not write city saves

      Examples:
        | action                |
        | cancels car selection |
        | leaves the race       |

```
