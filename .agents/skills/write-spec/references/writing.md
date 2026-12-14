---
generated:
  by: openai-codex/gpt-6
  at: "2026-11-30T18:53:15Z"
verified: []
---

# Rationale and form

Context should help a reader judge a future change. Ask what reasoning would be lost if it disappeared. “Readers need selected-row export” names a capability but does not explain its purpose. Do not expand it with a guessed business benefit. If sources only establish the capability, say that briefly and report the missing rationale in the handover.

The bundled [template](../template.md) demonstrates a supplied trade-off: persistent controls support continuous adjustment, while an overlay preserves preview space. Those reasons explain the choice; Blueprint owns its precise rules. Keep project history and rejected alternatives elsewhere unless a durable reason is needed to understand the contract.

| Information | Prefer | Make explicit |
| --- | --- | --- |
| Purpose, causes and trade-offs | Short prose | The problem and why a choice addresses it |
| Comparable rules, limits and responsibilities | Table | Parallel columns with precise meanings |
| Dependencies, ownership and state transitions | Mermaid | Named nodes and edges labelled with relationships or events |
| Behaviour under conditions | Gherkin | Starting state, trigger and observable result |
| A simple rule or sequence | Sentence or list | The obligation or order |
| Code-owned fields and exact values | Link | The authoritative schema or configuration |

A diagram can establish dependency direction while a table assigns responsibilities and a scenario illustrates a boundary. Do not narrate the diagram or repeat every table row in a scenario. Avoid tables filled with unrelated paragraphs and diagrams that merely decorate lists. Density means less work to understand the meaning, not fewer words.

Before removing repeated text, check that its surviving home preserves scope, trigger, obligation, exceptions and failure outcome. Link there when readers would otherwise miss it. Surface disagreements instead of silently choosing a version.

## A narrow feature

This fictional example needs no diagram, table or extra paragraph. Its supplied brief establishes that callers use the predicate to disable export before a request exceeds the supported batch size; it supplies no reason for the numerical limit.

```markdown
# Export eligibility

## Context

Callers check export eligibility to disable export before a selection exceeds the supported batch size.

## Blueprint

The eligibility predicate returns true for selections of 1–20 rows and false otherwise.

## Scenarios

    Feature: Export eligibility

      Scenario: Exceed the batch size
        Given a selection contains 21 rows
        When the caller checks export eligibility
        Then the predicate returns false
```

The scenario is indented here to nest the example; use the template's fenced Gherkin syntax in an actual spec. Do not infer a performance, security or regulatory reason for the limit.
