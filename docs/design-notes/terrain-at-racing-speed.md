---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-21T16:31:18Z"
verified: []
---

# Terrain at racing speed

The driver comes over a crest. The road drops out of sight, but the tops of the chevrons already describe a left turn. On the right, a granite cutting catches the last strip of daylight. On the left, the guardrail posts flick by. A pair of tail lights disappears under a bridge. From the Builder camera the player can see where the other car went, and might spot a quicker way there.

That is what elevation can do for [a game about building a city and racing any route](../../vision.md). It gives the player a way to compose a drive. This note records the visual direction and a way to try it in the game. The [Stage](../../specs/city-builder/stage/spec.md), [Grid](../../specs/city-builder/grid/spec.md) and [driving](../../specs/mode-2/spec.md) specs describe behaviour.

## What went wrong on the first hill

In Builder, flatten a strip to step four and smooth a straight approach from zero. During the drag the proposed grade reads clearly. On release the white placement pads cover most of the ground. Deselecting reframes the scene. One bank breaks into alternating dark triangles, the other disappears into the lawn. A sheer face looks like two brown stripes on a box.

| [Builder, isolated plateau](references/terrain-baseline-graded.png) | [Time Trial, approach in Paper Harbor Commons](references/terrain-baseline-chase.png) |
| --- | --- |
| ![A dark sawtooth along one side of the ramp](references/terrain-baseline-graded.png) | ![The climb ahead looks like a dark wall](references/terrain-baseline-chase.png) |
| [Revised Builder framing](references/terrain-revised-graded.png) | [Revised Time Trial approach](references/terrain-revised-chase.png) |
| ![A continuous shaded flank follows the climb to a broken rock edge](references/terrain-revised-graded.png) | ![A dark grassy approach and a separate rock face on the left](references/terrain-revised-chase.png) |

These are two examples from the working checkout on 21 December 2026, captured in Chromium with software WebGL. To repeat the driving example, flatten cells (1, 6) through (3, 6) to four in Paper Harbor Commons. Smooth from (−3, 6) to (1, 6). Enter the strip from the west and drive east. The car climbs to 0.8 world units even though the last stretch looks like a wall. Use this approach to judge whether a driver can tell a passable climb from a cliff.

The revised Builder keeps the wider sculpt framing when the grid disappears. The original and revised drives have identical positions, heights and surface types at all 160 recorded samples. The last pitch still looks abrupt from the car. A longer approach is worth trying before changing the height rules.

The first concept paintings fixed the box and lost the game. Round trees dotted across a sunny lakeshore, candy colours and immaculate cottages made the drive feel leisurely. Keep the energy of motorsport graphic design in the shapes, contrast and spacing. Let the player do something outrageous in a world that takes its own construction seriously.

## Four references, four jobs

![White rally car against a fractured rock cutting, with the guardrail and chevrons tracing a left turn](references/rock-cut-cel-study.png)

**Use the rock cutting for the rendering style.** Keep the broad cel bands, hard silhouettes, fine mechanical ink and deep, connected shadow shapes. Spend detail on a fracture that changes the silhouette, a panel joint that explains a structure, a road edge that leads the eye. Give the car and the next decision the strongest contrast. The white coupé follows the same principle as the [car design](mode-2-car-design.md). A few precise folds describe a familiar machine.

| Mood study | What matters at speed |
| --- | --- |
| [Pickup over the harbour](references/harbour-jump.jpg) | The empty space between concrete decks makes the jump outrageous. Deep girders, tiny cranes and a long fall to the lights below make it believable. Use that scale in stacked roads and industrial districts. Flight is a future idea. |
| [Rally descent](references/autumn-rally-descent.jpg) | The road appears twice in the same frame at different heights. Cuts, poles and rails let the eye follow it across the valley. Leaves and smoke record the car's passage. Dial back the cosy village and the golden wash. |
| [Steel truss at blue hour](references/blue-hour-truss-bridge.jpg) | The repeating diagonals and alternating light pools give the straight a beat. Keep the distant pink horizon thin, the forest almost a single dark mass, the lamps warm and the brake lights bright. Water helps show how far below the deck the ground has fallen away. |

