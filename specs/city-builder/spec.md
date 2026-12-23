---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T08:16:13Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T08:30:56Z" # Paint terrain link only
  - by: human:ville-takanen
    at: "2026-12-23T07:17:26Z" # City terminology and child spec links only
  - by: human:ville-takanen
    at: "2026-12-20T04:58:21Z"
---

# City builder

## Context

Paper Cars pairs city construction with open-city racing: players build miniature streets with intersections and shortcuts rather than a single fixed track corridor, then race across checkpoints by any route ([vision.md](../../vision.md)). Compact controls keep the city in view while players edit, and racing directly from Builder lets them try the open city without navigating back through the launch menu. The live starter city shows the game world at launch without implying which course a shortcut will open. Separating headless city domain logic from Three.js rendering and browser UI keeps core behaviour unit-testable and lets visual and domain slices evolve independently.

Undo and redo let players revise recent layout and course edits without rebuilding them. Grouping a drag stroke into one edit lets players reverse the gesture as a whole.

## Blueprint

City builder (Mode 1) composes the following child capabilities:

| Child spec | Responsibility |
| --- | --- |
| [Stage](stage/spec.md) | Presents the current city layout and marker locations, and targets placement on the grid |
| [Toolbar](toolbar/spec.md) | Selects tools and placement rotation from the build palette and exposes edit history controls |
| [Paint terrain](paint-terrain/spec.md) | Selects and applies a ground material |
| [Terrain editing](terrain-editing/spec.md) | Records terrain paint and map membership |
| [Grid](grid/spec.md) | Owns headless grid-snapped block placement, terrain editing, and layout validation |
| [Race markers](race-markers/spec.md) | Owns headless Start/Finish, ordered route checkpoint, and repair slot placement and rules |
| [Saved cities](saved-cities/spec.md) | Manages the local library of saved cities, including the preloaded starter city and automatic in-place persistence across sessions |

### Constraints

- Headless domain logic ([Grid](grid/spec.md), [Race markers](race-markers/spec.md), [Saved cities](saved-cities/spec.md)) stays decoupled from Three.js scene/mesh rendering and browser input/UI ([Stage](stage/spec.md), [Toolbar](toolbar/spec.md)).
- [Mode 2 racing](../mode-2/spec.md) owns the race receiver, car selection, and in-race presentation. The shell selects and validates the saved city snapshot it passes to that receiver using the existing [Grid](grid/spec.md) and [Race markers](race-markers/spec.md) prerequisites.
- Edit history is held in memory. Autosaving edits and restoring their results use the [saved-city library](saved-cities/spec.md).
- Custom 3D model authoring tools beyond grid-snapped modular block placement are out of scope for v1.

## Scenarios

