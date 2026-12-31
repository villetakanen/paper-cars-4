---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T16:41:50Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T18:32:14Z" # Title screen changes only
---

# Mode 2 racing

## Context

[City Builder](../city-builder/spec.md) supplies open-city courses for solo runs against the clock and head-to-head races on one keyboard. The supplied city determines what players drive and the order in which they clear checkpoints, while leaving the route between them open. The [title screen](../title-screen/spec.md#scenarios) defines the visual style shared by the launch menu and car selection.

[Free Drive](free-drive/spec.md) shares Mode 2 driving and lets players try an unfinished Builder layout or explore Playground.

Distinct paper cars let players trade speed and drift for grip and control. Cornering speeds give players time to read the street and steer through city corners. Grip differences make shortcuts a handling choice, and surface and impact cues help players read changes in the car’s motion. Glancing wall contact lets players keep moving, so shortcuts and close racing stay playable without requiring the damage and repair loop from [Paper Car Mechanics](../../vision.md#paper-car-mechanics).

The Sports Car and Truck reward different routes. The light Sports Car has the pace on asphalt but asks for care with the throttle in corners. The heavy endurance rally-raid Truck trades asphalt speed for traction on loose climbs and composure over rough ground, in sustained slides, and on landing.

A low chase view brings drivers closer to the street. Following forward travel rather than locking to the car’s nose lets drivers read the street ahead and see the body rotate in a slide. Dense corners can hide the car or the next target, so the view keeps the car readable while giving each player enough direction to find their own way through the city.

The countdown gives drivers time to read the grid and a common signal for when control and timing begin. Results close the replay loop over the street they just raced: players can retry the same run directly or go to Garage to change cars. The countdown and results use the Rally Chrome guidance in [DESIGN.md](../../DESIGN.md#5-ui-chrome-hud--typography-system).

A Chrome specimen in [Studio](../studio/spec.md) lets reviewers compare Garage controls and Rally HUD legibility over a dusk street capture without starting a race or altering the player-facing screens. [DESIGN.md](../../DESIGN.md#5-ui-chrome-hud--typography-system) guides the specimens.

On phones and tablets, tilt steering lets the player steer while keeping their thumbs on the pedals. A neutral angle set to the player’s grip and a preview before the clock starts let them settle into a comfortable position. Touch steering keeps the run available when the browser cannot supply motion input.

## Blueprint

### Race modes and car choice

- **Time Trial** is a solo race in a single full-screen viewport. **Split-screen** is a shared-keyboard race: two players drive simultaneously in separate views of the same city. Races launched from [City Builder](../city-builder/spec.md) use the open city. For races launched from the [title screen](../title-screen/spec.md), the session supplies the map described in [Saved cities](../city-builder/saved-cities/spec.md).
- Both modes use the same [car roster and display order](../../src/mode2/cars.ts).

The Sports Car and Truck are described in the driving scenarios below. The other handling profiles are:

| Handling profile | Driving characteristics |
| --- | --- |
| Family Car | Balanced speed, acceleration, and grip, with predictable handling |
| Jeep | Sturdy, heavier feel, higher grip and slightly lower top speed than the Family Car, with stronger control through tight corners |
| Rally Car | Quickest acceleration, top speed between the Sports Car and Family Car, and cornering grip between the Family Car and Jeep |

The Rally Car is a privately built 1980s Group B-style hatchback with box flares, ivory wheels, four auxiliary lamps and a roof wing. Its solid paint is royal blue for solo and Player 1, mustard yellow for Player 2. The extra ground clearance is visual and does not change obstacle rules.

Each archetype is visually distinct. See the [car art direction](../../DESIGN.md#2-cars). In split-screen, the two cars remain visually distinguishable as Player 1's and Player 2's cars in either view, even when both players choose the same archetype. Impacts do not cause damage. Repair slots remain visible but do not repair cars.

All cars use body proportions based on period cars at the [city grid scale](../city-builder/grid/spec.md#constraints). Each archetype's [body dimensions](../../src/mode2/cars.ts) set the size of its race model and three-dimensional contact volume.

### Driving and contact

Keyboard controls apply in split-screen and when Keyboard is selected in Time Trial.

| Player | Driving | Handbrake / drift |
| --- | --- | --- |
| Player 1 (including Time Trial) | WASD | Left Shift or Space |
| Player 2 | Arrow keys | Right Shift or Enter |

In both race modes, grounded lateral grip eases away progressively under sustained hard cornering at speed. Countersteering can reduce slip more than holding the turn. Under matched fast cornering without the handbrake, the Sports Car breaks away first among the four compared profiles, followed by the Family Car, Rally Car and Jeep. The handbrake reduces lateral grip while cornering. Handling profiles differ in handbrake drift response, grip, speed and rear-grip release and recovery under matched cornering inputs.

During grounded driving, before contact resolution, the car’s total planar speed, including sideways motion, cannot exceed its archetype’s top speed. A separate reverse-drive limit applies to the longitudinal component.

Each car starts with centred steering. On each active driving tick, its steering level eases toward its own left or right input, or back to centre when that input is released. A held full-strength input builds to full lock; a reversal moves through neutral before building lock in the opposite direction. Steering level is separate from the car body's heading: centring the steering does not restore an earlier heading. On the ground, a brief tap from centre produces less heading change during the tap than applying full lock immediately under the same conditions.

During grounded driving at settled full lock, the steering-induced heading change per tick is smaller at high forward speed than at mid forward speed for the same car under otherwise matching conditions. The same steering direction turns the body in the opposite direction when reversing. Steering alone does not pivot a stationary car, but the car can turn as it pulls away.

Each car advances its steering exactly once per active fixed simulation tick. A same-tick collision retry may reject the proposed heading change, but does not advance steering again, undo that tick's steering advance, or treat a held input as released. With the same starting race state and inputs on the same ticks, car poses match at equal tick counts regardless of how frames group those ticks.

Steering input does not directly change longitudinal drag or follow-camera settings.

On the ground at speed, lifting off the accelerator without braking helps the car rotate into a corner while carrying momentum, compared with holding the accelerator through the same turn. From the same grounded forward-driving state, with no impacts and all other inputs equal, braking slows the car faster than coasting. With neutral input, the car settles without reversing. Holding the brake brings the car through zero speed into reverse without a second press.

[Vehicle physics](vehicle-physics/spec.md) governs wheel support, takeoff, three-dimensional contact, landing, and rollover recovery in both race modes. Placed buildings and raised scenery obstacles (including raised scenery blocks and placed autumn trees) occupy volumes defined by their rotated footprints and vertical extent; they do not block clear space outside those volumes.

Decorative roof overhangs do not enlarge a building’s collision footprint. See [race marker presentation](../city-builder/stage/race-markers/spec.md#blueprint) for physical markers.

Players choose how to reach each checkpoint, including crossing unobstructed gaps between road tiles. Level lawn and drivable blocks remain passable. Decorative scene dressing, including off-grid foliage, does not alter collisions, gap traversal, or checkpoint and finish rules.

[Paint scenery](../city-builder/paint-scenery/spec.md) defines which generated scenery takes part in vehicle contact.

At each tyre contact, use [World surfaces](../world/surfaces/spec.md) to identify the material on the supporting road deck or exposed terrain.

Asphalt is the reference handling surface. Grass and sand slow the car and reduce grip compared with asphalt. Dirt has less grip than asphalt and remains driftable. When crossing between surfaces with different handling, the response eases toward the new surface in either direction without abrupt changes in speed or heading.

### Time Trial controls

- The Time Trial garage offers Tilt, Touch, and Keyboard and remembers the selection locally across visits and browser sessions. Without a saved selection, it defaults to Tilt on phones and tablets and Keyboard on desktop.
- Start race requests motion permission only when Tilt is selected and the browser requires a request. If motion input is unavailable, permission is denied, or no usable readings arrive during setup, the run starts with Touch and the saved garage selection is preserved.
- With Tilt or Touch active, Time Trial waits for landscape and prompts the player to rotate when held in portrait. After setup, all control schemes use the same 3–2–1–GO! countdown, including on rematches. Gas held through GO! takes effect on the first driving tick.
- Tilt setup prompts the player to hold the device comfortably and automatically captures that angle as neutral at the start of the countdown. A live front-wheel preview shows the steering response during the countdown while the car is staged. During a Tilt run, the player can recenter from their current holding angle. Small movements around neutral produce no steering, deliberate tilts build steering progressively, and a modest tilt reaches full lock in either direction.
- Touch shows left and right steering arrows. Tilt and Touch both show large Gas and Brake controls and accept simultaneous steering and pedal input. Holding both pedals applies the handbrake with throttle for drifting. Releasing Brake while holding Gas resumes ordinary acceleration. Brake by itself uses the standard braking and reverse behaviour.
- Released or cancelled touch inputs stop affecting driving. Losing focus, hiding the page, or leaving the race clears held inputs so driving cannot resume with a stuck pedal or steering arrow.

### Race progress and presentation

- In Time Trial and both split-screen layouts, each driver sees their own horizontal speed rounded to whole km/h using the [city scale](../../src/city/scale.ts). Reverse and sideways motion count toward speed, while vertical motion does not. The readout starts at zero and returns to zero on retry. Its upright, tabular digits and unit label leave the clock, checkpoint count, target cues and road clear.
- [Start / Finish validation](../city-builder/race-markers/spec.md) and race launch share a deterministic resolver for road-aligned positions, surface heights and headings on the selected deck. Both use the same city snapshot, race mode, and ordered car choices.
- The Time Trial HUD shows checkpoint progress and elapsed time during the run, then the final time at finish. The fastest completed Time Trial for the supplied city is shown as its local best and persists across sessions in `localStorage`, separately from the saved-city library. Edits to the same saved city do not reset its best. An unfinished run, a slower finish, or a split-screen race does not replace that best.
- Mode 2 renders the supplied city using the shared Northern Dusk graphic cel renderer configuration, active directional shadows, lighting, sky, and scenery defined in [Stage](../city-builder/stage/spec.md) and the shared [race marker presentation](../city-builder/stage/race-markers/spec.md).
- Time Trial and both split-screen layouts use the [shared post-processing](../city-builder/stage/spec.md#post-processing). The chase presets apply a stronger atmospheric fade to distant scenery than Builder uses.
- The race presentation targets 60 FPS on a standard laptop with integrated graphics in Time Trial and split-screen. With bloom and atmospheric perspective active in both panes, 2 Player split-screen sustains 60 FPS on that hardware.

### Architecture

- The receiver accepts a race-ready city snapshot: city identity, cell size, terrain corners and paint, scenery paint and its seed, placed pieces with coordinates, rotations and road heights, Start / Finish, ordered route checkpoints, and repair slots. The supplied snapshot is the source for both rendering and race progress. Mode 2 does not reorder its checkpoints, substitute another city, or write to the saved-city library.
- The receiver uses the existing [grid and marker prerequisites](../city-builder/race-markers/spec.md), without adding a connectivity requirement. An unready snapshot does not start a race.
- Driving, countdown, race timing, and progression are headless. Browser input and Three.js presentation consume their state without owning the course or deciding checkpoint order. Leaving a race returns control to its caller without changing the saved city.
- Race progression reads the accepted simulated pose and contact state. The simulation tests explicit marker entry against the selected deck's road surface within the marked cell.
- The live `?tune` panel is available only in the development race. It adjusts handling and surface parameters without changing saved cities or shipped defaults.
- Each split-screen pane processes and composites its own camera view within its viewport and scissor bounds. Bloom and atmospheric perspective use that pane's scene data and do not bleed across the divider or change the following pane's viewport or scissor.
- The Chrome specimen is the [Rally Chrome chapter](../../apps/studio/content/interface/chrome.mdx) in Studio. It does not mount the game from `index.html` or connect specimen controls to live race or saved-city state.

See [Launch ramps](jumps/spec.md) for the authored jump piece and [Vehicle physics](vehicle-physics/spec.md#scenarios) for loss of wheel support at ramps, bumps, and unguarded edges. The marked-deck rule below governs progress regardless of how the car took off.

## Scenarios

```gherkin
Feature: Mode 2 racing

  Scenario Outline: Drive over the smooth north boulevard approaches in either direction
    Given the player is in <mode> on the starter course
    When they climb, crest and descend the north boulevard approaches at low and maximum speed
    Then the car stays grounded and its pitch follows the slope without a jump at the crest
    And wheels, shadows and tyre effects follow the road or terrain beneath them
    And each chase view keeps the car and upcoming route visible
    And a lap through the original checkpoints can finish in order

    Examples:
      | mode         |
      | Time Trial   |
      | split-screen |

  Scenario: Drive the grassy hills beside a cliff
    Given an unguarded terrain cliff beside traversable grassy hills
    When a player takes a clear route across the hills without driving over the edge or into the cliff face
    Then the hills remain traversable with off-road grip

  Scenario: Replay a flat course after driving in the hills
    Given a player has left a race on the elevated starter
    When they race a saved flat course
    Then flat handling, chase framing, checkpoint order and timing are preserved

  Scenario Outline: Present car selection in the launch shell's visual style
    Given a race-ready city has been supplied for <mode>
    When car selection opens from the launch menu or City Builder
    Then it uses the shared shell style defined in City Builder
    And the heading, player choices, and Start race action have a clear visual hierarchy
    And each participating player can independently choose any car in the roster by keyboard or pointer, with visible keyboard focus
    And each player's selected car is identifiable without relying on colour and exposed to assistive technology
    And the Garage fills the screen with a 3D view of the selected car, with one view per player in split-screen
    And each participating player starts with Sports Car selected
    And each car sits on a straight paved road with light coming from behind and to the right
    And each view shows the whole model in that player's factory paint
    And a pane at the top left of each view shows the selected car's speed, drift and grip ratings
    And each view shows one button per available car along the bottom, labelled by name and in roster order
    And the Garage shows each participating player's driving and drift bindings
    When a player changes their choice
    Then only that player's selection, model, paint and ratings update and no race starts
    And the separate Start race action shows visible focus when reached by keyboard
    When the player activates Start race by keyboard or pointer
    Then race setup uses each player's current choice
    And each player's car on the starting grid matches the model and paint in their preview, even if both players chose the same model

    Examples:
      | mode         |
      | Time Trial   |
      | Split-screen |

  Scenario: Start Time Trial on the supplied city with the selected Jeep
    Given Mode 2 has received a race-ready city for Time Trial
    And the supplied layout differs from the starter layout
    And the player has selected the Jeep
    When the player starts the race
    Then one full-screen follow view shows the Jeep at the supplied Start / Finish
    And the chase camera starts low and close behind the Jeep, aligned with its starting heading
    And the HUD shows elapsed run time and any local best for the supplied city

  Scenario: Run the supplied city instead of a default course
    Given a race-ready city snapshot whose streets and marker locations differ from the starter
    When two players start split-screen with that snapshot after choosing Sports Car and Family Car respectively
    Then both chosen cars start at the supplied Start / Finish
    And both views present the supplied streets and markers
    And each chase camera starts low and close behind its own car, aligned with that car's starting heading
    And each player must clear the supplied route checkpoint sequence

  Scenario Outline: Start driving and timing together on GO!
    Given race setup for <mode> has finished and the cars are on the starting grid
    When the prestart begins
    Then the live street remains visible behind the skewed Rally Chrome countdown cue
    And the camera shows the chase view except during the Tilt wheel preview, which returns to chase view at GO!
    And the cue shows 3, 2, and 1 in order, for one second each
    And even if players use driving controls during those three seconds, every car's driving state stays at its grid values until GO!, including position, heading, centred steering, and zero velocity
    And no checkpoint progress or race time accrues during those three seconds
    When the cue changes to GO!
    Then all participating players gain driving control at the same instant the run clock starts from zero
    And time starts accruing even if no player drives immediately
    And throttle already held at GO! takes effect on the first active driving tick without a fresh press
    And the GO! cue clears promptly without interrupting the run; if rendering skips its display window it is not replayed

    Examples:
      | mode         |
      | Time Trial   |
      | Split-screen |

  Scenario: Keep the GO! transition independent of rendering frames
    Given two launches start from the same grid state with matching inputs on the same active driving ticks
    When one rendering frame interval spans the three-second prestart boundary in one launch and two intervals meet at that boundary in the other
    Then the logical countdown phase matches at equal elapsed times in both launches
    And the logical transition to GO!, driving control, and run timing occurs three seconds after prestart begins in both launches
    And neither launch counts any prestart time as race time
    And both process the same active driving ticks due for the same elapsed time after GO!, including ticks due from the post-GO! portion of the interval that spans the boundary

  Scenario: Start a mobile Time Trial with Tilt
    Given the player starts Time Trial with Tilt selected and usable motion readings
    And the player holds the device comfortably as prompted
    When the countdown starts and the player tilts left from their captured neutral angle
    Then the staged car's front wheels show left steering while the car stays at Start / Finish
    And the player gains driving control and the clock starts together after the 3–2–1 countdown
    When the player recentres at a different holding angle during the race
    Then holding that angle commands centred steering

  Scenario: Start with Touch when motion permission is denied
    Given the Time Trial garage has Tilt selected and the browser requires motion permission
    When the player selects Start race and declines the motion request
    Then the run uses Touch steering arrows
    And the garage still has Tilt selected the next time it opens

  Scenario: Drift with the mobile pedals and release the handbrake
    Given the player is steering through a bend with Gas held
    When the player also holds Brake
    Then the car applies the handbrake with throttle
    When the player releases Brake while still holding Gas
    Then the handbrake releases and ordinary acceleration resumes

  Scenario: Launch with the poses used to validate Start / Finish on newly supported geometry
    Given a race-ready snapshot has Start / Finish on newly supported road geometry
    When the player starts the same snapshot twice in the same mode with the same car choices in player order
    Then each car starts at the same position and heading in both runs
    And those positions and headings match the road-aligned poses used to validate Start / Finish for those choices

  Scenario: Refuse a saved course whose marker cell is ineligible
    Given a saved city has all its required marker types
    And its Start / Finish cell fails the marker prerequisites for safe starting poses
    When the player attempts to race that saved snapshot
    Then no race starts and no other city is substituted
    And the saved layout and markers remain unchanged

  Scenario Outline: Require safe starting poses for every selectable solo car and split-screen pairing
    Given a road deck with drivable surface
    And the deck <limitation>
    When the deck is checked for safe starting poses
    Then it fails Start / Finish validation

    Examples:
      | limitation                                                         |
      | cannot safely fit one selectable car at its solo starting pose     |
      | fits all solo starts but cannot safely fit one split-screen pairing |

  Scenario: Tell the players apart when they choose the same archetype
    Given Player 1 has chosen the Jeep for a split-screen race
    When Player 2 also chooses the Jeep and the race starts
    Then both players drive Jeeps
    And both views show which Jeep belongs to each player

  Scenario: Keep a Time Trial best for the city across sessions
    Given the local best for this city is 40 seconds
    When the player clears every checkpoint in order and re-enters Start / Finish in 38 seconds
    Then the results show 38 seconds as both the final time and the supplied city's local BEST
    And the result distinctly highlights the new personal best using the Rally Chrome personal-best accent
    When the player returns in a later browser session and finishes the same city in 42 seconds
    Then the results show 42 seconds as the final time and 38 seconds as the local BEST without the new-best highlight
    And the result has not changed any other city's best or saved layout

  Scenario: Track a gentle bend and slide under sustained steering
    Given the same car enters two turns from the same fast forward state on a clear, flat course
    When the player uses brief steering taps for a gentle bend in one run and holds steering in the same direction in the other
    And accelerator and brake inputs match across both runs and the handbrake is not used
    Then the car's direction of travel stays close to its heading through the gentle bend
    And the held turn produces a noticeable slip angle between the car's heading and direction of travel

  Scenario: Rotate into a bend after lifting off the accelerator
    Given the same car approaches a clear paved bend at the same high speed in two runs
    When the player gives the same steering input without braking in both runs, lifting off the accelerator in one and holding it in the other
    Then the car rotates more readily into the bend after lifting off and carries momentum through the turn

  Scenario: Distinguish rear release and recovery by handling profile
    Given one car from each handling profile approaches the same clear paved bend at the same attainable speed
    When the player applies matching turn-in and recovery inputs that induce a slide in every car
    Then the cars differ in when the rear starts to slide and how long it takes to regain grip

  Scenario: Reduce a slide by countersteering
    Given two runs on a clear, flat course start from the same slide in the same car
    When the player steers opposite the original turn in one run and keeps steering into it in the other
    And accelerator and brake inputs match across both runs and the handbrake is not used
    Then at the end of the same recovery window, the countersteered car's slip angle is smaller than it was at the start of the window
    And it is smaller than the slip angle in the run that continued steering into the turn

  Scenario: Reach noticeable slide onset in archetype order
    Given the Sports Car, Family Car, Rally Car, and Jeep each start a separate run on the same clear, flat course at the same fast forward speed attainable by each car
    And each car starts with centred steering and its direction of travel aligned with its heading
    When the player applies the same sustained steering and pedal inputs in each run without using the handbrake
    Then the Sports Car reaches a common noticeable slip-angle threshold first
    And the Family Car reaches that same threshold next, followed by the Rally Car and finally the Jeep

  Scenario: Initiate a slide with the handbrake
    Given a car takes a bend on a clear, flat course with its direction of travel staying close to its heading without the handbrake
    When the player repeats the bend from the same entry state with the same steering, accelerator, and brake inputs but applies the handbrake while cornering
    Then the car begins to slide, with a noticeable slip angle between its heading and direction of travel

  Scenario: Slide along a building without clipping into it
    Given a car is moving diagonally toward a placed building
    When the edge of its body meets the building before the car's center reaches it
    Then the body stays outside the building and the car continues sliding along the surface

  Scenario: Contain the car at the city board edge
    Given a car is moving directly toward the outer edge of the city board
    When its body reaches the edge
    Then it rebounds lightly without passing beyond the edge

  Scenario: Lose more approach speed in a square hit than in a glancing hit
    Given the same car approaches a solid wall at equal speed in two runs
    When it glances along the wall in one run and hits it squarely in the other
    Then the glancing car keeps sliding along the wall with modest speed loss
    And the square hit sheds substantial speed, turns the car, and rebounds lightly without clipping into the wall

  Scenario: Transfer motion and spin in an off-centre contact
    Given one car in split-screen approaches the side of the other car
    When it strikes away from the other car's centre
    Then the hit changes the cars' travel and imparts rotation to the struck car without interpenetration

  Scenario: Make contact with the other car in split-screen
    Given both cars are approaching the same gap from opposite directions on the same level
    When their bodies meet
    Then they collide instead of driving through one another

  Scenario: Drive through aligned openings in the expanded flat roads
    Given a race-ready city has compatible approaches to rotated flat road pieces, including a sweeping corner
    When a car follows a clear driving line across the joined road surfaces
    Then the car can pass between the approaches and those pieces without contact from a tile seam or from the pieces' placement footprints alone

  Scenario: Drive under a placeable start-light gantry and make contact with its posts
    Given a Racing Kit start-light gantry straddles a road with its posts on either side
    When a car drives between the posts under the beam
    Then the beam does not obstruct the car
    When the car's body meets either post
    Then the car collides with that post instead of passing through it

  Scenario Outline: Drive across the visible boundary between road and terrain paint
    Given a race-ready city has an asphalt road with adjoining <paint> ground paint
    When a car drives from the road onto the painted terrain and back again
    Then the tyres, tyre effects, and shadows follow the visible road and painted terrain
    And wheel support and grip follow the local height and material where the tyres make contact
    And the car remains grounded while crossing the boundary in either direction

    Examples:
      | paint    |
      | Grass    |
      | Pavement |

  Scenario Outline: Enter loose ground and return to asphalt
    Given a car is cornering on asphalt toward adjoining drivable <ground>
    When it crosses onto <ground> while continuing to steer
    Then handling eases into the <ground> response as the car <effect>
    When it crosses back onto asphalt
    Then handling eases back into the asphalt response
    And speed and heading stay continuous through both crossings

    Examples:
      | ground | effect                                       |
      | grass  | slows and loses grip                         |
      | sand   | slows and loses grip                         |
      | dirt   | has less grip and can still drift in corners |

  Scenario: Race on a saved flat course
    Given an existing race-ready saved flat city is supplied unchanged
    When a car starts, drives, slides, and either glances off a wall or rebounds lightly from a square hit on level ground
    Then the car remains grounded with zero vertical velocity through those manoeuvres
    And progress still follows the saved checkpoint order and Start / Finish cell
    And the race runs without migrating or changing the saved city

  Scenario Outline: Complete a race on the preloaded starter layout
    Given a clean profile uses the preloaded starter city
    When a player drives that city in <mode>, clears the supplied checkpoints in order, and re-enters Start / Finish
    Then the run finishes on the supplied starter layout

    Examples:
      | mode         |
      | Time Trial   |
      | Split-screen |

  Scenario: Take a shortcut through an unobstructed gap
    Given the next required checkpoint is on an isolated straight road across an unobstructed gap of level lawn within the board
    And the checkpoint is a legacy marker without a recorded road step
    When the player drives across the lawn and the car's centre enters the checkpoint cell
    Then the car crosses the gap and clears the checkpoint without following a connected road route

  Scenario: Enter a later checkpoint early
    Given checkpoint 1 is the next required checkpoint for Player 1
    When Player 1 enters checkpoint 2 first
    Then checkpoint 1 remains the next required checkpoint for Player 1
    And Player 2's progress is unchanged

  Scenario: Move the active checkpoint cue in Time Trial
    Given checkpoint 1 is active and checkpoint 2 is visible ahead in the Time Trial viewport
    And checkpoint 1 marks the upper road of a crossing
    When the player's car enters checkpoint 1's cell on the lower road
    Then checkpoint 1 still carries the active cue
    When the player's car clears checkpoint 1 on the marked upper road
    Then checkpoint 2 carries the active accent, distinguishing it from cleared and upcoming checkpoints at racing speed
    And checkpoint 1 no longer has the active cue

  Scenario: Show different active checkpoints in split-screen
    Given both players are approaching checkpoint 1 and can see checkpoints 1 and 2 in their views
    When Player 1 clears checkpoint 1 while Player 2 has not yet entered it
    Then only checkpoint 2 carries the active accent in Player 1's pane
    And only checkpoint 1 carries the active accent in Player 2's pane
    And each accent is readable at racing speed in its own pane

  Scenario Outline: Locate a hidden in-frame checkpoint regardless of car visibility
    Given the next required route checkpoint is in frame and hidden by scene geometry
    When the chase view is drawn <car_visibility>
    Then the occluded checkpoint accent indicates its location regardless of what still hides it
    And the direction arrow points toward the checkpoint
    And another player's pane shows an occluded accent only if its own active checkpoint is hidden in-frame there
    And nothing is cut away or faded solely to reveal the checkpoint

    Examples:
      | car_visibility                                                 |
      | with the followed car unobstructed                             |
      | while the followed car is obscured                             |
      | after a cutaway or fade reveals the car but not the checkpoint |

  Scenario Outline: Guide the player to hidden in-frame Start / Finish regardless of car visibility
    Given the player has cleared every route checkpoint and has not finished
    And Start / Finish is in frame and hidden by scene geometry
    When the chase view is drawn <car_visibility>
    Then the direction arrow points toward Start / Finish regardless of what still hides it
    And Start / Finish receives no new 3D accent
    And nothing is cut away or faded solely to reveal it

    Examples:
      | car_visibility                                                 |
      | with the followed car unobstructed                             |
      | while the followed car is obscured                             |
      | after a cutaway or fade reveals the car but not Start / Finish |

  Scenario Outline: Follow the direction arrow to an off-screen target
    Given the player's next required target is <target>
    When the target is off-screen, <position>
    Then the direction arrow in that player's HUD indicates which way to head toward it
    And any other pane's arrow continues to guide its own player relative to that pane's view
    And the cue does not prescribe a route or change the cell-entry rule

    Examples:
      | target             | position                |
      | a route checkpoint | past the left edge      |
      | a route checkpoint | past the right edge     |
      | a route checkpoint | past the top edge       |
      | a route checkpoint | past the bottom edge    |
      | a route checkpoint | behind the chase camera |
      | Start / Finish     | past the left edge      |
      | Start / Finish     | past the right edge     |
      | Start / Finish     | past the top edge       |
      | Start / Finish     | past the bottom edge    |
      | Start / Finish     | behind the chase camera |

  Scenario Outline: Read every active-target cue at racing speed
    Given a player is racing toward their next required target in <view>
    When the player drives at racing speed
    Then the active checkpoint accent is readable when the checkpoint is in frame and unobstructed
    And the occluded checkpoint accent is readable when the checkpoint remains hidden in frame
    And the HUD direction arrow is readable whether the required checkpoint or Start / Finish is visible, hidden in frame, or off-screen

    Examples:
      | view                                    |
      | Time Trial                              |
      | their pane in side-by-side split-screen |
      | their pane in stacked split-screen      |

  Scenario Outline: Retire the active cue after the final route checkpoint
    Given a player in <mode> races a course with any valid number of route checkpoints
    And the final required checkpoint marks the lower road of a crossing
    When the player's car enters that checkpoint's cell on the upper road
    Then the active cue and direction arrow still guide the player to that checkpoint
    When the player's car clears that checkpoint on the marked lower road
    Then the checkpoint loses its active cue in that player's view, including its occluded accent
    And the player's direction arrow switches to Start / Finish without adding a 3D accent there

    Examples:
      | mode         |
      | Time Trial   |
      | Split-screen |

  Scenario: Keep hidden and off-screen guidance independent in split-screen
    Given both players still need the same final route checkpoint
    And the checkpoint is unobstructed in Player 2's pane
    When scene geometry hides the in-frame checkpoint in Player 1's pane
    Then the occluded checkpoint accent appears only in Player 1's pane
    And Player 2's pane keeps its unobstructed accent and its own direction arrow
    When the checkpoint moves off-screen in Player 1's pane
    Then Player 1's arrow guides them toward the off-screen checkpoint without changing Player 2's guidance
    When Player 1 clears the checkpoint before Player 2
    Then only Player 1's arrow switches to Start / Finish, even if it is hidden or off-screen
    And Player 2's active checkpoint cue and direction arrow still identify the final route checkpoint

  Scenario: Complete the run after clearing checkpoints
    Given neither player has finished
    And Player 2 has cleared every route checkpoint in order
    When Player 2 re-enters Start / Finish
    Then Player 2 wins the run
    And the results banner identifies the winning player by their player label and Rally Chrome player identity styling
    And the results show the winning time from GO! to the finish and show each player's cleared checkpoint count out of the route total, without per-checkpoint split times

  Scenario Outline: Make a forward slide visible
    Given a player is approaching their next checkpoint in <mode>
    When their car sustains a forward slide with its nose pointing away from its direction of travel
    Then the view settles toward the direction of travel while the nose remains visibly angled away from the view's forward axis
    And the next checkpoint cue remains distinguishable at racing speed when the checkpoint is in view
    When the car's heading and direction of travel align again
    Then the view settles smoothly toward their common direction

    Examples:
      | mode         |
      | Time Trial   |
      | Split-screen |

  Scenario Outline: Follow forward travel along the shortest yaw arc
    Given both cameras have settled behind their cars' forward directions of travel
    When Player 1's direction of travel changes <turn>
    And Player 2 continues straight
    Then Player 1's camera smoothly follows the new direction along the shortest yaw arc without spinning around
    And Player 2's camera orientation is unchanged

    Examples:
      | turn                                                                    |
      | without crossing the angle wraparound boundary                          |
      | across the angle wraparound boundary without the car's nose crossing it |

  Scenario: Widen the chase view at speed and settle at a stop
    Given a race is underway with Player 1 stopped in the close chase view
    When Player 1 accelerates forward
    Then the camera widens the view and pulls back slightly
    And the followed car and the street ahead remain readable in the widened view
    And the aim leads modestly along the view's forward axis by a distance proportional to the car's forward speed up to a limit
    When Player 1's forward speed dwindles while their car is still sliding sideways
    Then the view eases toward the car's heading without jitter
    When Player 1 comes to a stop
    Then the camera settles smoothly back to close framing, following the car's heading
    And the look-ahead settles back toward the car
    When Player 1 reverses
    Then the camera follows the car's heading rather than turning around to follow backward travel
    And the look-ahead stays settled toward the car

  Scenario: Keep Player 2's framing independent of Player 1's speed
    Given Player 1 is stopped in split-screen and Player 2's chase camera has settled
    And Player 2's car position, heading, and motion remain unchanged throughout
    When Player 1 accelerates and their chase view widens and pulls back
    And Player 1 slows to a stop and their chase view settles back to close framing
    Then Player 2's camera framing is unchanged at every point from the start of acceleration through the return to close framing
    And this includes Player 2's field of view, follow distance, and look-ahead

  Scenario: Keep the followed car visible around a dense corner
    Given a player is approaching a dense corner in Time Trial or split-screen
    When buildings intervene between the chase camera and the followed car
    Then only the intervening buildings are cut away or faded enough to keep that car visible
    And no other pane inherits that view's cutaway or fade
    And the treatment does not change collision or race progression
    When the buildings no longer obstruct the car from that camera
    Then those buildings return to their ordinary appearance in that view

  Scenario Outline: Keep post-processing within each split-screen pane
    Given hardware-rendered split-screen uses the <layout> layout
    And only Player 1 has a bright gantry light in view near the divider
    When the game draws both chase views and redraws them after a viewport resize
    Then the light's halo stays within Player 1's pane
    And each pane fills its own bounds and applies the atmospheric fade using its own camera view

    Examples:
      | layout       |
      | side-by-side |
      | stacked      |

  Scenario Outline: Keep the street and race HUD readable during a run
    Given a race-ready city snapshot is loaded for <view>
    When the players gain control
    Then the race view fills the viewport, with the leave control overlaid rather than taking up space above the view
    And each pane renders the miniature city scenery defined in Stage
    And in hardware WebGL, distant scenery and ink take on the shared twilight palette defined in Stage with a stronger fade than in Builder and with crisp edges
    And the followed car and nearby route retain their colours, contrast, and crisp edges, and the HUD retains its colours and sharpness
    And each pane's HUD keeps the street ahead readable and, in split-screen, identifies the player for that pane
    And each pane shows its player's exact cleared checkpoint count and the route total throughout the active run, including on long routes and on the return to Start / Finish
    And each pane shows its player's target guidance and driving and drift bindings
    And decorative scene dressing does not alter collisions, gap traversal, or checkpoint progression

    Examples:
      | view                      |
      | Time Trial                |
      | side-by-side split-screen |
      | stacked split-screen      |

  Scenario Outline: Leave Mode 2 before, during, or after a race
    Given Mode 2 is showing <state>
    When the player reaches the exit control by keyboard
    Then the control shows visible focus
    When the player activates the exit control by keyboard or pointer
    Then the player returns under City Builder's originating-view rules

    Examples:
      | state                                     |
      | the Garage                                |
      | race setup after Start race               |
      | the prestart countdown                    |
      | a race setup failure after Start race     |
      | an active race                            |
      | a finished race                           |

  Scenario: Tap, release, hold, and reverse steering
    Given a car is moving forward without contact and its steering is centred
    When the player briefly taps left
    Then the body turns less during the tap than it would with immediate full left lock under the same conditions
    When the player releases left
    Then the steering returns to centre without restoring the body's earlier heading
    When the player holds a full-strength left input
    Then the steering builds to full left lock
    When the player switches directly to a full-strength right input
    Then the steering crosses neutral before building to full right lock

  Scenario: Keep Player 2's steering independent of Player 1
    Given two split-screen runs start from the same race state
    And neither car makes contact and neither race finishes at any point in the comparison
    When Player 2 gives the same inputs on the same ticks in both runs and only Player 1's steering input differs
    Then Player 2's steering level and car pose match at every compared tick

  Scenario: Preserve the steering advance when contact rejects a turn
    Given a car is holding a steering input and has not yet reached full lock
    When a same-tick collision retry rejects its proposed heading change
    Then the car keeps its previous heading for that tick unless contact itself turns it
    And any change in heading comes only from contact
    And its steering level is the result of exactly one advance toward the held input

  Scenario Outline: Show the car's actual travel and steering at the wheels
    Given a race is underway in <view>
    When a car travels forward or backward along its heading
    Then its road wheels roll in the direction of that travel and roll faster as that speed increases
    When the car stops or slides purely sideways
    Then its road wheels do not roll
    When that car's steering builds toward lock, returns to centre, or crosses centre
    Then its front wheels visibly follow that car's existing steering when the wheels are in view, even at a standstill
    And with the car supported on level ground, the road wheels stay grounded and clear of the body through steering lock
    And the visual wheel animation does not change driving response or collisions

    Examples:
      | view                      |
      | Time Trial                |
      | side-by-side split-screen |
      | stacked split-screen      |

  Scenario: Read a drift from smoke and skid marks
    Given a car is cornering on asphalt
    When its rear slides
    Then cel-shaded smoke puffs and crisp dark skid marks follow the sliding tyres

  Scenario Outline: Read loose ground from dust
    Given a car is driving on drivable <ground>
    When the tyres slip
    Then off-road dust rises from the slipping tyres

    Examples:
      | ground |
      | grass  |
      | sand   |
      | dirt   |

  Scenario: Show weight transfer and impact in split-screen
    Given both cars are visible in a split-screen race
    When one car accelerates, brakes, or corners
    Then its rig pitches with longitudinal load and rolls with lateral load
    When the same car hits a wall hard and the other car is clear of contact
    Then its rig shows a brief impact squash and its chase view kicks
    And the other player's chase view gets no impact kick
    And the visual squash and camera kick do not change the simulated contact volume or race progression

  Scenario: Tune and export live development settings
    Given a race is opened in development with `?tune`
    When a developer changes a handling or surface slider
    Then the active simulation uses the adjusted value
    When the developer clicks export once
    Then the panel copies the active tuning values as JSON to the clipboard

  Rule: The Sports Car and Truck reward different driving on asphalt and rough ground

    These handling rules apply in Time Trial and split-screen. Tuning figures for
    shift speeds, torque split, suspension travel and pitch response are illustrative,
    not requirements.

    Scenario: Carry speed and steer on the throttle in the Sports Car
      Given the lightweight, short-wheelbase Sports Car (01) is on clear, level asphalt
      When the player accelerates along a straight long enough to reach top speed
      Then it reaches a higher top speed than any other car can reach on that surface
      When the player feeds in power while cornering near the limit without the handbrake
      Then the rear-wheel drive can break rear grip and rotate the car into a slide under throttle
      And the car responds quickly to steering corrections

    Scenario: Use the Truck's traction instead of asphalt top speed
      Given the very heavy, long-wheelbase endurance rally-raid Truck (02) and the Sports Car run the same clear sections separately
      When each car accelerates from rest on loose sand and drives a rough, traversable climb
      Then the Truck launches strongly with permanent four-wheel drive biased toward the rear
      And the Truck sustains pull uphill and covers the loose sand and rough climb faster than the Sports Car
      When each car reaches top speed on level asphalt
      Then the Truck's top speed is lower than the Sports Car's

    Scenario: Hold a Truck powerslide and drive out of it
      Given the Truck is entering a broad bend with room to slide
      When the player holds power and countersteers through a sustained slide
      Then the Truck holds a controllable slip angle rather than continuing to rotate into a spin
      When the player unwinds the steering toward the exit under power
      Then the Truck regains traction and pulls away without needing to lift off

    Scenario: Shift automatically and feel the change in pull and engine braking
      Given the player drives the Sports Car or Truck along a clear straight
      When they accelerate through the forward speed range and lift off at different speeds
      Then the car selects among six forward gears without a shift input
      And both driven pull and lift-off engine braking vary with speed and selected gear
      When the player applies the brake from forward speed
      Then the car slows faster than it would on lift-off alone
      And the Truck sheds speed promptly and predictably despite its mass

    Scenario: Read available traction in the chassis and wheels
      Given the player drives the Sports Car or Truck over level ground and uneven but traversable grades
      When the player accelerates, brakes or corners
      Then the body visibly pitches and rolls with weight transfer
      And the wheels visibly compress or extend relative to the body as local support changes
      And grade and tyre contact affect how much drive, braking and cornering grip the car can put to the ground
      When the Truck crosses a succession of rough bumps
      Then its long-travel suspension moves freely early in its stroke and resists more as it compresses
      And it damps the resulting bounce rather than continuing to oscillate

    Scenario: Let the Truck's mass dominate car-to-car contact
      Given the Truck and a lighter car approach each other head-on at the same speed on level ground in split-screen
      When their bodies meet squarely
      Then the Truck's velocity changes less than the lighter car's
      And neither car passes through the other or takes damage

  Rule: The Sports Car and Truck differ in pitch trim and landing response

    Scenario: Apply the same gravity to both cars in flight
      Given the Sports Car and Truck take off with matching vertical motion in separate runs
      When they fly clear of contact
      Then gravity changes their vertical velocity at the same rate regardless of mass

    Scenario: Trim pitch in flight without steering in the air
      Given matching airborne runs in the Sports Car or Truck are clear of contact
      When the player compares neutral pedals with gas alone or brake alone
      Then gas nudges the nose up and brake nudges it down relative to neutral
      And both pitch effects are weaker on the Truck than on the Sports Car
      When the player steers while still airborne
      Then steering does not turn the car or redirect its flight

    Scenario: Compare suspension response on landing
      Given the Truck and Sports Car approach the same landing slope in separate jumps at comparable speeds
      When both land at comparable angles to the slope and their directions of travel
      Then the Truck absorbs more of the impact in its suspension and returns to controlled driving sooner

  Rule: A bridge crossing provides two independent driving routes

    Scenario: Drive an authored ascent, bridge and descent
      Given a race-ready Builder city has an elevated bridge with smooth, connected straight ramps at both ends
      When a player drives across the bridge from either direction along the clear lane
      Then the car stays grounded from the approach through both ramps and the level span
      And contact follows the road grade while supports and edge protection leave the connected exits open

    Scenario Outline: Drive both ways through the starter crossing and finish the race
      Given a player is racing on the starter city in <mode>
      When the followed car drives over the bridge and under it from both directions
      Then the car stays grounded on the road it entered until it takes a connected exit
      And contact, grip, wheels, shadows, and tyre effects follow that road's height and surface
      And the chase view keeps the followed car and the route ahead readable through each crossing
      When a player clears all starter checkpoints in order and returns to Start / Finish
      Then that player can finish the run

      Examples:
        | mode         |
        | Time Trial   |
        | split-screen |

    Scenario Outline: Keep both routes independent of road storage order
      Given two snapshots of the same crossing differ only in which deck is stored first
      When a car enters the <deck> using the same approach and driving inputs in both snapshots
      Then it follows the entered deck with the same height, grip, and contact in both runs

      Examples:
        | deck       |
        | lower deck |
        | upper deck |

    Scenario: Pass directly above another player without contact
      Given the players in split-screen approach the crossing on different decks with vertical clearance between the whole cars
      When their car bodies overlap in plan at the crossing
      Then neither car collides with the other and each continues on its own deck
      And any camera or visibility adjustment for one pane leaves the other pane's presentation unchanged

    Scenario Outline: Stay on the entered deck through contact and recovery
      Given the car is driving on the <deck> at a bridge crossing
      When its body hits <obstacle> and contact is resolved
      Then the collision does not snap the car to the other deck
      And it keeps driving on the entered deck if it remains supported there
      And if that impact triggers automatic recovery at the crossing, it resumes on the entered deck
      And from that deck it can continue through a connected exit

      Examples:
        | deck        | obstacle                               |
        | upper deck  | a guardrail along an exposed deck edge |
        | lower deck  | a support beside the lower lane        |
        | either deck | the other car on the same deck         |

    Scenario: Recover on the same route at a stacked crossing
      Given an upper road at step 7 crosses a lower road at step 3
      And the player is driving on the upper road
      When a guardrail collision at the crossing triggers automatic recovery
      Then the car resumes on the upper road at step 7
      And the player can continue through the upper road's connected exit

    Scenario Outline: Keep the chase view readable through elevation changes
      Given a player is driving toward <feature> in Time Trial or a split-screen pane
      When the player drives through that feature in either direction
      Then the chase view keeps the followed car and the route ahead readable
      And any cutaway or fade in that view leaves the other pane's visibility unchanged in split-screen

      Examples:
        | feature             |
        | a road cutting      |
        | a cliff-side turn   |
        | a hill crest        |
        | a bridge transition |

  Rule: Start / Finish and checkpoint progress use the marked deck

    For a marker with a recorded road step, entry occurs when the car's centre moves onto
    that road surface within the marked cell. For a compatible marker without
    a recorded step, entry occurs when the car's centre enters the cell at the eligible
    deck's level. Each racer advances on entry at their next required checkpoint.
    After the last checkpoint, re-entry at Start / Finish completes the run.
    Neither flight without touchdown nor automatic recovery itself counts as entry.
    The first racer to finish in split-screen wins.

    Scenario: Land inside the next checkpoint after entering its cell in flight
      Given a car approaches its next checkpoint airborne
      When its centre crosses into the checkpoint cell in flight
      Then the checkpoint remains pending even if the car passes through the marked height
      When it touches down inside the eligible checkpoint area on the correct deck
      Then the checkpoint clears once without requiring the car to leave and re-enter

    Scenario Outline: Stage the cars at the local height of the marked road
      Given a race-ready city has Start / Finish on <road>
      When the player starts Time Trial or split-screen
      Then each car starts grounded in the marked cell at its pose's height on that road
      And the starting poses are road-aligned, fully supported by drivable road on that deck or its joins, within the board and clear of obstacles and the other car
      And spawning does not count as a finish

      Examples:
        | road                                        |
        | a hillside ramp                             |
        | the lower road at step 3 under a bridge at 7 |
        | the upper bridge at step 7 over a road at 3   |

    Scenario: Preserve the established start when it remains safe
      Given an already supported layout has an established heading and starting positions
      When a run starts with cars that fit at those poses
      Then those poses are used, centred in Time Trial and laterally offset in split-screen
      When a run starts with cars that need different poses and safe fallback poses exist
      Then the cars use the safe poses on the marked road

    Scenario: Give vertically aligned checkpoints independent progress in split-screen
      Given checkpoint 1 is on the upper deck and checkpoint 2 is on the lower deck in the same cell
      When both car centres enter the cell, Player 1 on the upper road and Player 2 on the lower road
      Then only Player 1 clears checkpoint 1 and receives checkpoint 2 as the next target
      When both re-enter the cell on the opposite roads
      Then Player 1 clears checkpoint 2 and Player 2 clears checkpoint 1

    Scenario Outline: Check entry on level lawn beside a checkpoint's road
      Given the next checkpoint has <road_step> and its cell has one eligible level road deck
      When the car's centre enters the checkpoint cell on passable lawn at that deck's level
      Then <result>

      Examples:
        | road_step             | result                                   |
        | no recorded road step | the checkpoint clears                    |
        | a recorded road step  | the checkpoint remains the next target   |

    Scenario: Clear an explicit checkpoint after entering its cell across the verge
      Given the next checkpoint has a recorded road step
      And the car has entered the checkpoint cell on lawn outside the marked road surface
      When the car's centre reaches that road surface without leaving the cell
      Then the checkpoint clears

    Scenario: Finish Time Trial on the selected deck after clearing the route
      Given the player has cleared every checkpoint in order and Start / Finish is on the upper road of a crossing
      When the car's centre enters that cell on the lower road
      Then the timer continues
      When the car's centre re-enters the cell on the upper road
      Then the run finishes

  Rule: Results let players replay, change cars, or return to the originating view

    Scenario Outline: Present results over the finished street
      Given a <mode> run was launched from <origin>
      When the run finishes
      Then a borderless, shadowless Rally Chrome results card appears over the finished street view
      And it offers REMATCH and GARAGE, with <exit> as the exit action
      When the player activates <exit> by keyboard or pointer
      Then the player returns under City Builder's originating-view rules, without writing city saves

      Examples:
        | mode         | origin          | exit    |
        | Time Trial   | City Builder    | BUILDER |
        | Time Trial   | the launch menu | MENU    |
        | Split-screen | City Builder    | BUILDER |
        | Split-screen | the launch menu | MENU    |

    Scenario: Show the final time and city best on Time Trial results
      Given a Time Trial is underway on a supplied city snapshot
      When the player finishes the run
      Then the results card shows the final time and the supplied city's local BEST
      And it distinctly highlights a new personal best using the Rally Chrome personal-best accent
      And a slower finish does not receive the new-best highlight

    Scenario Outline: Rematch directly on the same starting grid
      Given a <mode> run has finished on a supplied city snapshot
      When the player activates REMATCH by keyboard or pointer
      Then the cars return directly to the starting grid with the same snapshot, mode, and car choices in player order, without opening Garage
      And a fresh countdown begins with no checkpoint progress or run time carried over
      And no city save is written

      Examples:
        | mode         |
        | Time Trial   |
        | Split-screen |

    Scenario: Require fresh keyboard activation to rematch after finishing
      Given a player holds a keyboard activation key during the active run
      When the run finishes and the results appear while the key is still held
      Then repeats of the held key do not start a rematch
      And a repeated activation key does not start a rematch even when REMATCH has keyboard focus
      When the player releases the key and activates REMATCH with a fresh keyboard press while it has focus
      Then a rematch starts

    Scenario: Return to Garage to change cars
      Given the results are visible
      When the player activates GARAGE by keyboard or pointer
      Then car selection opens on the same city snapshot and mode with each player's last car preselected
      And each participating player can change their car
      And no new run starts until Start race is activated

  Rule: Rally Chrome is available for comparison outside the player-facing game

    Scenario: Find the Chrome specimen through Studio
      Given a reviewer has opened Typography or Look-Dev in Studio
      When they follow Rally Chrome in the Studio drawer
      Then the Rally Chrome chapter opens with Rally Chrome marked as the current page
      And the same drawer links back to Typography and Look-Dev

    Scenario: Keep the specimen out of player navigation
      Given a player enters the game through index.html
      When they view any player-facing screen reached from that entry point
      Then the screen presents no link to the Rally Chrome chapter

    Scenario: Compare Rally Chrome on a dusk street
      Given a reviewer opens the Rally Chrome chapter directly
      When they inspect the specimen
      Then borderless, shadowless parallelogram buttons and tabs show 4°, 8°, and 11° slant samples with unskewed text
      And the specimen shows flat fills, frosted-dusk translucency, and a subtle hard-light backing treatment for comparison
      And each slant and backing variant is labelled and shown over the same dusk street capture
      And hard-light is applied only to the decorative backing, while foreground text and telemetry use normal blending
      And the specimen shows hardware keycaps, Garage spec cards, and both solo and two-player Rally HUD overlays over that same capture
      And the timer, checkpoint progress, and bearing to the next required target are readable in the solo HUD and in each split-screen pane
      And interactive samples are keyboard-operable with visible focus and expose their selection state where applicable
      And using the samples does not start a race, change a saved city, or update a Time Trial best
```
