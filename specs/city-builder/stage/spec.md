---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T08:41:30Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T08:41:30Z" # Placement guides and target feedback only
  - by: human:ville-takanen
    at: "2026-12-23T08:30:56Z" # Inactive cells and paint preview only
  - by: human:ville-takanen
    at: "2026-12-23T07:17:26Z" # Terrain editing link and city terminology only
  - by: human:ville-takanen
    at: "2026-12-23T07:15:50Z" # Navigation link and shared projection only
---

# Stage

## Context

In [City builder](../spec.md), players need a readable view of the miniature city to inspect streets and place pieces directly on the grid. [Pan, zoom and rotate](pan-and-zoom/spec.md) covers mouse, keyboard and touch navigation. The [art direction](../../../DESIGN.md) guides how the city looks from above and from the road.

Buildings help players recognise a street they built when they drive through it. A player can choose a building style repeatedly to fill a neighbourhood, then edit one lot without changing the appearance of its neighbours.

Readable banks and cuts let players trace the grade from above and anticipate the bend from the car. The [terrain art direction](../../../DESIGN.md#terrain-at-racing-speed) guides their treatment.

Selective bloom gives dusk lights a soft halo while preserving the contrast of pale stone and ink. Atmospheric perspective gives the miniature city a sense of depth while keeping streets and structures crisp for editing.

## Blueprint

The stage renders the current city layout from [Grid](../grid/spec.md) and marker locations from [Race markers](../race-markers/spec.md), and targets grid placement using the active selection from [Toolbar](../toolbar/spec.md).

- The stage presents the city using the shared cel rendering pipeline (`createGraphicStyle`):
  - The renderer supports separate silhouette and interior line weights on structures and props, with `0 px` outer hulls on flat ground/road tiles and smooth cel shading with silhouette-only outlines (`0` interior wireframe creases) on autumn foliage.
  - Crisp pale architectural stone pavements (never brown/sepia) against deep slate asphalt and emerald parkland ground with a subtle warm dusk border fade and no kraft-board base.
  - Low-angle near-sunset directional sunlight casting anti-aliased cel shadows across streets, buildings, and foliage paired with twilight hemisphere fill and a sunset sky gradient.
- Off-grid Kenney foliage is non-interactive scene dressing and does not alter grid state or placement targeting. Trees placed from the palette, by contrast, are editable catalog blocks.
- For ordinary single-cell edits, hovering a targetable cell with a block selected shows a translucent 3D preview snapped to the cell with the active placement rotation. Clicking uses the same cell and orientation, including for ordinary single-cell replacement.

### Post-processing

- Selective bloom uses a luminance threshold. Emissive shop windows, gantry lights, headlights, crimson tail-light bars, and the sun disc cast soft halos when in view. Sunlit walls, pavements, and two-weight ink outlines retain crisp edges at every depth and contribute no bloom of their own.
- The shared atmospheric perspective model gradually lowers the contrast and saturation of distant scenery as it takes on the twilight palette. Distant ink becomes lighter and takes on the same atmospheric tint. The scene uses no optical blur at any depth.
- Builder and [Mode 2](../../mode-2/spec.md) use the same locked Northern Dusk post-processing preset, with per-view atmospheric fade settings. [Look-Dev](../../../lookdev.html) uses that preset as its tuning baseline and keeps live specimen settings separate from the locked values.

### Architecture

- Rendering, placement targeting, placement previews and marker labels use the same camera projection.
- The stage does not own city layout, marker, or persistence state; it reads from and targets the headless domain models. For placements and replacements involving expanded footprints, the valid preview and the commit use the same [Grid](../grid/spec.md)-validated position and orientation. The marker tool targets the marked cell and road deck and uses [Race markers](../race-markers/spec.md) eligibility, independently of the block edit target.
- Stage previews and submits start-light gantry placements that straddle a road as add-only edits, never as replacements.
- The stage and [Mode 2 racing](../../mode-2/spec.md) share their renderer configuration (`NoToneMapping`, `SRGBColorSpace`, `PCFShadowMap`) and cel/ink/shadow/sky pipeline. [Look-Dev](../../../lookdev.html) uses the shared dusk pipeline as a tuning reference and can override specimen settings.
- Look-Dev, Builder, and Mode 2 share lightweight Three.js WebGL rendering for selective bloom and atmospheric perspective with no new third-party dependencies. The shared WebGL treatment is the sole source of these effects in Look-Dev. Software WebGL, including SwiftShader, automatically draws the ordinary cel scene with both effects bypassed. Each owning view releases replaced post-processing targets and passes on resize and disposes its remaining post-processing resources on unmount.
- The shared procedural sky fragment shader blends distant silhouettes into the horizon mist using `sunsetBlend`, without adding draw calls beyond the existing sky draw.
- For each view draw, the shared outline shader's `uViewportSize` uses the width and height of the actual viewport being drawn: the Stage or solo viewport, or the individual race pane for either side-by-side or stacked split-screen. A split-pane draw does not use the full canvas size or the other pane's dimensions. This keeps contour weights consistent across layouts.
- The stage supports editing existing cities (such as the starter city or a reloaded city) as well as newly built layouts.

### Constraints

- Vendored CC0 Kenney asset kits (Road Block Kit plus Nature, city, and racing kits) retain each kit's `License.txt`, code provenance metadata (such as [src/city/catalog.ts](../../../src/city/catalog.ts)), and credit in [README.md](../../../README.md).
- Placed vendored blocks render with the model defined by the grid catalog. Expanded flat roads and scenery use the shared `createGraphicStyle` pipeline in Builder and Mode 2, using the original Kenney sRGB colours as inputs. The approved pale-stone pavement grade is applied in the shared pipeline, not baked into the assets, and applies to pavement paint.
- Builder and Mode 2 use the same [building generator](../../../src/city/buildings.ts) and shared rendering pipeline. City identity, cell and selected style determine the geometry and base materials. The [Grid](../grid/spec.md) placement supplies the orientation and ground footprint. Lighting and camera occlusion are specific to each view.

## Scenarios

```gherkin
Feature: Stage

  Scenario: Inspect elevated streets and terrain in Builder and racing
    Given the city has a plateau with sloping roads and a cliff
    When the player views the same terrain in Builder and a race
    Then grass follows connected hills without visible tile seams or alternating triangle bands
    And the road surface meets the plateau without cracks or duplicate faces
    And natural cliff faces show broad slate planes, deep diagonal fractures and a thin soil crest
    And a road at the foot of a rock cut has concrete panels along the base while urban cuts have full retaining walls
    And the lane, usable shoulder and approach to the bend remain readable
    And props and race markers sit at their supporting heights
    And the same terrain detail appears after reopening the city without changing placement targets or driving contact

  Scenario: Compare one terrain bend at driving and Builder heights in Look-Dev
    Given Look-Dev shows a bend with a graded approach, a rock cutting, a short retaining edge and a drop
    And the specimen uses the game’s car, road, terrain and shared dusk rendering
    When the designer views the same bend at low chase, elevated chase and Builder height
    Then the road edge leads through the turn from both chase views and the grade is visible from above
    And the designer can compare the live frame with the rock-cut reference alongside it

  Scenario: Render road surfaces and ground paint together
    Given a road crosses level ground with grass on one side and pavement on the other
    When the player views the street in Builder or a race
    Then the road is flush with grass and the pavement is 0.01 world units higher than the local terrain plane
    And the pavement meets the road at a shallow curb without covering the road surface
    And the road joins cleanly to aligned neighbouring roads

  Scenario: Distinguish inactive ground from painted Grass
    Given an empty cell with no saved terrain tile lies between two painted Grass cells
    When the player views the city in Builder
    Then the inactive cell's grass appears halfway between its normal colour and sepia
    And the painted cells retain their normal colour
    And the tint follows the grid cell even where neighbouring surface contours cross its edge

  Scenario: Preview and activate an empty cell with Grass
    Given the Grass tool is active over an inactive cell
    When the player previews the cell
    Then the preview shows Grass in its normal colour
    And moving away without painting restores the tint
    When the player paints the cell with Grass and moves away
    Then the cell retains its normal colour
    When the player undoes that stroke
    Then the inactive tint returns

  Scenario: Keep the inactive tint in Builder only
    Given a race-ready city contains inactive cells
    When the player launches a race
    Then those cells show their normal ground colours without the Builder tint

  Scenario: Target the terrain beneath a road when painting
    Given a ground paint tool is selected on the editable Stage
    When the player points at a road
    Then the Stage highlights the snapped terrain cell beneath that point
    When the player clicks
    Then the selected paint is applied to that terrain cell

  Scenario: Target terrain through a bridge crossing
    Given a ground paint tool is selected over two stacked road decks
    When the player points at the crossing and paints
    Then the preview and paint target the terrain cell beneath both decks
    And the paint is visible on the exposed terrain below the span

  Scenario Outline: Fit the bridge structure to the current layout
    Given an elevated road spans a lower road
    When the layout is <event>
    Then Builder and racing show supports reaching the current terrain
    And guardrails protect exposed deck edges
    And supports and guardrails leave the lower lane and both routes' connected exits clear

    Examples:
      | event                     |
      | opened for the first time |
      | changed by a valid edit   |
      | reopened from a save      |

  Scenario: Target a road on the elevated boulevard
    Given the player is editing the elevated starter using automatic ground placement
    When the player points at a raised road or an approach
    Then the preview and edit target agree with the visible surface
    And a valid replacement follows the terrain at that location

  Scenario: Reveal and inspect a lower road deck
    Given a road at step 7 crosses a road at step 3
    When the player selects road step 3 with no placement tool active
    Then the upper road and its bridge structure fade so the lower road is visible and targetable
    When the player points at the lower road
    Then the stage identifies the lower road and displays its step and height
    When the player returns to automatic ground placement
    Then the upper road and its bridge structure return to their normal appearance

  Scenario Outline: Target only the selected road deck
    Given a road at step 4 crosses a road at step 0
    And the player has selected explicit road step 0
    When the player points at the lower road with <tool>
    Then the upper road and its bridge structure fade and the edit preview targets the lower road
    When the player commits the edit
    Then <result>
    And the upper road and terrain paint are preserved

    Examples:
      | tool                  | result                                          |
      | a compatible road     | the new road replaces the lower road at step 0  |
      | Erase                 | only the lower road is erased                   |

  Scenario: Preview a rotated ramp at the selected step
    Given the player has selected a straight road at explicit step 3 with a one-step rise
    When the player rotates the ramp to rise east and points at a valid location
    Then the preview rises from step 3 to step 4 in that direction
    And its uphill exit shows east, step 4 and its height in metres

  Scenario: Inspect a ramp using its lower endpoint
    Given a placed ramp rises from step 3 to step 4
    And the player has selected explicit road step 3 with no placement tool active
    When the player points at the ramp toward its higher end
    Then the stage identifies the ramp on step 3 and displays its uphill exit at step 4

  Scenario: Preview post-processing changes in Look-Dev
    Given a hardware-rendered Look-Dev specimen contains lights of different brightness and geometry at different depths
    When the designer adjusts bloom threshold, bloom strength, bloom radius, atmospheric fade start, and atmospheric fade strength one at a time
    Then each adjustment immediately updates the specimen through the shared WebGL treatment
    And atmospheric fade start and atmospheric fade strength are the panel’s only depth controls
    And the threshold changes which lights glow, strength changes halo intensity, and radius changes halo spread
    And fade start changes where the atmospheric fade begins and fade strength changes how strongly distant colours pick up the atmospheric tint
    And silhouettes and interior ink lines remain crisp at all distances
    When the designer opens Builder and Mode 2 after changing the specimen settings
    Then each game view still draws with the locked preset and its own atmospheric fade settings

  Scenario: Separate emissive bloom from sunlit surfaces in Builder
    Given a hardware-rendered Builder view shows an emissive light beside a sunlit wall and pavement
    And the city contains buildings at different distances
    When the stage draws the street
    Then the light casts a halo while the wall and pavement do not
    And distant buildings lose contrast and saturation while their edges stay in focus
    And nearby placement detail retains its colour and contrast

  Scenario: Draw the Builder view on software WebGL
    Given Builder uses SwiftShader
    When the player targets a cell with a selected block
    Then the ordinary cel scene and the snapped placement preview are visible with bloom and atmospheric perspective bypassed

  Scenario: Keep the city visible through placement guides
    Given the Builder displays a snapping grid
    When the player moves the pointer across the grid
    Then fine lines trace the terrain or the selected road height
    And cells have no filled pads, inset frames or centre crosses
    And a highlighted outline marks the targeted cell without obscuring the preview

  Scenario: Distinguish a rejected placement
    Given the player is previewing a piece on a valid cell
    When the player points at a visible cell where that piece cannot be placed
    Then the valid preview disappears and the Stage indicates that placement is blocked
    And clicking the cell leaves the city unchanged

  Scenario: Target ordinary single-cell placement with an active selection
    Given the stage is presenting a city layout
    And an ordinary single-cell road block is selected in the toolbar
    When the player hovers an allowed cell for an ordinary single-cell edit
    Then a translucent 3D preview shows the selected piece and its active orientation at that location
    When the player clicks that location
    Then the stage requests placement at the previewed cell and rotation
    And the rendered city reflects the updated grid state

  Scenario: Render Northern Dusk graphic cel scenery without changing editable grid placement
    Given the stage is presenting a city layout in the shared Northern Dusk graphic cel scene
    When the player inspects the city and targets an allowed grid location for placement
    Then Kenney structures and foliage render with graphic cel shading, active directional cast shadows, smooth silhouette-only foliage outlines, pale stone pavements, and no kraft-board base
    And decorative foliage does not alter the editable grid or block valid placement targeting

  Scenario: Place at the validated preview transform after turning the piece
    Given the player is previewing a placement or replacement involving an expanded footprint
    When the player turns the selected piece to an orientation that fits
    Then the translucent 3D preview shows the position and orientation validated by Grid
    When the player confirms that preview without changing the target, rotation, or layout
    Then the edit commits at that same position and orientation

  Scenario: Do not commit a placement that becomes blocked when turned
    Given the player is previewing a valid placement involving an expanded footprint
    When the player turns the selected piece so it overlaps the occupied ground of a piece that would remain
    Then the stage does not present the turned placement as valid
    When the player clicks to place it
    Then the city remains unchanged

  Scenario: Preview and place a start-light gantry over an existing road
    Given the Racing Kit start-light gantry is selected on an editable stage
    When the player hovers over an existing road at a placement where the beam straddles the road and both posts are on unoccupied ground
    Then the stage shows a valid translucent preview of the gantry straddling the road
    When the player confirms without changing the target, rotation, or layout
    Then the gantry is placed at the previewed position and orientation and the road is unchanged

  Scenario Outline: Refuse gantry placement when a post overlaps occupied ground
    Given the Racing Kit start-light gantry is selected on an editable stage
    When the player hovers a placement with the beam over an existing road and a post overlapping <occupied_ground>
    Then the stage does not present the placement as valid
    When the player clicks to place it
    Then no gantry is placed and all existing pieces and markers are unchanged

    Examples:
      | occupied_ground                        |
      | the road's occupied ground             |
      | a neighbouring piece's occupied ground |

  Scenario Outline: Erase the piece targeted on an editable stage
    Given the pointer targets an occupied part of a placed block on an editable stage
    When the player <action>
    Then the stage requests removal of the whole piece that owns the targeted part

    Examples:
      | action                     |
      | clicks with Erase selected |
      | right-clicks               |

  Scenario Outline: Edit the whole roundabout from its occupied overhang
    Given an assembled roundabout extends into a cell beyond its grid anchor on an editable stage
    When the player <action>
    Then the stage requests <edit> of the whole roundabout, not an edit of the underlying cell

    Examples:
      | action                                                | edit        |
      | clicks the occupied overhang with a valid replacement | replacement |
      | clicks the occupied overhang with Erase selected      | removal     |
      | right-clicks the occupied overhang                    | removal     |

  Scenario: Do not erase a roundabout from empty ground
    Given genuinely empty ground lies in a cell touched by an assembled roundabout
    When the player clicks that ground with Erase selected or right-clicks it on an editable stage
    Then no piece is removed

  Scenario Outline: Keep otherwise valid empty-ground placements targetable around an expanded piece
    Given Grid validates a placement on empty ground without removing the placed expanded piece
    And the target is <location>
    When the player hovers that target
    Then the stage targets the empty ground and previews at the Grid-validated position and orientation
    When the player confirms it without changing the target, rotation, or layout
    Then the selected piece is placed at that same position and orientation without removing the expanded piece

    Examples:
      | location                                                                   |
      | inside the placed piece's bounding rectangle                               |
      | outside that rectangle but in a cell touched by the placed piece           |

  Scenario Outline: Paint with a primary-button drag on the editable Stage
    Given <tool> is selected on the editable Stage
    And the drag path contains several cells eligible for that tool
    When the player presses the primary pointer button on the Stage, drags across those cells including a return to one earlier cell, and releases
    Then eligible snapped cells are edited as the pointer visits them
    And fast strokes fill intervening eligible cells along the pointer path using the same occlusion checks
    And each snapped cell is edited at most once in the stroke
    And each edit uses the same targeting and validation as a click with that tool
    And the released stroke is one [City Builder history edit](../spec.md#scenarios) if it changed the city

    Examples:
      | tool                                        |
      | a placeable piece at the displayed rotation |
      | Erase                                       |
      | Paint Grass                                 |
      | Paint Pavement                              |

  Scenario: Read a terrain edit in metres
    Given the player selects Flatten at step 4 beside a step 3 hill
    When the player points at a tile at step 0
    Then the preview identifies the target as step 4 at 6 m
    And the preview follows the rounded ground where the proposed edit blends into neighbouring tiles

  Scenario: Preview the whole proposed terrain sculpting stroke
    Given Raise, Lower, Flatten, or Smooth is selected on the editable Stage
    Then fine grid lines follow the ground and leave the terrain visible between them
    When the player drags with the primary pointer button held
    Then the Stage previews the proposed heights across the stroke and the resulting surface on every affected neighbouring tile
    And the stroke is distinct from affected neighbours, with both ends of a Smooth approach marked
    And the player can tell when a proposal will be rejected
    And the city keeps its original heights throughout the drag
    When the player releases the stroke
    Then the Stage submits the whole proposal for a single edit under the [Grid sculpting rules](../grid/spec.md#scenarios)
    And a valid stroke keeps the proposal framing on release when the edited ground still fits

  Scenario Outline: Protect ineligible locations during clicks and painting
    Given the Stage is editable
    When the player clicks, starts a drag or continues a stroke over <location>
    Then no edit occurs at that location or through it
    And a press on an interactive overlay cannot start a stroke

    Examples:
      | location                                                 |
      | a position outside the canvas or grid                    |
      | an area covered by a toolbar or other interactive overlay |
      | a cell hidden behind 3D geometry under normal targeting   |
      | a target rejected by the Grid                            |

  Scenario: Interrupt a paint stroke
    Given a paint stroke has already changed two cells
    When the pointer is cancelled or capture is lost before release
    Then painting stops and the two changes remain saved as one undoable edit

  Scenario: Use a click to place a race marker
    Given a race marker tool is selected on the editable Stage
    When the player makes a primary-button drag across cells eligible for that marker
    Then no marker is placed or moved
    When the player clicks an eligible cell
    Then the marker is placed there under the Race markers rules

  Scenario: Select a deck to place and inspect markers at a crossing
    Given the route checkpoint tool is selected and two unmarked roads cross at steps 3 and 7
    When the player targets the crossing in automatic ground placement
    Then the stage asks the player to choose a road height and a click leaves the crossing unmarked
    When the player selects road step 3 and clicks the lower road at the crossing
    Then the upper road and bridge structure fade and the checkpoint is placed on the lower road
    When the player selects road step 7 and clicks the upper road at the crossing
    Then a second checkpoint is placed on the upper road
    And the stage shows the selected deck's checkpoint number at the crossing
    When the player selects road step 3 again
    Then the stage shows the lower deck's checkpoint number at the crossing

  Scenario: Keep camera gestures from painting
    Given a placeable piece, Erase, or a ground paint tool is selected
    When the player performs a supported camera gesture
    Then the gesture moves the camera as usual and leaves the city unchanged

  Scenario: Draw the approved flat kit and scenery with their shared ink treatments
    Given a city contains connected flat road and terrain blocks and approved foliage, rocks, and Racing Kit props
    When the city is viewed in City Builder, Time Trial, or either split-screen pane
    Then flat roads and terrain use the ground role with a 0 px outer hull, crisp welded curb creases, and no ink seams between tiles
    And autumn and evergreen trees use the foliage role with smooth-normal silhouettes and no interior crease ink
    And rocks, barriers, and pylons use prop silhouettes while the start-light gantry and covered grandstand use structure silhouettes, all with smooth normals
    And the start-light gantry shows a subtle red glow

  Scenario: Use a building style along a street
    Given a street has several vacant level lots
    When the player places the same building style along the street
    Then the buildings share the selected style but vary in shape or base colour

  Scenario: Keep a neighbouring building recognisable after an edit
    Given two adjacent cells contain generated buildings
    When the player replaces one of them with a different style
    Then the other building retains its shape, base colours and orientation

  Scenario: See the layered sunset horizon
    Given the sunset horizon is in frame in City Builder, Time Trial, or either split-screen pane
    When the shared sky is drawn at dusk
    Then two or three layers of distant hill and pine-ridge silhouettes recede into the horizon mist beneath the sunset gradient

  Scenario: Cast shadows across a street
    Given a building stands between the directional light and part of a street
    When the stage renders the street
    Then the building casts a shadow on the part of the street it shields from the light

  Scenario: Distinguish cel highlights from rim light
    Given a hero car or glossy surface is visible at an angle that catches both specular and rim light
    When the shared dusk cel pipeline draws that view
    Then crisp specular highlights on the surface remain distinct from the rim light along its silhouette

  Scenario: Recognise a saved building in Builder and racing
    Given the player has placed and rotated a generated building
    When the player reopens the city and races it in Time Trial and split-screen
    Then the building has the same shape, base colours and orientation in Builder and each race view

  Scenario: Keep the whole building together during a chase camera cutaway
    Given a building obscures the followed car in a chase view
    When the camera cuts away or fades the building
    Then all visible parts of the building and their outlines are cut away or faded together
    And no detached outline remains visible

  Scenario: Keep directional shadows crisp at chase height
    Given Mode 2 renders a street from its low chase camera
    When directional sunlight casts shadows across the visible street and buildings
    Then the cast shadows retain crisp, anti-aliased edges at chase distance
```