The cutting is a generated concept. The other three images are supplied mood studies. They illustrate complementary qualities and have different finishes. Use the [Northern Dusk palette and lighting](../../DESIGN.md#terrain-at-racing-speed) across them. Borrow terrain from the Alps, the Nordics, Canada and Japan freely. The anime influence describes how we draw. It leaves the geography open.

## Let the player see how the road was built

Grass rolls across gentle changes of grade. Keep broad changes of light across a bank and a sharp break where it drops away. Expose rock in large, uneven slabs with a few deep fissures, a thin irregular soil edge and grass reaching over parts of the crown. Group dark conifers and occasional autumn colour where they explain the skyline or the foot of a slope. Leave room to build. An empty sculpted hillside should already read well.

A road can pass close to exposed bedrock. Paving and building foundations suggest a different treatment, with concrete supporting a terrace, a cap catching the light and joints that carry around corners. Let the wall run out into rock or grass as the height difference dies away. Reserve rails, reflectors and warning boards for places where they help the driver read a drop or a bend. Protect the sightline through the corner.

The same principle works in town. Imagine an upper boulevard crossing a service street, an industrial road disappearing behind a retaining wall, or a crest revealing two routes to a checkpoint. Judge the scene at split-screen size. The driver needs to see the next choice before they reach it.

## Keep the editing and driving surfaces honest

The grid gives the player precise control. Keep the authored corners, paint and independent road decks. The shared [height profile](../../src/city/profile.ts) determines where wheels, foundations, shadows, targets and markers sit. One to three steps blend into hills. Four or more can expose a cliff. Preserve those rules, including a cliff tapering to a shared corner.

Try continuous lighting normals over connected grass and hard breaks at the rock edge. Concentrate extra shape on inaccessible faces. Do not let a decorative slab intrude into a lane, hide a usable shoulder or suggest a route across a blocking cliff. Rebuilding the same save should put every detail back in the same place. Keep visual dressing out of picking and collision.

While sculpting, use fine lines that follow the ground. Put the emphasis on the stroke, its affected neighbours, the two ends of a grade and any rejected edit. Keep a stable view while comparing a proposal to the committed result. Review a small isolated edit as well as a busy city with a bridge.

## How to judge the result

1. **Start in [Look-Dev](../../lookdev.html).** Build one bend with the real car, road, terrain and dusk renderer. Include a graded approach, a rock cutting, a short engineered edge and a drop. Compare the same place at low chase, elevated chase and Builder height. Put the cutting reference alongside the live frame. Start with the camera the driver uses. Check that the turn reads even with the lights and foliage stripped back.
2. **Carry the treatment into ordinary edits.** Repeat the step-four plateau exercise. Inspect the transition from three to four, a mixed corner, the graded approach, grass beside a road and a paved terrace. Undo, redo and reopen. Look for tile seams, gaps, stray triangles, hovering trim and decoration that moves between views. Compare the original and revised views at the same camera position.
3. **Drive a real city.** Combine a hillside bend, an industrial crossing and a choice of routes. Inspect from above, edit the bank, then drive both ways through the crossing in Time Trial and split-screen. Look for a crest that hides the route too early, a cliff that swallows the car, or an upper deck that obscures a lower exit. Check gameplay at speed as well as still frames. The smallest convincing result is one bend that survives the trip from an edit to a race.

Keep the first comparison focused. A lake simulation, new jump physics, new road tools and a change to the shared dusk preset can each wait for their own design decision.

## Height in Paper Harbor Commons

These screenshots follow one city from Builder through a reload into split-screen racing. The western loop has two banks raised to step 10 with **Flatten**. The crossing at (−9, 0) uses the starter roads at their original heights.

[![Builder overview with a rock cut at the western bend and a raised bridge to its east](references/height-builder.png)](references/height-builder.png)

**Approaching from opposite roads.** On the left, the blue car turns onto the upper deck. On the right, the green car sees the same bridge overhead and the bend beyond its supports.

[![Split-screen approach to the upper and lower roads](references/height-bridge-approach.png)](references/height-bridge-approach.png)

**Crossing on the return leg.** Both cars now occupy the same grid cell. The blue car is below at step 3 and the green car is above at step 7. The simulation recorded their road heights as 0.6 and 1.4 world units in this frame.

[![Blue car passing beneath the green car at the western crossing](references/height-crossing.png)](references/height-crossing.png)

## First playable comparison

| [Look-Dev 10, Cutbank Bend](references/lookdev-10-cutbank-bend.png) | [Time Trial, Paper Harbor Commons](references/terrain-harbor-cut.png) |
| --- | --- |
| ![The low chase camera looks into a left bend with chevrons and a folded guardrail](references/lookdev-10-cutbank-bend.png) | ![A blue car approaches a right turn between two sculpted rock walls](references/terrain-harbor-cut.png) |

These are live Chromium captures using software WebGL. Run `pnpm dev`, open `/lookdev.html` and scroll to **10 Cutbank Bend**. Use **Camera** to switch between Low chase, Elevated chase and Builder height. The car, road pieces, height profile, terrain renderer and dusk preset come from the game. The rail, kerb, edge paint, chevrons and pine stand are staged for this comparison.

To try the cut in a race, open Paper Harbor Commons in Builder. Use **Scenery → Flatten**, choose step ten and drag from (−13, 0) to (−13, 4), then from (−11, −1) to (−10, −1). Start a Time Trial. Approach the western crossing on the upper deck heading south, turn west at the bottom, then drive north between the banks. The road turns right and returns under the same bridge. The second frame shows what an ordinary edit produces with the existing roadside assets.

The steel and painted kerb describe the inside radius in the study. In the race, the driver has only the broad pavement edge and the opening between rock faces. That difference is the next question to test at speed. Which exposed edges need a rail, and where would it hide a useful shortcut?
