---
generated:
  by: <producer/version or human:id>
  at: "<current RFC 3339 timestamp>"
verified: []
# Architecture and Constraints are optional subheadings of Blueprint. Use either, both, or plain prose.
---

# Side sheet

## Context

Editor settings are useful while the designer works. Keeping them beside the workspace lets the designer adjust a setting and inspect its effect without repeatedly reopening controls.

An instrument preview has a different trade-off: a permanent column reduces the space available for inspection even when no controls are needed. An overlay makes those controls available on demand and returns the full preview space when closed.

## Blueprint

A side sheet holds controls for its adjacent workspace or preview.

### Constraints

| Placement | Open | Closed |
| --- | --- | --- |
| Docked beside an editor | Reserves a column beside the workspace | Returns the column's width to the workspace |
| Overlay on a preview | Covers part of the preview without resizing it | Leaves the full preview visible |

Closing a sheet preserves its control values.

## Scenarios

```gherkin
Feature: Side sheet

  Scenario: Reopen preview controls
    Given a preview has an open overlay sheet with a changed control value
    When the designer closes and reopens the sheet
    Then the control retains its value
    And the preview dimensions remain unchanged throughout
```
