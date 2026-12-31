---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T16:42:04Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T18:32:14Z" # Title screen changes only
---

# Saved cities

## Context

Players should be able to race or start editing immediately on launch without building from scratch, maintain multiple saved cities across browser sessions, and keep edits automatically without manual save steps ([City builder](../spec.md)). Names and current layout thumbnails help players recognize the city they want to reopen. Separating persistence from rendering and UI keeps storage behaviour testable in isolation. During pre-alpha, compatible saves remain usable across changes to the game. There is no guarantee of backwards compatibility and no migration requirement.

The app session keeps track of the current map so players can preview and
race the city they just edited from the [title screen](../../title-screen/spec.md).
Saved cities persist across sessions. The choice of current map lasts for one session.

## Blueprint

- City builder stores the local library under `paper-cars-4.saved-cities`. Compatibility depends on the stored format and the game’s ability to read the layout. Editing specs never resets cities.
- On first launch, the library includes a race-ready preloaded starter city containing placed road blocks from [Grid](../grid/spec.md) and a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot from [Race markers](../race-markers/spec.md), so players can jump straight into racing or start editing right away.
- Edits to an open city auto-save in place to that city, replacing its previous saved state rather than creating a copy.
- Saved cities persist all placed [Grid](../grid/spec.md) blocks with their rotations, terrain heights and paint, and all [Race markers](../race-markers/spec.md) with their recorded road steps and route-checkpoint order across sessions. A block replacement or erase and its marker changes are saved together.
- The saved city snapshot includes [scenery paint](../paint-scenery/spec.md) and the seed used to generate that city's painted scenery.
- Persistence logic is headless and decoupled from Three.js rendering and browser UI.
- Before handing off to [Mode 2 racing](../../mode-2/spec.md), the shell selects
  and validates the saved city snapshot against the [Grid](../grid/spec.md)
  and [Race markers](../race-markers/spec.md) prerequisites.

## Scenarios

