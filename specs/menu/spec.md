---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T17:56:34Z"
verified: []
---

# Menu

## Context

The menu is an application-level drawer that gives users access to contextual
navigation and action buttons on the game front page, in Track Builder, and in
Studio. Each host supplies the contents and defines where its navigation and
actions lead.

See the [Menu design article](../../apps/studio/content/ux/menu.mdx).

## Blueprint

The opening button, drawer and dimming layer belong to one menu instance.
The nearest CSS query container supplies its dimensions. Each instance owns
its open state and handles input within that container.

## Scenarios

```gherkin
Feature: Menu

  Scenario: Open a collapsed menu
    Given the menu is collapsed
    When the user activates its menu button
    Then the drawer opens and shows the destinations and actions supplied by the host

  Scenario: Follow a destination
    Given the drawer shows a destination supplied by the host
    When the user selects that destination
    Then the host takes the user there

  Scenario: Choose an action
    Given the drawer is open
    When the user activates an action button
    Then the host performs the action assigned to that button

  Scenario: Close the drawer without choosing an action
    Given the drawer is open
    When the user activates its Close button
    Then the drawer closes and its dimming layer clears
    And the menu button is available again
    And the host stays in the same context without performing a menu action

  Scenario: Use two menus on the same page
    Given the drawer in a narrow container is open and the menu in a wider container is collapsed
    When the user opens the menu in the wider container
    Then each drawer fits within its own container and both are open
    When the user closes one drawer
    Then the other drawer stays open
```
