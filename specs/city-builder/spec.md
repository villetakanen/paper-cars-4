---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-24T16:51:55Z"
verified: []
---

# City builder

## Context

Track Builder lets players build racing courses in an open city. They arrange streets with intersections and shortcuts, then race across checkpoints by any route ([vision.md](../../vision.md)). Compact controls keep the city in view while players edit, and racing directly from Builder lets them try the open city without navigating back through the launch menu. The live starter city shows the game world at launch without implying which course a shortcut will open. Separating headless city domain logic from Three.js rendering and browser UI keeps core behaviour unit-testable and lets visual and domain slices evolve independently.

Players can lay a road through a developed lot or change the ground beneath
scenery without clearing each piece first. Roads take precedence over terrain
elevation, and both take precedence over buildings and props. The tool shows
the resulting layout before confirmation. Undo and redo let players revise
recent layout and course edits without rebuilding them.

## Blueprint

### Editing

The [Toolbar](toolbar/spec.md) reports a tool ID to City Builder. City Builder supplies the active tool and its settings to the [Stage](stage/spec.md). The Stage supplies the target. The tool uses the city model to propose an edit, which the Stage previews and City Builder applies on confirmation.

### Child specs

- [Stage](stage/spec.md)
- [Toolbar](toolbar/spec.md)
- [Rotate selection](rotate-selection/spec.md)
- [Elevate terrain](elevate-terrain/spec.md)
- [Paint terrain](paint-terrain/spec.md)
- [Roads toolbar group](road-tool/spec.md)
- [Elevation](elevation/spec.md)
- [Grid](grid/spec.md)
- [Road placement](road-placement/spec.md)
- [Terrain editing](terrain-editing/spec.md)
- [Race markers](race-markers/spec.md)
- [Saved cities](saved-cities/spec.md)

### Constraints

- Keep headless city logic independent of Three.js rendering and browser input.
- Before handing off to [Mode 2 racing](../mode-2/spec.md), the shell selects and validates the saved city snapshot.
- Keep edit history in memory and save changes to the open city.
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
      And it clearly distinguishes the three primary actions, stacked as 1 Player, 2 Player, and Track Builder in that order
      And showing the launch menu does not write a city save

      Examples:
        | starter                                      |
        | the preloaded layout on a clean profile      |
        | the starter layout including its saved edits |

  Rule: Launch shortcuts choose a city independently of the live backdrop

    1 Player targets the last city opened in City Builder during this app session,
    or the current starter city if none has been opened. 2 Player targets the
    current starter city. Both race shortcuts use the targeted city's current
    saved snapshot, including saved edits. Track Builder opens the current starter
    city for editing, including any saved edits.

    Scenario: Choose starter racing or editing on a clean profile
      Given the launch menu is open and the game has no saved city data
      When the player chooses 2 Player and confirms both car choices
      Then a playable split-screen race starts on the preloaded starter city without creating a save
      When the player leaves the race and chooses Track Builder
      Then the same starter city opens for editing without creating a save

    Scenario: Open the edited starter through the starter shortcuts
      Given the starter city has saved edits and its current snapshot is race-ready
      And a different city was last opened in Builder
      When the player chooses 2 Player and confirms both car choices
      Then split-screen uses the edited starter city's saved layout and markers
      When the player leaves the race and chooses Track Builder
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
      And the editor identity, when displayed, reads “Paper Cars · Track Builder”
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

    Successful placements, replacements, erasures, terrain edits, and marker edits
    each form one reversible edit. Automatic changes to roads, terrain, scenery
    and markers are part of the edit that caused them. Tool selection and rotation
    of the placement preview leave history untouched.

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

    Scenario: Undo one painted cell
      Given the player painted two Grass cells with Sand one after the other
      When the player undoes once
      Then the second cell returns to Grass and the first stays Sand
      When the player redoes once
      Then both cells are Sand again

    Scenario: Reverse a whole-tile edit
      Given the last edit changed the ground, two road decks and a checkpoint together
      When the player undoes once
      Then the ground, both decks and the checkpoint return to their previous state
      When the player redoes once and reopens the city
      Then all changes from that edit are restored together

    Scenario: Save and reverse a completed terrain sculpting stroke as one edit
      Given the player is editing a saved city
      When the player releases a valid terrain sculpting stroke that changes several tiles
      Then all new heights are auto-saved together under the same city identity
      When the player undoes once
      Then all pre-stroke heights and any displaced scenery are restored and auto-saved together
      When the player redoes once
      Then all changes from the stroke are restored and auto-saved together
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
