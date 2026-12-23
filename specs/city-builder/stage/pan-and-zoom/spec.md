---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-23T06:18:14Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T07:15:50Z"
---

# Pan, zoom and rotate

## Context

Players can follow a road across the city, move in close to inspect a junction and turn the view to see behind a building. The same [Stage](../spec.md) surface accepts edits, so players need to be able to move the view with a tool selected without applying it.

## Blueprint

### Shared navigation model

Mouse, keyboard and touch update the same pan, zoom and rotation state. Each input method continues from the view the previous one left on screen.

### Input isolation

A navigation gesture cannot also apply an editing tool or activate a control. Navigation leaves input intended for other controls alone.

## Scenarios

```gherkin
Feature: Pan, zoom and rotate

  Rule: Mouse, keyboard and touch each support all three movements

    Scenario Outline: Pan across a rotated city
      Given the player has turned the view and zoomed in on a junction
      When the player <action>
      Then the junction moves <direction> on screen without changing the view’s zoom or heading

      Examples:
        | action                                       | direction |
        | drags left with the middle mouse button held | left      |
        | drags up with the middle mouse button held   | up        |
        | holds the right arrow key                    | left      |
        | holds the left arrow key                     | right     |
        | holds the up arrow key                       | down      |
        | holds the down arrow key                     | up        |
        | slides two fingers left together             | left      |
        | slides two fingers down together             | down      |

    Scenario Outline: Zoom around a point of interest
      Given a crossing is visible at <anchor> and there is room to zoom both ways
      When the player <action>
      Then the crossing appears <size> and stays at <anchor>

      Examples:
        | anchor                  | action                  | size    |
        | the mouse pointer       | rolls the wheel up      | larger  |
        | the mouse pointer       | rolls the wheel down    | smaller |
        | the centre of the view  | presses +               | larger  |
        | the centre of the view  | presses -               | smaller |
        | the two fingers' centre | spreads the fingers     | larger  |
        | the two fingers' centre | pinches the fingers in  | smaller |

    Scenario Outline: Turn the city around a vertical axis
      Given a junction is at <pivot> and a bend is visible beyond it
      When the player <action>
      Then the bend turns <direction> around the junction
      And the view keeps its tilt and zoom

      Examples:
        | pivot                   | action                             | direction      |
        | the centre of the view  | drags right with the right button  | clockwise      |
        | the centre of the view  | drags left with the right button   | anticlockwise  |
        | the centre of the view  | holds E                            | clockwise      |
        | the centre of the view  | holds Q                            | anticlockwise  |
        | the two fingers' centre | twists two fingers clockwise       | clockwise      |
        | the two fingers' centre | twists two fingers anticlockwise   | anticlockwise  |

    Scenario: Follow a junction through a combined touch gesture
      Given two fingers rest on the Stage with a junction midway between them
      When the player slides, spreads and twists both fingers together
      Then the junction follows their midpoint as the streets enlarge and turn
      And the page stays still at its original scale

    Scenario: Continue navigating with another input method
      Given the player has zoomed in with the wheel and centred a junction with a middle drag
      When the player turns the view with E
      Then the junction stays centred at the chosen zoom
      When the player slides two fingers together without twisting or pinching
      Then the view pans from that heading and zoom

    Scenario: Stop keyboard movement
      Given the player is moving the view with a held key
      When the player releases the key or Builder loses focus
      Then the view stops moving and stays there until fresh input

    Scenario: Scroll a toolbar over the city
      Given the pointer is over a scrollable toolbar
      When the player scrolls with the wheel or swipes the toolbar
      Then the toolbar scrolls and the city view stays still

    Scenario: Operate a control over the city
      Given a Builder control has keyboard focus and uses the arrow keys
      When the player presses an arrow key
      Then the control responds and the city view stays still

  Rule: Moving the view leaves the active edit tool ready to use

    Scenario: Distinguish a right drag from a right-click
      Given the pointer is over a piece that a right-click would erase
      When the player holds the right button, drags beyond click tolerance and returns to the starting point before release
      Then the view turns during the drag
      And releasing neither erases a piece nor opens a context menu

    Scenario: Switch from a pending tap to navigation
      Given the first finger is down on an editable tile with no edit committed
      When a second finger joins it on the Stage and the player moves the view
      Then the pending edit is cancelled
      And lifting one finger and moving or lifting the other makes no edit
      And a fresh single-finger gesture can use the selected tool again

    Scenario: Switch from painting to navigation
      Given a one-finger paint stroke has already changed two cells
      When the player puts a second finger on the Stage and pans across more cells
      Then painting stops when the second finger lands
      And the pan paints no further cells

    Scenario: Turn the view with a piece selected
      Given the player has selected a bend connecting north and east
      When the player pans, zooms and turns the view
      Then the same bend remains selected with its north and east connections
      And no piece is placed
```
