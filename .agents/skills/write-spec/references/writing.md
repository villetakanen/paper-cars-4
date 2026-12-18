---
generated:
  by: antigravity/gemini-4-neon
  at: "2026-12-16T14:37:00Z"
verified: []
---

# Shaping Context, Blueprint and Scenarios

## Context: preserve the why

Context should help a reader judge a future change. Ask what reasoning would be lost if it disappeared. “Readers need selected-row export” names a capability without explaining its purpose. Do not invent a business benefit to pad it: if sources only establish the capability, state that briefly and report the missing rationale in the handover.

Keep feature history, migration notes and rejected alternatives out of the spec unless a durable reason is needed to understand why the feature exists today.

## Blueprint: only the technological box

Ask before writing `## Blueprint`: **does a specific technological landscape, architectural boundary or non-functional requirement bind this feature?**

- If **yes**, include `## Blueprint` and keep it strictly technical: binding architecture, external/system boundaries, non-functional requirements (security, privacy, performance, concurrency, accessibility, storage, hard technical limits), diagrams, pseudocode or short code blocks that clarify technical structure, and links to authoritative schemas or key source files when the code layout is complex and not implicitly clear.
- If **no**, omit `## Blueprint` altogether.

Do **not** use `## Blueprint` for:
- User workflows or interaction prose (*“when the user clicks X, the panel stays open”* → `## Scenarios`).
- Visual styling prose (*“the button is green with 16px padding”* → link to design-system tokens or component contracts).
- Exhaustive inventories of every file that touches the feature.
- Legacy transition notes, rollout slices or ticket instructions (*“in the first slice…”*, *“do not redesign Y”*).

The bundled [template](../template.md) shows a feature that **needs** a Blueprint: synchronous streaming over a read replica, a shared CSV encoder, a hard 20-row limit and a no-disk/no-log privacy constraint. Everything about what the user gets back lives in `## Scenarios`.

## Scenarios: own the behaviour

Use `## Scenarios` for all functional behaviour, not just a token sample of edge cases. When several scenarios share a general rule, group them under a Gherkin `Rule:` instead of writing prose paragraphs in `Blueprint`. Use `Scenario Outline:` and `Examples:` for parameterized cases.

| Information | Where | Prefer |
| --- | --- | --- |
| Purpose, problem and trade-offs | `## Context` | Clear prose |
| Binding architecture, dependencies and boundaries | `## Blueprint` | Mermaid, short prose, or targeted links |
| Technical structure, wire format or algorithm sketch | `## Blueprint` | Pseudocode, code block, or linked schema |
| Cross-cutting NFRs and technical limits | `## Blueprint` | Bullet list or comparison table |
| User/caller actions, business rules and outcomes | `## Scenarios` | Gherkin `Rule:`, `Scenario:`, `Scenario Outline:` |
| Code-owned schemas, config values and design tokens | Link from relevant section | Authoritative file link |

Each representation should contribute distinct information. Do not narrate a diagram in prose or restate scenarios as paragraphs in `Blueprint`. Before removing repeated text, verify that its surviving home preserves scope, trigger, obligation, exceptions and failure outcome.

## A narrow feature without Blueprint

When no binding architecture or NFR constrains a feature, go straight from `## Context` to `## Scenarios`:

```markdown
# Export eligibility

## Context

Callers check export eligibility before starting a request so they can disable export when a selection exceeds the supported batch size.

## Scenarios

    Feature: Export eligibility

      Rule: Selections of 1 to 20 rows are eligible

        Scenario Outline: Check selection size
          Given a selection contains <rows> rows
          When the caller checks export eligibility
          Then the predicate returns <eligible>

          Examples:
            | rows | eligible |
            | 0    | false    |
            | 1    | true     |
            | 20   | true     |
            | 21   | false    |
```

The scenario block is indented here only to nest the example; use the template’s fenced `gherkin` block in an actual spec. Because the brief supplied no reason for the number 20, do not invent a performance or security justification—surface the missing rationale in the handover.