```gherkin
Feature: Saved cities

  Scenario: Recognize the current saved layouts when opening the city sheet
    Given the library has an edited starter city, another non-empty city that has changed since the sheet was last opened, and an empty city
    When the player opens the saved-city sheet in City Builder
    Then each entry shows its city name
    And each non-empty city's thumbnail depicts that entry's own current saved layout, including its latest saved edits
    And the empty city shows a distinct empty-city placeholder in place of a layout thumbnail

  Scenario: Switch cities through the sheet without changing their identities
    Given the player has edited a city and the edit has auto-saved
    When the player selects another city from the saved-city sheet
    Then that entry's saved layout opens for editing, including when the entry is the starter city
    When the player reopens the sheet and selects the first city
    Then the first city opens with its saved edits under the same identity, with no duplicate entry

  Scenario: Create a city from the sheet
    Given the saved-city sheet is open
    When the player creates a city with a name
    Then a distinct empty city with that name is saved and opened for editing without altering existing cities

  Scenario Outline: Restore defaults from the saved-city sheet
    Given the starter has saved edits and a custom city is open in Builder
    When the player chooses "<action>" in Saved cities
    Then a confirmation explains which edits and cities will be lost
    When the player cancels
    Then the open city and all saves remain unchanged
    When the player repeats the action and confirms
    Then the original race-ready starter city opens in Builder
    And after reloading the starter is still restored and custom cities are <result>

    Examples:
      | action               | result         |
      | Restore starter city | unchanged      |
      | Reset all cities     | deleted        |

  Scenario: Preloaded starter city is immediately race-ready on first launch
    Given the game is launched for the first time with no prior local save data
    When the saved cities library is initialized
    Then the library contains a race-ready preloaded starter city with placed road blocks, a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot
    And the north boulevard stands one step above the lower streets with three one-step approaches
    And a separate four-step cliff leaves the checkpoint route open
    And reachable approaches connect two ordinary roads that cross at steps 3 and 7
    And the starter's race markers occupy eligible road cells outside the stacked crossing
    And the layout includes expanded flat roads, approved scenery and generated buildings
    And painted Woodland follows the western valley hillsides and extends beyond the outer streets
    And painted Industrial lots add warehouses and service yards near the pumping station and works
    And the town centre keeps its shops and homes, with the workshop, terminal and grandstand framing the pit straight

  Rule: The current map is the last city opened in Builder this session, or the starter before any city has been opened

    Scenario Outline: Supply the starter as the current map on a fresh launch
      Given no city has been opened in Builder this app session
      And the current starter city is <starter>
      When the launch menu appears
      Then the app supplies that starter layout as the current map for the preview

      Examples:
        | starter                                      |
        | the preloaded layout on a clean profile      |
        | the starter layout including its saved edits |

  Rule: Time Trial uses the latest saved layout and markers of the current map

    Scenario: Start Time Trial on a fresh launch
      Given no city has been opened in City Builder this app session
      And the current starter city snapshot is race-ready
      When the player chooses 1 Player and selects a car
      Then a solo race starts on the current starter city, including any saved edits, without creating a city save

    Scenario: Open Time Trial on the current save of the last city opened this session
      Given this app session the player opens race-ready saved city A and then race-ready saved city B in City Builder
      And both cities differ from the starter city
      And city B's current save includes a route checkpoint added since it was last opened in Builder
      When the player returns to the launch menu
      Then city B is the current map supplied for the preview
      When the player chooses 1 Player and confirms a car choice
      Then Time Trial uses city B's current saved layout and markers, including the added checkpoint in its saved order
      And it uses neither the earlier version of city B, city A, nor the starter city

  Rule: Split-screen and Track Builder use the starter city, including its saved edits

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

  Rule: Use compatible saves as they are during pre-alpha

    Scenario: Reopen a compatible library after a game or spec change
      Given local storage contains an edited starter and custom cities that the game can read
      When the game opens the library
      Then all cities keep their saved identities, layouts and markers
      And opening the library does not write to storage

    Scenario: Start fresh with an incompatible library
      Given the stored library uses an unsupported format
      When the game opens the library
      Then the player can build and race with the fresh starter
      And the old library remains untouched until the player saves a change
      And that save replaces only the saved-city library

    Scenario: Open a library that includes a retired piece
      Given one city uses a retired block piece and other cities still load
      When the game opens the library
      Then the incompatible city is skipped and the other cities keep their saved layouts
      And if the incompatible city was the starter, the fresh starter takes its place
      And opening the library does not write to storage

    Scenario: Avoid overwriting changes from another tab
      Given the player has the library open
      When another tab writes an incompatible library
      Then the open tab refuses to overwrite it

  Rule: Saved edits round-trip across sessions

    Scenario: Auto-save edits in place to an existing city across sessions
      Given a player opens an existing saved city from the library
      When the player modifies its blocks, ground paint, or race markers and reloads the library in a later session
      Then that saved city reflects the updated blocks with their rotations, ground paint, and race markers with route-checkpoint order preserved
      And the edit did not create a duplicate city entry

    Scenario: Reload a single-cell replacement from the expanded kit
      Given a saved city has an expanded-kit flat road or scenery piece at a single-cell placement
      When the player makes a valid single-cell replacement with another expanded-kit piece at a different rotation and later reopens the city
      Then the replacement returns at the saved placement and rotation with its corresponding ground footprint
      And the former piece does not return

    Scenario: Persist a newly created city across sessions
      Given a player creates a new city in the library and places road blocks, a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot
      When the library is reloaded in a later session
      Then the newly created city is present with the same road blocks and race markers and its route-checkpoint order preserved

  Rule: Elevation round-trips with the city layout

    Scenario: Reopen a hillside start and a crossing with two checkpoints
      Given a city has Start / Finish on a ramp and consecutive route checkpoints on different decks of the same crossing
      When the city auto-saves and the player reopens it in a later session
      Then Start / Finish keeps its recorded road step and follows the ramp surface
      And both checkpoints keep their cells, decks and order

    Scenario: Reopen the edited starter crossing
      Given the player paints the terrain beneath the starter's crossing and the edit auto-saves
      When the player reopens the starter in a later session
      Then the terrain retains its new paint and both road decks keep their original heights and joins
      And the starter keeps its identity and race markers in their saved order

    Scenario: Save erasing and restoring one deck of a crossing
      Given two roads cross at steps 0 and 4 above painted terrain
      And each carries a route checkpoint at the crossing, numbered 1 and 2 respectively
      When the player erases the step 0 road and undoes the erase
      Then both decks are present in Builder and in the saved city
      And both checkpoints have their original road steps and numbers
      When the player redoes the erase and reopens the city
      Then only the step 4 road remains at the crossing
      And its position, piece, rotation, height and joins are preserved along with the terrain paint
      And its checkpoint stays on step 4 and is numbered 1

    Scenario Outline: Reload an elevation layout
      Given a city layout includes <feature>
      When the layout is saved and reloaded
      Then every stored terrain corner and road deck retains its position and height
      And each sloped deck retains both of its endpoints and its uphill direction
      And the city keeps its identity, block placements and rotations, and race markers with checkpoint order

      Examples:
        | feature                                                              |
        | a sloped road rising east from step 1 to 2                           |
        | a plateau with all four terrain corners at step 20                   |
        | a four-step cliff between flat terrain tiles at steps 0 and 4        |
        | a level bridge deck at step 7 crossing a valley road deck at step 3  |
        | two unfinished routes at steps 0 and 4 with separate open ends       |

    Scenario Outline: Reject malformed elevation before replacing a good save
      Given a city has a valid saved layout
      When a replacement layout is submitted with <invalid_elevation>
      Then the save is rejected and the previously saved layout can still be reopened intact

      Examples:
        | invalid_elevation                          |
        | a terrain corner at step -1                |
        | a road deck at step 21                     |
        | a race marker at step 21                    |
        | a fractional terrain corner height         |
        | a tile missing a corner height             |
        | a slope with a fractional endpoint         |
        | a slope with low and high endpoints reversed |
        | a slope with a non-cardinal direction      |
```
