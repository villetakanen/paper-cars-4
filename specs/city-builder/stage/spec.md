---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-21T19:24:04Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-21T19:24:04Z"
---

# Stage

## Context

In [City builder](../spec.md), players need a readable view of the miniature city to inspect streets and place pieces directly on the grid. Presenting the city in a **Northern Dusk × Shirow-Ghibli graphic cel** miniature scene — crisp pale stone pavements, luminous twilight shadows, directional cast shadows, smooth silhouette-outlined autumn foliage, and a sunset sky fading into deep emerald parkland without a kraft-board base — gives the miniature city a modern, cohesive arcade look, while keeping the stage strictly as a presentation and targeting surface prevents Three.js rendering and browser input from absorbing headless city state.

The approved [Look-Dev Tile 05 façade and street canyon](../../../docs/design-notes/references/lookdev-05-street-canyon.png) anchors generated architecture so the city reads as well at chase distance as it does from above.

Readable banks and cuts let players trace the grade from above and anticipate the bend from the car. The [terrain art direction](../../../DESIGN.md#terrain-at-racing-speed) guides their treatment.

Selective bloom gives dusk lights a soft halo while preserving the contrast of pale stone and ink. Atmospheric perspective gives the miniature city a sense of depth while keeping streets and structures crisp for editing.

## Blueprint

The stage renders the current city layout from [Grid](../grid/spec.md) and marker locations from [Race markers](../race-markers/spec.md), and targets grid placement using the active selection from [Toolbar](../toolbar/spec.md).

- The stage presents the city using the shared **Northern Dusk × Shirow-Ghibli graphic cel** pipeline (`createGraphicStyle`):
  - Two-weight dark slate-indigo ink on 3D structures and props (outer silhouette hulls + crisp inner technical creases), with `0 px` outer hulls on flat ground/road tiles and smooth cel shading with silhouette-only outlines (`0` interior wireframe creases) on autumn foliage.
  - Crisp pale architectural stone pavements (never brown/sepia) against deep slate asphalt and emerald parkland ground with a subtle warm dusk border fade and no kraft-board base.
  - Low-angle near-sunset directional sunlight casting anti-aliased cel shadows across streets, buildings, and foliage paired with twilight hemisphere fill and a sunset sky gradient.
- Off-grid Kenney foliage is non-interactive scene dressing and does not alter grid state or placement targeting. Trees placed from the palette, by contrast, are editable catalog blocks.
- For ordinary single-cell edits, hovering a targetable cell with a block selected shows a translucent 3D preview snapped to the cell with the active placement rotation. Clicking uses the same cell and orientation, including for ordinary single-cell replacement.

### Post-processing

- Selective bloom uses a luminance threshold. Emissive shop windows, gantry lights, headlights, crimson tail-light bars, and the sun disc cast soft halos when in view. Sunlit bone walls, pavements, and two-weight ink outlines retain crisp edges at every depth and contribute no bloom of their own.
- The shared atmospheric perspective model gradually lowers the contrast and saturation of distant scenery as it takes on the twilight palette. Distant ink becomes lighter and takes on the same atmospheric tint. The scene uses no optical blur at any depth.
- Builder and [Mode 2](../../mode-2/spec.md) use the same locked Northern Dusk post-processing preset, with per-view atmospheric fade settings. [Look-Dev](../../../lookdev.html) uses that preset as its tuning baseline and keeps live specimen settings separate from the locked values.

### Architecture

- The stage does not own city layout, marker, or persistence state; it reads from and targets the headless domain models. For placements and replacements involving expanded footprints, the valid preview and the commit use the same [Grid](../grid/spec.md)-validated position and orientation. The marker tool targets the cell being marked and uses [Race markers](../race-markers/spec.md) eligibility, independently of the block edit target.
- Stage previews and submits start-light gantry placements that straddle a road as add-only edits, never as replacements.
- The stage and [Mode 2 racing](../../mode-2/spec.md) share their renderer configuration (`NoToneMapping`, `SRGBColorSpace`, `PCFShadowMap`) and cel/ink/shadow/sky pipeline. [Look-Dev](../../../lookdev.html) uses the shared dusk pipeline as a tuning reference and can override specimen settings.
- Look-Dev, Builder, and Mode 2 share lightweight Three.js WebGL rendering for selective bloom and atmospheric perspective with no new third-party dependencies. The shared WebGL treatment is the sole source of these effects in Look-Dev. Software WebGL, including SwiftShader, automatically draws the ordinary cel scene with both effects bypassed. Each owning view releases replaced post-processing targets and passes on resize and disposes its remaining post-processing resources on unmount.
- The shared procedural sky fragment shader blends distant silhouettes into the horizon mist using `sunsetBlend`, without adding draw calls beyond the existing sky draw.
- For each view draw, the shared outline shader's `uViewportSize` uses the width and height of the actual viewport being drawn: the Stage or solo viewport, or the individual race pane for either side-by-side or stacked split-screen. A split-pane draw does not use the full canvas size or the other pane's dimensions. This keeps contour weights consistent across layouts.
- The stage supports editing existing cities (such as the starter city or a reloaded city) as well as newly built layouts.

### Constraints

- Vendored CC0 Kenney asset kits (Road Block Kit plus Nature, city, and racing kits) retain each kit's `License.txt`, code provenance metadata (such as [src/city/catalog.ts](../../../src/city/catalog.ts)), and credit in [README.md](../../../README.md).
- Placed vendored blocks render with the model defined by the grid catalog. Expanded flat roads and scenery use the shared `createGraphicStyle` pipeline in Builder and Mode 2, using the original Kenney sRGB colours as inputs. The approved pale-stone pavement grade is applied in the shared pipeline, not baked into the assets, and applies to pavement paint. Generated building blocks render using their [Grid](../grid/spec.md) placement and style.
- All generated building meshes go through the shared `createGraphicStyle` cel/ink/shadow pipeline, using the structure outline weight with smooth-normal hulls and crisp architectural technical creases.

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
    Given the player is editing the elevated starter
    When the player points at a raised road or an approach
    Then the preview and edit target agree with the visible surface
    And a valid replacement follows the terrain at that location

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

  Scenario: Separate emissive bloom from pale stone in the Builder miniature view
    Given a hardware-rendered Builder view shows a lit shop next to sunlit bone walls and pale pavement near the camera
    And the city contains buildings at different scene depths
    When the stage draws the street
    Then the shop windows cast a soft halo and walls, pavement, and ink edges remain crisp at every depth
    And building colours lose saturation and ink lightens with distance as both fade gently through dusty mauve and smoky lavender in the middle distance toward rose grey in the far distance
    And the far scenery reads cooler than the warm peach-apricot sky at the horizon
    And nearby placement detail retains its colour and contrast

  Scenario: Draw the Builder view on software WebGL
    Given Builder uses SwiftShader
    When the player targets a cell with a selected block
    Then the ordinary cel scene and the snapped placement preview are visible with bloom and atmospheric perspective bypassed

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

  Scenario: Read generated architecture from the street and from above
    Given a street made with the Kenney Road Block Kit is lined with varied generated buildings
    When the player views the street from chase distance
    Then the streetscape shows Tile 05's pale walls and framed windows with street-level details such as awnings or lit storefronts
    And the architectural palette, including clear but restrained vermilion and verdigris accents and luminous dusk shadows, complements the Kenney road colours
    And subtle darkening baked into vertical crevices, under eaves, and along wall bases grounds the buildings against the pavement
    When the player inspects the same buildings from above in City Builder
    Then the roof forms are distinguishable
    And across the two views the buildings vary in footprint, storey count, roof form, window rhythm, and street detail rather than repeating one form

  Scenario: See the layered sunset horizon
    Given the sunset horizon is in frame in City Builder, Time Trial, or either split-screen pane
    When the shared sky is drawn at dusk
    Then two or three layers of distant hill and pine-ridge silhouettes recede into the horizon mist beneath the sunset gradient

  Scenario: Read the dusk shadow palette
    Given a dusk scene with shadows on streets and buildings
    When the shared cel pipeline draws that view
    Then the shadows read as deep, slightly desaturated slate-indigo so sunlit ivory walls, vermilion accents, and warm glows stand out

  Scenario: Distinguish cel highlights from rim light
    Given a hero car or glossy surface is visible at an angle that catches both specular and rim light
    When the shared dusk cel pipeline draws that view
    Then crisp specular highlights on the surface remain distinct from the rim light along its silhouette

  Scenario: Reproduce a placed building across views and reloads
    Given a city contains a generated building of a selected style at a grid cell with a recorded rotation
    When the same saved placement is viewed in City Builder before and after reopening, in Time Trial, and in each split-screen pane
    Then the same city identity, cell, and placed style yield matching building geometry and base materials before view-specific lighting and occlusion effects
    And the building uses its recorded orientation in each view

  Scenario: Treat the building's render layers as one in a chase view
    Given Mode 2 applies a building cutaway or fade for a chase view to a placed building, whether generated or vendored
    When the shared graphic cel pipeline draws that view
    Then the building's cel-shaded mesh, inverted-hull outline, and technical creases are cut away or faded together
    And no ink layer remains visible on its own or at full strength against a faded mesh

  Scenario: Keep directional shadows crisp at chase height
    Given Mode 2 renders a street from its low chase camera
    When directional sunlight casts shadows across the visible street and buildings
    Then the cast shadows retain crisp, anti-aliased edges at chase distance
```
