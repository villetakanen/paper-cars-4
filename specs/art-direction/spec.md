---
generated:
  by: anthropic/claude-fable-5-2
  at: "2026-12-26T21:03:55Z"
verified: []
---

# Art Direction

## Context

The game uses two unrelated colour sets. The interface palette colours menus, HUD and Builder controls. The car identity colours mark which player a car, HUD or result belongs to. Referring to interface colours by role, and to identity colours through the player they are assigned to, lets values change while each use keeps its meaning. The [Colours chapter in Studio](../../apps/studio/content/art-direction/colours.mdx) shows both sets and the rules for using them.

## Blueprint

The [production stylesheet](../../packages/design/colour-tokens.css) defines both sets as CSS custom properties and is the single source for the game and Studio.

- **Interface palette.** A palette token gives a colour value a stable name. A role names what a colour is used for and refers to a palette token through CSS `var()`. Stylesheets write roles: `--ui-white`, `--ui-black`, `--ui-brand`, `--ui-cta` for the action that outranks the others on a screen, and `--ui-feedback` for the item the player is on, has selected or can commit.
- **Car identity colours.** A numbered, unnamed set of equal colours, `--race-colour-1` onwards. A colour's number is not a player number. The game assigns a colour to each player and exposes it as `--player-colour` on that player's elements. Identity styling reads `--player-colour` only, and interface chrome never uses the set.

## Scenarios

```gherkin
Feature: Art Direction

  Scenario: Look up an interface colour
    Given the game uses a colour from the interface palette
    When a reader looks up that colour in the Studio Colours chapter
    Then the chapter shows the colour's name and the roles that use it
    And its displayed value and swatch match the palette token the game uses

  Scenario: Look up a car identity colour
    Given the game assigns a car identity colour to a player
    When a reader looks up that colour in the Studio Colours chapter
    Then the chapter shows its token and value without a colour name
    And the chapter explains that players are assigned colours by the game

  Scenario: Change a shared colour value
    Given a game graphic and its Studio swatch use the same token
    When that token's value changes
    Then the graphic and swatch use the new colour
    And the chapter displays the new value with the same intended use

  Scenario: Reassign a player's colour
    Given a player's Garage column, HUD and result row read the player colour
    When the game assigns that player a different car identity colour
    Then all of that player's identity marks use the new colour
    And the call to action and the other player's marks are unchanged
```
