---
generated:
  by: openai-codex/gpt-6.3-astra
  at: "2026-12-23T15:44:24Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-23T20:44:38Z"
---

# Toolbar

## Context

A single vertical strip on the left keeps editing tools within reach while leaving the city in view. Each category takes one slot. Its icon shows the last tool chosen in that category, so players can return to it with one click. Opening the group lets them choose a different tool.

[City builder](../spec.md) · [Elevate terrain](../elevate-terrain/spec.md)

## Blueprint

### Component

`src/toolbar/toolbar.ts` renders a labelled `role="toolbar"` with `aria-orientation="vertical"`. The controls select editing modes, so they use native buttons rather than navigation links. Each category button controls a labelled group of tool buttons. The button exposes its displayed tool through its accessible name, its active state through `aria-pressed`, and its group through `aria-controls` and `aria-expanded`.

### Registration

The [toolbar registry](../../../src/toolbar/registry.ts) determines display order. Render categories from top to bottom in registry order and tools within each group in their category’s list order.

The registry uses the types in `src/toolbar/types.ts`. Each category has a unique ID, a label and a non-empty ordered list of tools. Each tool has a globally unique ID, a label and an icon. The first tool supplies the initial icon for its category.

Register a tool by adding its definition to the category's list. Register a category by adding an entry to the registry. The component builds the strip and groups from those entries without branching on specific tool IDs.

### Selection

The toolbar tracks three values independently for each instance.

| State | Meaning |
| --- | --- |
| `activeTool` | The active tool ID, or `null` when no tool is active |
| `selectedByCategory` | The tool ID displayed in each category's slot |
| `openCategory` | The expanded category ID, or `null` when all groups are closed |

The component reports a selection change through `onSelectTool(tool: ToolId | null): void`. Opening or closing a group leaves the selection unchanged and emits no selection change. Clearing the active tool preserves the remembered choices.

## Scenarios

```gherkin
Feature: Toolbar

  Scenario: Show one slot per category
    Given one category is registered with two tools
    When the toolbar first appears
    Then a single vertical strip on the left shows one button with the first tool's icon
    And the group is closed

  Scenario: Activate the displayed tool in one click
    Given a category's displayed tool is inactive
    When the player clicks its strip button
    Then the displayed tool becomes active
    And the button shows it is active without opening the group

  Scenario: Toggle the active tool's group
    Given the displayed tool is active and its group is closed
    When the player clicks its strip button
    Then the group opens and shows all its tools in registration order
    When the player clicks the same strip button again
    Then the group closes and the same tool remains active

  Scenario: Choose another tool in the group
    Given a group is open with its first tool active
    When the player clicks the second tool's icon in the group
    Then the second tool becomes active
    And its icon replaces the first tool's icon in the same strip slot
    And the group closes

  Scenario: Return to a remembered tool
    Given the player chose the second tool in a category
    And that tool is no longer active
    When the player clicks the category's strip button
    Then the second tool becomes active again without opening the group
```
