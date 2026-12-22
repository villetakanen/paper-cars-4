---
generated:
  by: openai-codex/gpt-6.2-sol
  at: '2026-12-22T20:16:30Z'
verified:
  - by: human:ville-takanen
    at: '2026-12-22T20:20:32Z'
---

# Vehicle physics

## Context

Speed should change how a player reads an ordinary road bump: the same car can follow it slowly or catch air at speed. A road does not need a jump marker or a special piece to do this. Full three-dimensional motion makes the shape of the road, the space under a bridge, and the angle of a landing matter. Forgiving arcade assistance helps players keep driving after an imperfect landing; automatic recovery keeps a rollover from ending the run.

This applies to every car in Time Trial and split-screen. [Mode 2 racing](../spec.md) owns the existing handling differences, controls and race progression. [Launch ramps](../jumps/spec.md) owns the authored jump piece and its Builder rules; its open lip uses the same loss of support as other driving surfaces.

## Blueprint

The headless fixed-tick race simulation owns each car's three-dimensional position, orientation and linear and angular velocity. Wheel support and body contact use the city snapshot's [terrain and road geometry](../../city-builder/grid/spec.md), including separate decks in the same cell. The car's physical pitch, roll and yaw affect its contact volume, not just its appearance. Race presentation reads the simulated pose and contact state. Vehicle state is race-local; it does not change the supplied snapshot or saved city.

## Scenarios

```gherkin
Feature: Vehicle physics

  Rule: Wheel support and motion determine when a car leaves a surface

    Scenario Outline: Drive the same ordinary road bump slowly and fast
      Given the same car takes the same line over an ordinary road bump with a clear runout, without an authored launch ramp
      When the player crosses the bump at <speed>
      Then <result>

      Examples:
        | speed                                               | result                                                                    |
        | a low speed the wheels can follow                   | the wheels follow the road and the car stays grounded                     |
        | a reachable speed at which the surface falls away   | all four wheels lose support and a visible gap opens beneath the car       |

    Scenario: Carry motion after takeoff
      Given a car has just lost wheel support over a bump or off an open edge such as the Launch Ramp lip
      When it travels through the air clear of contact
      Then it carries its takeoff momentum and gravity bends its path downward
      And it is not snapped to the road below or pulled toward a landing
      And steering does not redirect its flight through tyre grip

    Scenario: Use the tyres that still have support
      Given a car is crossing uneven but traversable road or terrain
      When some wheels unload while others still support the car
      Then the supported wheels respond to their local surface and load
      And unsupported tyres do not supply ground drive, braking or cornering grip
      And the car retains its handling profile and existing controls

  Rule: A drop removes support; a solid face blocks only where it is present

    Scenario Outline: Approach an unguarded terrain cliff from either side
      Given a vertical terrain cliff with no barrier along its upper edge
      When the car approaches <side>
      Then <result>

      Examples:
        | side                           | result                                                          |
        | from below and into the face   | the body hits the face instead of climbing or passing through it |
        | from above and over the edge   | the car falls under gravity once its wheels lose support        |

    Scenario Outline: Approach an exposed bridge edge
      Given a car is driving on the upper bridge deck
      When it reaches <edge>
      Then <result>

      Examples:
        | edge                                  | result                                                               |
        | a guardrail in the body's path        | it hits the rail instead of passing through it or snapping to a lower deck |
        | an open edge with no barrier in the way | it falls once it loses support instead of following an invisible wall |

  Rule: Three-dimensional contact depends on the bodies' actual paths

    Scenario Outline: Pass above or below when there is clearance
      Given the car's path overlaps <object> when viewed from above
      When the car travels <path> with its whole body clear
      Then there is no collision and the car is not moved to another deck

      Examples:
        | object                        | path                      |
        | a bridge deck                 | beneath its underside     |
        | the other car in split-screen | above it on the upper deck |
        | a solid obstacle              | over its top in flight    |

    Scenario: Hit a bridge slab from below
      Given a car is airborne below a bridge slab
      When its body strikes the underside
      Then the impact changes its motion without letting it pass through the slab or arrive on top of it

    Scenario: Tumble after an off-centre impact
      Given a car has enough momentum for an off-centre hit to overturn it
      When its body strikes a solid obstacle or the other car
      Then contact changes its linear and angular motion according to the point and direction of impact
      And the car can pitch, roll, yaw and tumble with that rotation affecting subsequent contacts
      And neither body passes through the other or takes damage

    Scenario: Contain a tumbling or airborne car at the city board edge
      Given a car is moving toward the outer boundary of the city grid
      When any part of its body reaches that boundary, even above the ground or while rotating
      Then contact keeps the whole car inside the board without an overhang allowance
      And the decorative tabletop does not set the boundary

  Rule: Landing and recovery return the player to driving without changing race progress rules

    Scenario: Land on the surface the car reaches
      Given the same car approaches a drivable landing slope at comparable speeds in two jumps
      When its wheels meet the slope aligned with the surface and direction of travel in one jump and misaligned in the other
      Then landing responds to the actual contact angle and speed rather than snapping the car flat
      And the aligned landing settles and regains usable grip sooner than the misaligned one
      And arcade assistance can settle an imperfect wheels-first landing so the player can drive on

    Scenario: Recover automatically after a rollover leaves the car unable to drive
      Given a racer has cleared some checkpoints and rolled onto the roof
      When the car cannot resume drivable wheel contact
      Then automatic recovery returns it to a drivable pose within the board without a reset input
      And the player continues the same timed run with the same car and earned checkpoint progress
      And recovery itself does not clear a checkpoint or trigger a finish

    Scenario: Continue to use the marked deck after a jump
      Given the next required checkpoint has a recorded road step
      When the car flies into the marked cell without touching down on the selected deck
      Then the checkpoint remains pending
      When the car touches down inside the eligible checkpoint area on the selected deck
      Then the checkpoint clears once under the normal Mode 2 entry rules
```
