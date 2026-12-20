---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-20T15:15:16Z"
verified: []
---

# Saved cities

## Context

Players should be able to race or start editing immediately on launch without building from scratch, maintain multiple saved cities across browser sessions, and keep edits automatically without manual save steps ([City builder](../spec.md)). Names and current layout thumbnails help players recognize the city they want to reopen. Separating persistence from rendering and UI keeps storage behaviour testable in isolation.

## Blueprint

- City builder maintains a local library of saved cities across sessions.
- On first launch, the library includes a race-ready preloaded starter city containing placed road blocks from [Grid](../grid/spec.md) and a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot from [Race markers](../race-markers/spec.md), so players can jump straight into racing or start editing right away.
- Edits to an open city auto-save in place to that city, replacing its previous saved state rather than creating a copy.
- Saved cities persist all placed [Grid](../grid/spec.md) blocks with their rotations and all [Race markers](../race-markers/spec.md) with route-checkpoint order across sessions. A block replacement or erase and its marker changes are saved together.
- Persistence logic is headless and decoupled from Three.js rendering and browser UI.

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

  Scenario: Preloaded starter city is immediately race-ready on first launch
    Given the game is launched for the first time with no prior local save data
    When the saved cities library is initialized
    Then the library contains a race-ready preloaded starter city with placed road blocks, a Start / Finish checkpoint, at least one route checkpoint, and at least one Repair slot
    And the north boulevard stands one step above the lower streets with three one-step approaches
    And a separate four-step cliff leaves the checkpoint route open
    And the layout includes expanded flat roads, approved scenery and generated buildings

  Scenario: Keep older saved cities when the preloaded layout changes
    Given the library already contains saved cities, including an edited starter with the existing underpass or raised terrain
    When the player reopens the library with the expanded kit available
    Then the saved layouts remain editable in place, without substituting the new preloaded layout for the edited starter
    And their identities, road and scenery placements and rotations, and race markers with checkpoint order are preserved

  Scenario: Auto-save edits in place to an existing city across sessions
    Given a player opens an existing saved city from the library
    When the player modifies its blocks or race markers and reloads the library in a later session
    Then that saved city reflects the updated blocks with their rotations and race markers with route-checkpoint order preserved
    And the edit did not create a duplicate city entry

  Scenario: Reload a single-cell replacement from the expanded kit
    Given a saved city has an expanded-kit flat road or scenery piece at a single-cell placement
    When the player makes a valid single-cell replacement with another expanded-kit piece at a different rotation and later reopens the city
    Then the replacement returns at the saved placement and rotation with its corresponding ground footprint
    And the former piece does not return

  Scenario: Reload a rotated assembled roundabout with its joins intact
    Given a saved city has road approaches that line up with the assembled roundabout at a non-zero rotation
    When the player places the assembled roundabout at that rotation so it joins those approaches and later reopens the city
    Then the roundabout returns at the same position and orientation as committed
    And its footprint covers the same ground and the same road openings still join the same approaches

  Scenario: Persist a newly created city across sessions
    Given a player creates a new city in the library and places road blocks, a Start / Finish checkpoint, ordered route checkpoints, and a Repair slot
    When the library is reloaded in a later session
    Then the newly created city is present with the same road blocks and race markers and its route-checkpoint order preserved

  Rule: Elevation round-trips with the city layout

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

    Scenario Outline: Reject malformed elevation before replacing a good save
      Given a city has a valid saved layout
      When a replacement layout is submitted with <invalid_elevation>
      Then the save is rejected and the previously saved layout can still be reopened intact

      Examples:
        | invalid_elevation                          |
        | a terrain corner at step -1                |
        | a road deck at step 21                     |
        | a fractional terrain corner height         |
        | a tile missing a corner height             |
        | a slope with a fractional endpoint         |
        | a slope with low and high endpoints reversed |
        | a slope with a non-cardinal direction      |

  Rule: Recognized legacy layouts open at step zero

    Scenario: Open a flat save without elevation data
      Given a saved city uses the legacy flat layout format
      When the library opens the city
      Then its implicit terrain corners and flat road decks are at step 0
      And the city keeps its identity, block placements and rotations, and race markers with checkpoint order

  Rule: Saved cities with legacy suburban houses still open for editing and racing

    Scenario Outline: Edit a saved city containing a legacy house
      Given a valid saved layout with a house of ID <house_id>, whether a custom city or an edited starter
      And the saved blocks have no elevation value
      When the player opens the city in City Builder
      Then the house appears as an editable generated building at its original cell and rotation without requiring the old house asset or an elevation value
      And the replacement building remains at step 0
      And the city keeps its identity, all other blocks with their rotations, and all race markers with checkpoint order
      And reopening the same saved layout yields the same replacement

      Examples:
        | house_id        |
        | building-type-a |
        | building-type-c |
        | building-type-h |
        | building-type-i |

    Scenario Outline: Drive a saved course containing legacy houses
      Given <course> is a race-ready saved city with legacy suburban houses and no block elevation values
      When the player starts a race on that city <entry> and drives the course
      Then the race uses the same generated replacements at the same cells and rotations as opening that save for editing
      And no old house assets or elevation values are required
      And the race uses that city's identity, other blocks with their rotations, and all race markers with checkpoint order intact
      And clearing those checkpoints in order and returning to Start / Finish completes the run

      Examples:
        | course            | entry                                                          |
        | an edited starter | via 1 Player on fresh launch without opening City Builder      |
        | an edited starter | via 2 Player on fresh launch without opening City Builder      |
        | a custom course   | via 1 Player after opening that city and returning to the menu |
        | a custom course   | via Race in City Builder                                       |
```
