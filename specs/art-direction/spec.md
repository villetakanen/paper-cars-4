---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-26T06:54:04Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-26T06:56:46Z"
---

# Art Direction

## Context

The game uses a shared palette for interface and race graphics. Giving colours stable names and referring to them by role lets the palette change while each use keeps its meaning. The [Colours chapter in Studio](../../apps/studio/content/art-direction/colours.mdx) shows the colours and explains their intended uses.

## Blueprint

The [production stylesheet](../../packages/design/colour-tokens.css) defines the shared colour tokens as CSS custom properties and is the single source for the game and Studio. A palette token gives a colour value a stable name. A semantic role names what a colour is used for and refers to a named palette token through CSS `var()`.

## Scenarios

```gherkin
Feature: Art Direction

  Scenario: Look up a shared colour
    Given the game uses a colour from the shared palette
    When a reader looks up that colour in the Studio Colours chapter
    Then the chapter shows the colour's name and describes its intended roles
    And its displayed value and swatch match the palette token the game uses

  Scenario: Change a shared palette value
    Given a game graphic and its Studio swatch use the same named palette token
    When that token's value changes
    Then the graphic and swatch use the new colour
    And the chapter displays the new value with the same name and intended roles
```
