---
generated:
  by: google/gemini-4-neon
  at: "2026-12-17T12:36:00Z"
verified: []
---

# Mode 2 racing

## Context

[City Builder](../city-builder/spec.md) supplies open-city courses for solo runs against the clock and head-to-head races on one keyboard. The supplied city determines what players drive and the order in which they clear checkpoints, while leaving the route between them open.

Distinct paper cars let players trade speed and drift for grip and control. Cornering speeds give players time to read the street and steer through city corners. Glancing wall contact lets players keep moving, so shortcuts and close racing stay playable without requiring the damage and repair loop from [Paper Car Mechanics](../../vision.md#paper-car-mechanics).

A follow camera that tracks forward travel rather than locking to the car’s nose lets players see the body rotate during a slide while keeping the street ahead readable.

## Blueprint

### Race modes and car choice

- **Time Trial** is a solo race in a single full-screen viewport. **Split-screen** is a shared-keyboard race: two players drive simultaneously in separate views of the same city. [City Builder and the launch menu](../city-builder/spec.md) select which city's snapshot to supply.
- Before either kind of race starts, each participating player independently chooses their car from these three options:

| Car | Handling |
| --- | --- |
| Sports Car | Highest top speed, agile and drifty, with a light feel |
| Family Car | Balanced speed, acceleration, and grip, with predictable handling |
| Jeep | Sturdy, heavier feel, higher grip and slightly lower top speed than the Family Car, with stronger control through tight corners |

Each archetype has a distinct low-poly silhouette with clean graphic cel shading, crisp slate-indigo outlines, grounded contact shadows, and near-sunset headlight and crimson tail-light glows. In split-screen, the two cars remain visually distinguishable as Player 1's and Player 2's cars in either view, even when both players choose the same archetype. Meshes allow for future vertex crumpling; impacts do not cause damage in this version. Repair slots remain visible but do not repair cars.

### Driving and contact

| Player | Driving | Handbrake / drift |
| --- | --- | --- |
| Player 1 (including Time Trial) | WASD | Left Shift or Space |
| Player 2 | Arrow keys | Right Shift or Enter |

In both race modes, grounded lateral grip eases away progressively under sustained hard cornering at speed. Countersteering can reduce slip more than holding the turn. Under matched fast cornering without the handbrake, the Sports Car breaks away most readily, then the Family Car, then the Jeep. The handbrake reduces lateral grip while cornering. Handbrake drift response, grip, and speed differ noticeably by archetype.

Before contact resolution, the car’s total planar speed, including sideways motion, cannot exceed its archetype’s top speed. A separate reverse-drive limit applies to the longitudinal component.

Each car starts with centred steering. On each fixed simulation tick, its steering level eases toward its own left or right input, or back to centre when that input is released. A held input builds to full lock; a reversal moves through neutral before building lock in the opposite direction. Steering level is separate from the car body's heading: centring the steering does not restore an earlier heading. A brief tap from centre produces less heading change during the tap than applying full lock immediately under the same conditions.

At settled full lock, the steering-induced heading change per tick is smaller at high forward speed than at mid forward speed for the same car under otherwise matching conditions. The same steering direction turns the body in the opposite direction when reversing. Steering alone does not pivot a stationary car, but the car can turn as it pulls away.

Each car advances its steering exactly once per fixed tick. A same-tick collision retry may reject the proposed heading change, but does not advance steering again, undo that tick's steering advance, or treat a held input as released. With the same starting race state and inputs on the same ticks, car poses match at equal tick counts regardless of how frames group those ticks.

Steering input does not directly change longitudinal drag or follow-camera settings.

Lifting off the accelerator without braking lets the car carry momentum into a corner. From the same forward-driving state, with no contact and all other inputs equal, braking slows the car faster than coasting. With neutral input, the car settles without reversing. Holding the brake brings the car through zero speed into reverse without a second press.

Each car uses an oriented box or a set of circles that moves with its heading and matches its body's width and length. The car body collides with the rotated footprints of placed buildings and raised scenery obstacles (including raised terrain and placed autumn trees), the outer edges of the city grid's bounding rectangle, and the other car in split-screen. Space outside an obstacle's footprint is not blocked by that obstacle. The body stays inside the board without an overhang allowance; the decorative tabletop does not set the driving boundary. Glancing contact lets the car slide along the surface instead of killing its speed, and direct impacts rebound lightly rather than letting the body clip into the obstacle or through the edge.

Players choose how to reach each checkpoint, including crossing unobstructed gaps between road tiles. Level lawn and drivable blocks, including the covered underpass, remain passable. Decorative scene dressing, including off-grid foliage, does not alter collisions, gap traversal, or checkpoint and finish rules.

### Race progress and presentation

- Every car starts on the city's Start / Finish cell. Marker entry is based on the car's center entering the cell, not a body's edge crossing it. Each player's progress advances only on entering their next required checkpoint; entering a later checkpoint early does not clear it. After clearing every checkpoint in order, the player must enter Start / Finish again to finish. Spawning there is not a finish. In split-screen, the first player to finish wins the run.
- Each viewport visually distinguishes its player's next required route checkpoint from upcoming and cleared checkpoints. The cue is readable at racing speed in Time Trial and in each split-screen pane, and moves to the next required route checkpoint when that player clears the current one. When the player clears the final route checkpoint, it loses the active cue in that player's viewport. One player's progress does not change the other player's cue. The cue shows where to head, not a required route or gate crossing; marker entry still uses the car's center entering the cell.
- The Time Trial clock starts when the player gains control, whether they drive immediately or wait. The HUD shows checkpoint progress and elapsed time, then the final time at finish. The fastest completed Time Trial for the supplied city is shown as its local best and persists across sessions in `localStorage`, separately from the saved-city library. Edits to the same saved city do not reset its best. An unfinished run, a slower finish, or a split-screen race does not replace that best.
- Each player has an independent high angled top-down follow camera. At spawn it starts behind their car, aligned with its starting heading.
  - While the car travels forward, the view smoothly follows its direction of travel so a sustained slide leaves the nose visibly angled away from the view’s forward axis. When travel and heading align, the view settles toward their common direction. Yaw follows the shortest angular path across wraparound.
  - As the forward component of motion dwindles, the view eases toward the car’s heading without jitter, even if the car is still sliding sideways. While stopped or reversing the view follows the car’s heading without turning around to follow backward travel.
  - The look-ahead distance grows modestly with forward speed along the car’s heading, up to a limit. It leads along the view’s forward axis and settles back toward the car when stopping or reversing.
  - Turning in one player's pane does not reorient the other player's camera.
- Mode 2 renders the supplied city using the shared Northern Dusk graphic cel renderer configuration, active directional shadows, lighting, sky, and scenery defined in [Stage](../city-builder/stage/spec.md) and the shared [race marker presentation](../city-builder/race-markers/spec.md#shared-presentation), updating outline viewport sizing per pane in split-screen. It presents the race HUD in a dark translucent shell.

### Architecture

- The receiver accepts a race-ready snapshot of the existing [city definition](../../src/city/markers.ts): city identity, cell size, placed pieces with coordinates and rotations, Start / Finish, ordered route checkpoints, and repair slots. The supplied snapshot is the source for both rendering and race progress. Mode 2 does not reorder its checkpoints, substitute another city, or write to the saved-city library.
- The receiver uses the existing [grid and marker prerequisites](../city-builder/race-markers/spec.md), without adding a connectivity requirement. An unready snapshot does not start a race.
- Driving and progression are headless. Browser input and Three.js presentation consume their state without owning the course or deciding checkpoint order. Leaving a race returns control to its caller without changing the saved city.

## Scenarios

```gherkin
Feature: Mode 2 racing

  Scenario: Start Time Trial on the active city
    Given the active city is race-ready and differs from the starter layout
    When the player chooses 1 Player and selects the Jeep
    Then one full-screen follow view shows the Jeep at the supplied Start / Finish
    And the HUD shows elapsed run time and progress through the supplied checkpoint sequence

  Scenario: Run the supplied city instead of a default course
    Given a race-ready city snapshot whose streets and marker locations differ from the starter
    When two players start split-screen with that snapshot after choosing Sports Car and Family Car respectively
    Then both chosen cars start at the supplied Start / Finish
    And both views present the supplied streets and markers
    And each player must clear the supplied route checkpoint sequence

  Scenario: Tell the players apart when they choose the same archetype
    Given Player 1 has chosen the Jeep for a split-screen race
    When Player 2 also chooses the Jeep and the race starts
    Then both players drive Jeeps
    And both views show which Jeep belongs to each player

  Scenario: Keep a Time Trial best for the city across sessions
    Given the local best for this city is 40 seconds
    When the player clears every checkpoint in order and re-enters Start / Finish in 38 seconds
    Then the finish time and new local best both show 38 seconds
    When the player returns in a later browser session and finishes the same city in 42 seconds
    Then the finish time shows 42 seconds and the local best remains 38 seconds
    And the result has not changed any other city's best or saved layout

  Scenario: Track a gentle bend and slide under sustained steering
    Given the same car enters two turns from the same fast forward state on a clear, flat course
    When the player uses brief steering taps for a gentle bend in one run and holds steering in the same direction in the other
    And accelerator and brake inputs match across both runs and the handbrake is not used
    Then the car's direction of travel stays close to its heading through the gentle bend
    And the held turn produces a noticeable slip angle between the car's heading and direction of travel

  Scenario: Reduce a slide by countersteering
    Given two runs on a clear, flat course start from the same slide in the same car
    When the player steers opposite the original turn in one run and keeps steering into it in the other
    And accelerator and brake inputs match across both runs and the handbrake is not used
    Then at the end of the same recovery window, the countersteered car's slip angle is smaller than it was at the start of the window
    And it is smaller than the slip angle in the run that continued steering into the turn

  Scenario: Reach noticeable slide onset in archetype order
    Given the Sports Car, Family Car, and Jeep each start a separate run on the same clear, flat course at the same fast forward speed attainable by all three
    And each car starts with centred steering and its direction of travel aligned with its heading
    When the player applies the same sustained steering and pedal inputs in all three runs without using the handbrake
    Then the Sports Car reaches a common noticeable slip-angle threshold first
    And the Family Car reaches that same threshold next, followed by the Jeep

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

  Scenario: Make contact with the other car in split-screen
    Given both cars are approaching the same gap from opposite directions
    When their bodies meet
    Then they collide instead of driving through one another

  Scenario: Take a shortcut through an unobstructed gap
    Given a required checkpoint is across a gap in the streets within the board
    When the player drives through the unobstructed gap and enters that checkpoint
    Then the car crosses the gap and clears the checkpoint

  Scenario: Enter a later checkpoint early
    Given checkpoint 1 is the next required checkpoint for Player 1
    When Player 1 enters checkpoint 2 first
    Then checkpoint 1 remains the next required checkpoint for Player 1
    And Player 2's progress is unchanged

  Scenario: Move the active checkpoint cue in Time Trial
    Given checkpoint 1 is active and checkpoint 2 is visible ahead in the Time Trial viewport
    When the player's car center enters checkpoint 1's cell
    Then checkpoint 2 is visually distinguished as next and checkpoint 1 no longer has the active cue

  Scenario: Show different active checkpoints in split-screen
    Given both players are approaching checkpoint 1 and can see checkpoints 1 and 2 in their views
    When Player 1 clears checkpoint 1 while Player 2 has not yet entered it
    Then Player 1's pane distinguishes checkpoint 2 as next
    And Player 2's pane still distinguishes checkpoint 1 as next

  Scenario: Clear the only active route checkpoint in split-screen
    Given both players see the course's only route checkpoint as active in their panes
    When Player 1 clears it before Player 2
    Then it loses the active cue in Player 1's pane and remains active in Player 2's pane

  Scenario: Complete the run after clearing checkpoints
    Given neither player has finished
    And Player 2 has cleared every route checkpoint in order
    When Player 2 re-enters Start / Finish
    Then Player 2 wins the run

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

  Scenario: Follow forward travel independently across angle wraparound
    Given both cameras have settled behind their cars' forward directions of travel
    When Player 1's direction of travel crosses the angle wraparound boundary without the car's nose crossing it
    And Player 2 continues straight
    Then Player 1's camera follows the new direction along the short arc without spinning around
    And Player 2's camera orientation is unchanged

  Scenario: Look ahead at speed and stay stable through stop and reverse
    Given a race is underway with Player 1 stopped
    When Player 1 accelerates forward
    Then Player 1's camera shifts its aim modestly ahead of the car in proportion to forward speed up to its limit
    When Player 1's forward speed dwindles while their car is still sliding sideways
    Then the view eases toward the car's heading without jitter
    When Player 1 slows to a stop and then reverses
    Then the forward look-ahead settles back toward the car
    And reversing does not flip Player 1's view around

  Scenario: Present Stage scenery and race HUD without altering race rules
    Given a race-ready city snapshot is loaded into split-screen Mode 2
    When the race starts and players drive toward their required checkpoints
    Then both views render the miniature city scenery defined in Stage with the race HUD in a dark translucent shell
    And decorative scene dressing does not alter collisions, gap traversal, or checkpoint progression

  Scenario: Tap, release, hold, and reverse steering
    Given a car is moving forward without contact and its steering is centred
    When the player briefly taps left
    Then the body turns less during the tap than it would with immediate full left lock under the same conditions
    When the player releases left
    Then the steering returns to centre without restoring the body's earlier heading
    When the player holds left
    Then the steering builds to full left lock
    When the player switches directly from holding left to holding right
    Then the steering crosses neutral before building to full right lock

  Scenario: Keep Player 2's steering independent of Player 1
    Given two split-screen runs start from the same race state
    And neither car makes contact and neither race finishes at any point in the comparison
    When Player 2 gives the same inputs on the same ticks in both runs and only Player 1's steering input differs
    Then Player 2's steering level and car pose match at every compared tick

  Scenario: Preserve the steering advance when contact rejects a turn
    Given a car is holding a steering input and has not yet reached full lock
    When a same-tick collision retry rejects its proposed heading change
    Then the car keeps its previous heading for that tick
    And its steering level is the result of exactly one advance toward the held input
```
