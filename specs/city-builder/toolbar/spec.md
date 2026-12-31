---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T08:38:11Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-31T09:38:55Z"
---

# Toolbar

## Context

The toolbar is City Builder's primary editing interface. It keeps tools within reach while leaving the city in view. Groups help players find and select related tools. The toolbar shows which editing mode is active and remembers each group's last choice so a player can return to it directly.

[City builder](../spec.md) · [Elevate terrain](../elevate-terrain/spec.md)

## Blueprint

### Component

`src/toolbar/toolbar.ts` renders a labelled `role="toolbar"` with `aria-orientation="vertical"`. The controls select editing modes, so they use native buttons. Each tool button uses the displayed tool's label as its accessible name and exposes its active state through `aria-pressed`. Only strip buttons for groups with multiple tools use `aria-controls` to identify a labelled group of tool buttons and `aria-expanded` to expose the flyout's state.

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

  Rule: Each category occupies one slot in the tool strip

    Scenario: Show groups in a single vertical strip
      Given one category has one tool and another has two tools
      When the toolbar first appears
      Then a single vertical strip on the left shows one button per category with its first tool's icon
      And the single-tool button has no flyout indicator
      And the multi-tool button has a flyout indicator and its flyout is closed

    Scenario: Activate the displayed tool in one press
      Given a category's displayed tool is inactive
      When the player presses its strip button
      Then the displayed tool becomes active
      And the button shows it is active without opening a flyout

  Rule: Only groups with multiple tools offer a flyout

    Scenario: Select the only tool in a group and keep it active
      Given a group has one tool and that tool is inactive
      When the player presses its strip button
      Then the tool becomes active and its button shows it is active
      And no flyout appears
      When the player presses the same strip button again
      Then the same tool remains active and its button still shows it is active
      And no flyout appears

    Scenario: Open and close a multi-tool flyout
      Given a group has multiple tools and its displayed tool is active
      And the flyout is closed
      When the player presses its strip button
      Then the flyout opens and shows all the group's tools in registration order
      When the player presses the same strip button again
      Then the flyout closes and the same tool remains active

    Scenario: Choose another tool in the group
      Given a multi-tool flyout is open with its first tool active
      When the player presses the second tool's icon in the flyout
      Then the second tool becomes active
      And its icon replaces the first tool's icon in the same strip slot
      And the flyout closes

    Scenario: Return to a remembered tool
      Given the player chose the second tool in a category
      And that tool is no longer active
      When the player presses the category's strip button
      Then the second tool becomes active again without opening the flyout
```
