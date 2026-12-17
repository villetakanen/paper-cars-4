---
generated:
  by: openai-codex/gpt-6.2-sol
  at: "2026-12-17T15:39:50Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-17T16:30:14Z"
---

# Stage

## Context

In [City builder](../spec.md), players need a readable view of the miniature city to inspect streets and place pieces directly on the grid. Presenting the city in a **Northern Dusk × Shirow-Ghibli graphic cel** miniature scene — crisp pale stone pavements, luminous twilight shadows, directional cast shadows, smooth silhouette-outlined autumn foliage, and a sunset sky fading into deep emerald parkland without a kraft-board base — gives the miniature city a modern, cohesive arcade look, while keeping the stage strictly as a presentation and targeting surface prevents Three.js rendering and browser input from absorbing headless city state.

The approved [Look-Dev Tile 05 façade and street canyon](../../../docs/design-notes/references/lookdev-05-street-canyon.png) anchors generated architecture so the city reads as well at chase distance as it does from above.

## Blueprint

The stage renders the current city layout from [Grid](../grid/spec.md) and marker locations from [Race markers](../race-markers/spec.md), and targets grid placement using the active selection from [Toolbar](../toolbar/spec.md).

- The stage presents the city using the shared **Northern Dusk × Shirow-Ghibli graphic cel** pipeline (`createGraphicStyle`):
  - Two-weight dark slate-indigo ink on 3D structures and props (outer silhouette hulls + crisp inner technical creases), with `0 px` outer hulls on flat ground/road tiles and smooth cel shading with silhouette-only outlines (`0` interior wireframe creases) on autumn foliage.
  - Crisp pale architectural stone pavements (never brown/sepia) against deep slate asphalt and emerald parkland ground with a subtle warm dusk border fade and no kraft-board base.
  - Low-angle near-sunset directional sunlight casting anti-aliased cel shadows across streets, buildings, and foliage paired with twilight hemisphere fill and a sunset sky gradient.
- Off-grid Kenney foliage is non-interactive scene dressing and does not alter grid state or placement targeting. Trees placed from the palette, by contrast, are editable catalog blocks.
- Hovering a targetable cell with a block selected shows a translucent 3D preview snapped to the cell with the active placement rotation. Clicking uses the same cell and orientation, including when replacing an occupied cell.
- Clicking a block with **Erase** selected, or right-clicking a block on an editable stage, requests its removal.

### Architecture

- The stage does not own city layout, marker, or persistence state; it reads from and targets the headless domain models.
- The stage shares its renderer setup, cel/ink/shadow/sky pipeline, and tone mapping (`NoToneMapping`, `SRGBColorSpace`, `PCFShadowMap`) with [Mode 2 racing](../../mode-2/spec.md).
- For each view draw, the shared outline shader's `uViewportSize` uses the width and height of the actual viewport being drawn: the Stage or solo viewport, or the individual race pane for either side-by-side or stacked split-screen. A split-pane draw does not use the full canvas size or the other pane's dimensions. This keeps contour weights consistent across layouts.
- The stage supports editing existing cities (such as the starter city or a reloaded city) as well as newly built layouts.

### Constraints

- Vendored CC0 Kenney asset kits (Road Block Kit plus Nature, city, and racing kits) retain each kit's `License.txt`, code provenance metadata (such as [src/city/catalog.ts](../../../src/city/catalog.ts)), and credit in [README.md](../../../README.md).
- Placed vendored blocks render with the model defined by the grid catalog. Generated building blocks render using their [Grid](../grid/spec.md) placement and style.
- All generated building meshes go through the shared `createGraphicStyle` cel/ink/shadow pipeline, using the structure outline weight with smooth-normal hulls and crisp architectural technical creases.

## Scenarios

```gherkin
Feature: Stage

  Scenario: Target grid placement with an active selection
    Given the stage is presenting a city layout
    And a road block piece is selected in the toolbar
    When the player hovers an allowed grid location on the stage
    Then a translucent 3D preview shows the selected piece and its active orientation at that location
    When the player clicks that location
    Then the stage requests placement at the previewed cell and rotation
    And the rendered city reflects the updated grid state

  Scenario: Render Northern Dusk graphic cel scenery without changing editable grid placement
    Given the stage is presenting a city layout in the shared Northern Dusk graphic cel scene
    When the player inspects the city and targets an allowed grid location for placement
    Then Kenney structures and foliage render with graphic cel shading, active directional cast shadows, smooth silhouette-only foliage outlines, pale stone pavements, and no kraft-board base
    And decorative foliage does not alter the editable grid or block valid placement targeting

  Scenario: Read generated architecture from the street and from above
    Given a street made with the Kenney Road Block Kit is lined with varied generated buildings
    When the player views the street from chase distance
    Then the streetscape shows Tile 05's pale walls, restrained red and teal accents, and framed windows with street-level details such as awnings or lit storefronts
    And luminous cool shadows and the architectural palette complement the Kenney road colours
    When the player inspects the same buildings from above in City Builder
    Then the roof forms are distinguishable
    And across the two views the buildings vary in footprint, storey count, roof form, window rhythm, and street detail rather than repeating one form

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
