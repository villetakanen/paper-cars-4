---
generated:
  by: google/gemini-helium
  at: "2026-12-26T14:15:00Z"
verified: []
---

# Paper Cars 4 — Art Direction & Design System

> This is living art direction. Player-facing requirements live in [the specs](specs/). See [Platform support](specs/platform-support/spec.md) for supported layouts and links to feature-specific accessibility requirements. The [Stage spec](specs/city-builder/stage/spec.md#blueprint) describes the shared rendering pipeline.

## 1. Design intent

The project began with a friend's suggestion to make a *Stunts*-like racer with AI assistance. Building and driving are part of the same arcade loop. In Track Builder, players arrange roads, shape terrain and place checkpoints to plan the next run. The city is the setting for that course. At chase height, it has the scale and detail of a place people could drive through.

- **Reduced.** Start with the few forms and cues that carry the subject. Add detail where it explains structure, distinguishes a landmark or helps the player act.
- **Sophisticated.** Give familiar vehicles and streets convincing proportions and materials. Use measured colour, precise alignment and care where parts meet. The fun comes from driving an ordinary car sideways or over a jump.
- **Graphic.** Make silhouettes, big value shapes and the information hierarchy clear at a glance. Use line, colour and type to direct attention to what matters in the current view.
- **Kinetic.** Show speed, weight and direction through the car's pose, the road ahead and the rhythm of roadside detail. In the interface, use the hierarchy to carry the player's eye from state to action.

## 2. Cars

Origami and Japanese designer collectibles inspired the reduction of the chassis to a few primary planes. The bonnet, roofline and shoulders should give each car a distinct character and give its body geometry a credible way to buckle in future crumple work. Keep convincing wheelbase, cabin height and overhangs. Each broad plane should change the silhouette, describe a real panel or catch light where the body would.

Make the body read as painted metal. Glazing, lamps, tyres and trim retain their own materials and detail. Thin pillars, wheels tucked into cut arches, sparse panel seams and distinct rear lamp shapes hold up at chase distance. Choose liveries independently per car and independently of player assignments, with no design-system or art-direction colour constraints. The origami and collectible influence stops at the primary chassis geometry. Keep paper grain, cutout edges, folded tabs and hobby-craft detailing out of the cars, town, interface and edit cues. Avoid children's-toy proportions and toy-plastic finishes.

Use the AE86 side photo for wheelbase, overhangs and the bonnet-to-hatch line of the sports coupé. The 3D proportional study checks those volumes from other angles. Period illustrations show how to simplify the forms, and Northern Dusk gives the lighting target. Use the [car gallery](apps/studio/content/art-direction/cars.mdx) to review the car models.

## 3. Environment

Classic 1980s and 1990s anime cel craft guides the rendering. Start with clean outer silhouettes, stepped lighting bands and quiet planes. Use fine interior ink where it explains mechanical or architectural construction, and let foliage canopies read by silhouette. The rock cutting below is a reference for that cel treatment across the scene.

Northern Dusk is two lights, as in the [reference](public/assets/design-references/northern-dusk-mood.jpeg): a low, pale rose sun and a blue-violet sky that fills the shadows. Every surface takes the same two lights, with no per-surface correction. White stays close to white in the sun, and shadows stay light enough to read the road inside them. The pink belongs to the sky and the distance, under a lavender zenith. Warm shopfronts and lamps give the eye points to settle on. Use selective bloom around emissives where it helps the light read. Distant forms and ink soften through rose lavender toward pink mist. Keep the fade subtle in Builder and stronger in chase. Preserve crisp lines and clear contrast on the car and nearby route. The [shared renderer](src/render/graphicStyle.ts) carries the look across both views.

Keep manufactured **Ceramic White** (`#eff2f1` — track markers and UI accents) distinct from warmer **architectural ivory** (`#e9e5db`–`#fbf8f2` — building walls and trim). Under Northern Dusk, Ceramic White should stay visibly cleaner than ivory and **Light Jade** (`#00d69b`) recognisably green, while building facades retain their softer warm ivory tone.

Use 60 / 30 / 10 as a guide to how the world palette reads in a frame.

| Share | Role | Palette |
| --- | --- | --- |
| 60% | Structural base | Architectural ivory walls (`#e9e5db`–`#fbf8f2`), pale cool stone pavements, slate asphalt and pine-green meadow (`#4b7454`). |
| 30% | Dusk shadows | Blue-violet, lit by the sky, with enough contrast at crevices and bases to ground the forms. |
| 10% | Accents | Vermilion and verdigris architecture, autumn foliage against deep evergreens, manufactured track markers (including Ceramic White `#eff2f1` and Light Jade `#00d69b`) and warm pools of light. |

Use distinct roof and tower profiles to recognise buildings from Builder. At chase height, use deep canopies, recessed glazing, striped awnings and compact signs to identify a street. Leave most of a wall quiet and put mechanical detail where it connects to something, such as a return pipe or conduit. In Paper Harbor Commons, the workshop and terminal frame the pit straight, the market awnings mark the central junction, the fire station sits above the climb, and the signal box marks the valley crossing. Let trees and open verges give those groups room to read.

Use the [Kenney road kit studies](src/lookdev/assets/README.md) for ordinary street proportions, paving and verge treatment. Read the centre line into bends and compare the apparent width across joins from above and at chase height. Give tyres and surfaces enough definition for tyre marks, leaves and drift smoke to describe what the car is doing.

### Terrain at racing speed

Give bridges and road cuts believable structural weight. Let grass follow broad slopes and expose broken rock on steeper faces. Where a road cuts into a bank, show what holds it up. From above, the player should be able to trace the climb. From the car, the same bank should tell them where the road turns. Compare the same bend at driving and Builder heights in [Look-Dev](apps/studio/content/art-direction/look-dev.mdx).

| Reference | What to use |
| --- | --- |
| [Northern Dusk](public/assets/design-references/northern-dusk-mood.jpeg) | Lighting and atmosphere. Low pale rose sun, blue-violet shadows, warm light pools and distant hills softened by pink mist. |
| [Shirow–Ghibli street](apps/studio/content/art-direction/references/shirow-ghibli-street.jpg) | Architectural craft. Projecting slabs, recessed openings, quiet ivory walls and small areas of saturated colour. |
| [Rock cutting](public/assets/design-references/rock-cut-cel-study.png) | Shared cel rendering reference. Large planes, clean ink and deep silhouette breaks, with selective edge light and guardrail and chevrons carrying the bend. |
| [Harbour jump](apps/studio/content/world/references/harbour-jump.jpg) | Scale and play. Heavy concrete decks frame the gap and cranes below show its height. |
| [Autumn rally descent](apps/studio/content/world/references/autumn-rally-descent.jpg) | Road shape and anticipation. The descent reappears across the slope, with rock cuts, poles and rails tracing the next bends. |
| [Blue-hour truss bridge](apps/studio/content/world/references/blue-hour-truss-bridge.jpg) | Rhythm and light. Steel diagonals and amber light pools signal speed, with tail lamps readable against the cool span. |

## 4. World-space interaction

Builder feedback should read as part of a racing tool laid over a real scene. Start with where the player is aimed. Make the primary tile and the extent of the selected cells easy to pick out. Then make the tool's assessment apparent. The edit preview shows the proposed change where it will occur, including any affected neighbour or elevated deck. Keep the distinction between the selection and the change readable even when the preview extends beyond the target. Reveal contextual detail where it helps a player interpret a state or complete a choice. See the [Selection spec](specs/city-builder/stage/selection/spec.md) for expected behaviour.

Use the [Builder selection reference](apps/studio/content/interface/references/builder-selection-reference.png) for the grid, contrast and corner treatment. A white perimeter encloses the selected cells. Let the grid lines continue beyond the perimeter and fade into the city. Darken the ground just outside the selection, fading back to normal over roughly one cell. Keep the edit itself visible.

When the player can commit an edit, use Orange Yellow on the anchor cell’s four solid corner triangles, inward edge tint and tool symbol. Size the solid yellow symbol to about two-thirds of the anchor cell, offset towards the lower left with no dark stroke. Show roads with their finished materials beneath the grid. Temporarily hide displaced scenery so the player can see the proposed street. Use a plus for placement and an X for erasing so shape alone distinguishes the actions. Keep the rest of the footprint neutral. Blocked, Incomplete and Unchanged use black and white, with feedback explaining why confirmation is unavailable. Check contrast at Builder distance. Chrome text colours and the world palette serve their own roles. Check candidates against pale paving, grass, cool asphalt and shadow, near buildings and at stacked roads. Keep terrain, existing roads and the proposed edit legible together. If the cue depends on a hue difference, check for a shape or value difference that also conveys its role.

## 5. UI Chrome, HUD & Typography System

Use motorsport and broadcast graphics for compact, legible controls and telemetry. *Ridge Racer Type 4* informs the editorial layout, *Wipeout* the forward motion of graphic forms, *Art of Rally* the restraint over scenery, and *Gran Turismo* the hierarchy of Garage information. Keep the scene visible so the player can read the street, car or edit. Give the main action one clear anchor and bring supporting controls and details forward when they become useful.

Use the Paper Cars title screen as the reference for menu composition, typography and slanted plates on labelled actions. Use Garage as the reference for how in-game overlays frame the scene and give the current selection priority. For Builder navigation, apply Material 3 only to interaction and responsive behaviour. See [Builder navigation](specs/city-builder/navigation/spec.md).

- **Shape and surface.** Use borderless, shadowless flat or translucent surfaces. Slanted plates (`4°`–`11°`) suit short action bars, tabs and timing strips. Upright panels with crisp corners suit tall drawers and lists. Skew the backing plate only and keep type upright except where the chosen face is italic.
- **State and contrast.** Use a controlled backdrop, solid fill or a leading-edge accent to clarify control state. Keep foreground text and telemetry in normal blending and provide a clear keyboard focus state. Try the same overlay against the bright horizon and dark streets.
- **Type.** Use Kanit (`700`–`900`, regular or italic) for display, JetBrains Mono (`600`–`800`, tabular numerals) for telemetry and keycaps, and Plus Jakarta Sans (`400`–`700`) for labels and controls.
- **Screen hierarchy.** On the launch menu, keep the title and choices over the live world. In Garage, frame the car large, give its silhouette space and let stats support the car choice and start action. During a race, keep progress and time in compact corner readouts. In Builder, keep city controls and the piece dock compact around the full-bleed canvas.
- **Menu.** The launch screen, Track Builder and Studio share one [menu](specs/menu/spec.md). Its button is our signature mark: a three-stroke hamburger that folds, in place, into an X with a Light Jade triangle beside it.
- **Builder navigation.** Use upright, bare icons for icon-only controls, including the menu button. The icon itself turns Orange Yellow under the pointer or focus. Anchor the expanded rail with a labelled Race action on a slanted Light Jade plate that fades toward its trailing edge.

See [Colours in Studio](apps/studio/content/art-direction/colours.mdx) for the tokens and the rules for using them. There are two unrelated colour sets. The interface palette is Ceramic White, Iron Ore, Light Jade and Orange Yellow. Light Jade carries the brand and the one call to action on a screen (Race, Start Stage, Rematch). Orange Yellow is feedback: it marks the item the player is on, has selected or can commit, and never appears at rest for any other reason. The car identity colours are five equal, unnamed colours that mark whose car, HUD or result something is. The game assigns one to each player, currently colour 1 (the brand jade) to Player 1 and solo Time Trial and colour 5 to Player 2, and interface chrome never uses them. Distinguish numbered player labels from buttons through upright Iron Ore backing, Ceramic White text and leading-edge stripes in the player's colour (solid for Player 1 and solo, double for Player 2) so positions and numbers remain legible in greyscale.

| Token | Value | Role |
| --- | --- | --- |
| Iron Ore | `#2f3132` (`--ui-black`) | Ink on bright controls and active plates, player-label plates and dark UI surfaces |
| Ceramic White | `#eff2f1` (`--ui-white`) | Text and active plates, with `#cbd5e1` secondary and `#8b96ad` muted |
| Midnight Indigo | `#111522` (`rgb(17 21 34 / 90%)`–`93%`) | Garage scene gradient backdrop |
| CRT Mint / Verdigris | `#4cd4b0` / `#368a84` | Telemetry and technical status |
| Sunset Amber | `#f6b96b` | Personal-best and finish highlights |
| Active Checkpoint Cue | `#d7ff44` | Race bearing chevron and active checkpoint target |

## 6. Anti-goals

Avoid kraft-board or sepia colour casts, toy-plastic gloss, candy palettes, cold blue-black or electric-blue shadows and atmospheric wash that obscures the route. Skip sticker-window boxes and noisy wireframe seams. In the interface, avoid comic offset shadows, paper-like treatments, large empty panels, generic pill controls and decoration that competes with the target, car or route ahead.

## 7. Review in context

1. Name the visual question and the job of each reference. Compare lighting in [Look-Dev](apps/studio/content/art-direction/look-dev.mdx), type in [Typography](apps/studio/content/interface/typography.mdx), and controls and telemetry in the [Chrome specimen](apps/studio/content/interface/chrome.mdx).
2. Check the treatment in the actual renderer, lighting and camera where it will appear. Use Garage for car construction and low chase for moving silhouettes and road cues, including at split-screen size. For Builder, check at usable zooms and angles on level ground, grades and crossings. Pick examples that reveal the intended hierarchy and test the busiest plausible view.
3. Carry approved treatments through the shared renderer and stylesheets. Follow the [project verification guidance](README.md#verification--build-commands) for the surfaces changed.