```gherkin
Feature: City builder

  Rule: Launch menu style and action order do not depend on saved edits, and car selection shares the launch menu style

    Scenario Outline: Present the launch menu over the live starter city
      Given the current starter city is <starter>
      When the launch menu is shown
      Then a live render of that starter layout is visible behind the menu with gentle camera motion
      And the launch menu uses dark translucent surfaces rather than cardboard or parchment styling
      And it shows the current package.json version alongside “Slicks & Stunts over three.js”
      And the summary reads “Build open-grid streets and race across the tracks.”
      And it uses the Paper Cars logo, display type for headings, and one primary UI accent harmonized with the Northern Dusk palette
      And it clearly distinguishes the three primary actions, stacked as 1 Player, 2 Player, and City Builder in that order
      And showing the launch menu does not write a city save

      Examples:
        | starter                                      |
        | the preloaded layout on a clean profile      |
        | the starter layout including its saved edits |

  Rule: Launch shortcuts choose a city independently of the live backdrop

    1 Player targets the last city opened in City Builder during this app session,
    or the current starter city if none has been opened. 2 Player targets the
    current starter city. Both race shortcuts use the targeted city's current
    saved snapshot, including saved edits. City Builder opens the current starter
    city for editing, including any saved edits.

    Scenario: Choose starter racing or editing on a clean profile
      Given the launch menu is open and the game has no saved city data
      When the player chooses 2 Player and confirms both car choices
      Then a playable split-screen race starts on the preloaded starter city without creating a save
      When the player leaves the race and chooses City Builder
      Then the same starter city opens for editing without creating a save

    Scenario: Open the edited starter through the starter shortcuts
      Given the starter city has saved edits and its current snapshot is race-ready
      And a different city was last opened in Builder
      When the player chooses 2 Player and confirms both car choices
      Then split-screen uses the edited starter city's saved layout and markers
      When the player leaves the race and chooses City Builder
      Then the edited starter city opens for editing

    Scenario: Start Time Trial on a fresh launch
      Given no city has been opened in City Builder this app session
      And the current starter city snapshot is race-ready
      When the player chooses 1 Player and selects a car
      Then a solo race starts on the current starter city, including any saved edits, without creating a city save

    Scenario: Open Time Trial on the current save of the last city opened this session
      Given this app session the player opens race-ready saved city A and then race-ready saved city B in City Builder
      And both cities differ from the starter city
      And the player returns to the launch menu
      And city B's current save already includes a route checkpoint added since it was last opened in Builder
      When the player chooses 1 Player and confirms a car choice
      Then Time Trial uses city B's current saved layout and markers, including the added checkpoint in its saved order
      And it uses neither the earlier version of city B, city A, nor the starter city shown behind the menu

  Rule: Builder keeps the open city in view and hands off its exact current saved snapshot for either race mode

    Scenario: Present editing controls over the city
      Given a saved city is available to edit
      When the player opens it in City Builder
      Then the Stage fills the viewport edge to edge with no space reserved for a header or sidebar
      And compact dark translucent controls overlay the Stage and show the open city's name and race readiness
      And the controls provide Race, access to the saved-city sheet, and a return to the launch menu
      And readiness text or legends, if shown, do not take space away from the Stage
      And activating the overlaid controls does not edit the city beneath them

    Scenario: Reflect the open city's race readiness after a saved edit
      Given the open city is race-ready
      When a saved edit removes its only Repair slot under the marker rules
      Then the readiness control shows the city is no longer race-ready

    Scenario Outline: Race the just-saved city without returning to launch
      Given the player is editing <city> in City Builder
      And the player has just placed a road at a chosen rotation, painted pavement beneath it, and added a route checkpoint on it
      And the edits have auto-saved and the city remains race-ready
      When the player opens Race, chooses <mode>, and confirms the required car choices
      Then <mode> starts without going through the launch menu
      And Mode 2 receives the exact current saved snapshot of the open city, including its identity, terrain heights and paint, all placed blocks and their rotations, Start / Finish, ordered route checkpoints, and Repair slots
      And the course includes the newly saved road at its chosen rotation, the pavement around it, and the new checkpoint at the end of the sequence

      Examples:
        | city                     | mode         |
        | the starter city        | Time Trial   |
        | the starter city        | Split-screen |
        | a non-starter saved city | Time Trial   |
        | a non-starter saved city | Split-screen |

  Rule: Edit history applies to the open city's layout, terrain heights and paint, and race markers

    Successful placements, replacements, erasures, ground paint edits, and marker edits each form one
    reversible edit, including any marker changes caused by the block edit. A
    completed [Stage paint stroke](stage/spec.md#scenarios) groups all its changes
    into one reversible edit. Tool selection and rotation of the placement preview
    leave history untouched.

    Scenario: Reverse several edits and reapply them in order
      Given the player placed a road at 90°, replaced it with a different road at 180°, and added a Repair slot
      When the player undoes the last two edits
      Then the Repair slot is removed and the first road is restored at 90°
      When the player redoes those two edits
      Then the replacement returns at 180° and the Repair slot is restored
      And the displayed Stage and race readiness reflect each saved edit

    Scenario: Restore markers in their original order with their supporting road
      Given a race-ready city has two route checkpoints on separate roads and its only Repair slot on a third road
      When the player erases the road supporting checkpoint 1 and then erases the road supporting the Repair slot
      Then the remaining checkpoint is now numbered 1 and the city is no longer race-ready
      When the player undoes those two erasures
      Then both roads return with their original rotations, both route checkpoints have their original positions and numbers, and the Repair slot returns
      And the city is race-ready again
      When the player redoes both erasures
      Then both roads and their markers are removed again, the remaining checkpoint is numbered 1, and the city is no longer race-ready

    Scenario: Reverse a completed paint stroke as one edit
      Given the last edit was a completed paint stroke that changed several cells
      When the player undoes once
      Then every change from that stroke is reversed together, including any block, terrain paint, or marker changes
      When the player redoes once
      Then all changes from that stroke return together

    Scenario: Save and reverse a completed terrain sculpting stroke as one edit
      Given the player is editing a saved city
      When the player releases a valid terrain sculpting stroke that changes several tiles
      Then all new heights are auto-saved together under the same city identity
      When the player undoes once
      Then all pre-stroke heights are restored and auto-saved together
      When the player redoes once
      Then all post-stroke heights are restored and auto-saved together
      And reopening the city shows the restored heights

    Scenario: Auto-save a restored snapshot in place
      Given the city library contains the open city and at least one other city
      When the player undoes or redoes an edit
      Then the restored layout, ground paint, and ordered markers are auto-saved under the open city's existing identity
      And reopening the saved city shows that restored layout and the same marker order
      And the library contains each city exactly once and the other cities keep their saved contents

    Scenario: Clear redo only after a new successful edit
      Given the player has undone an edit and can redo it
      When the player attempts an edit that leaves the city unchanged
      Then undo and redo availability are unchanged
      When the player makes a new successful edit
      Then that edit can be undone and the earlier edit can no longer be redone

    Scenario Outline: Start with empty history when another city opens
      Given the open city has edits available to undo and redo
      When the player <action>
      Then the open city has no edits available to undo or redo
      And the previously open city's saved state is preserved

      Examples:
        | action                             |
        | switches to a different saved city |
        | creates and opens a new city       |

  Rule: Every race entry refuses an unavailable city or any failure of the Grid or Race markers prerequisites without substituting a course or altering saves

    Scenario Outline: Explain why the targeted city cannot be raced
      Given the city targeted by <action> <condition>
      When the player attempts to race it from <view>
      Then they remain in that view and it explains why the race cannot start
      And no race starts, no other city is selected, and saved cities are unchanged

      Examples:
        | action   | condition                                                                     | view         |
        | 1 Player | is missing a Repair slot                                                      | launch       |
        | 2 Player | is missing a Repair slot                                                      | launch       |
        | Race     | is missing a Repair slot                                                      | City Builder |
        | 1 Player | is unavailable                                                                | launch       |
        | 2 Player | is unavailable                                                                | launch       |
        | Race     | is unavailable                                                                | City Builder |
        | 1 Player | has all required markers but Start / Finish cannot support safe starting poses | launch       |
        | 2 Player | has all required markers but Start / Finish cannot support safe starting poses | launch       |
        | Race     | has all required markers but Start / Finish cannot support safe starting poses | City Builder |

  Rule: Cancelling car selection or leaving a race always returns to its originating view without writing city saves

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

    Scenario Outline: Reopen the same city in Builder when it is still available
      Given the player entered car selection or racing from City Builder and that city is still available
      When the player <action>
      Then City Builder reopens the same city
      And keyboard focus returns to the Race control
      And the return does not write city saves

      Examples:
        | action                |
        | cancels car selection |
        | leaves the race       |

    Scenario Outline: Return to Builder when the originating city was removed
      Given the player entered car selection or racing from City Builder
      And the originating city was removed from saved cities while Builder was closed
      When the player <action>
      Then the player returns to City Builder
      And Builder explains that the originating city is no longer available
      And the return does not write city saves or recreate the removed city

      Examples:
        | action                |
        | cancels car selection |
        | leaves the race       |
```
