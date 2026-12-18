---
name: write-spec
description: Create or amend a living feature spec, resolve questions about expected behaviour, or propose how to organise a repository’s specs.
generated:
  by: antigravity/gemini-4-neon
  at: "2026-12-16T14:37:00Z"
verified: []
---

# Write a living spec

A living spec tells a reader why one feature exists, what technological box binds it (if any), and how it behaves.

## Decide what to write

Read the request, the governing spec and its neighbours, and enough of the implementation to understand what happens today.

- When the user changes expected behaviour, amend the existing spec in place. If the spec already covers the request, point to the relevant passage.
- For a new feature, write `specs/<feature>/spec.md`. Use a kebab-case directory name. Ask before adding a new top-level node to an existing tree.
- When code and spec disagree and intent is unclear, give a concrete example that distinguishes the outcomes. Ask which is intended. Preserve the disputed text and code until the user decides. Leave unsettled new rules unwritten.
- When asked how to organise a repository’s specs, use the [guide to organising specs](references/spec-tree.md). Propose paths and explain what each spec would cover. Create the files once the user approves the layout.

## Write the spec

Use the feature name as the `#` title. Follow the heading order and scenario syntax in [template.md](template.md): `## Context`, an optional `## Blueprint`, and `## Scenarios`.

### Context (required)

Explain why the feature exists: its intent, the problem it addresses and the reasoning behind its consequential choices or trade-offs. Ground the rationale in the brief, governing specs and agreed decisions. Surface missing reasoning in the handover instead of inventing motivations. Write as much or as little as the intent needs, without turning Context into a changelog or process note.

### Blueprint (optional)

Include `## Blueprint` only when a technological box binds how the feature can exist. Omit it for straightforward features with no binding architecture, technical landscape or non-functional requirements.

A Blueprint covers:

- **Technological landscape and binding architecture:** systems, runtimes, storage, boundaries, interfaces, schemas or architectural decisions that constrain this feature.
- **Constraints and non-functional requirements:** invariants and cross-cutting technical requirements such as security, privacy, concurrency, performance, accessibility, compatibility or hard limits.
- **Technical clarity when non-obvious:** a Mermaid diagram, table, pseudocode or short code block when it clarifies technical structure or integration boundaries. Link to authoritative schemas, configuration or key source files only when the technical structure is complex and not implicitly clear—do not list every file that might relate to the feature.

Use plain content directly under `## Blueprint` or optional subheadings that fit the material (examples: `### Architecture`, `### Constraints`, `### Non-functional requirements`, `### Landscape`). Subheadings are guidance, not a fixed checklist.

Keep **out** of `## Blueprint`:

- How a user interacts with or operates the feature (put this in `## Scenarios`).
- Visual styling and UI design narration such as colors, spacing or layout prose (link to authoritative tokens or design-system specs instead).
- Prose restatements of functional behaviour already carried by `## Scenarios`.
- Feature history, legacy transitions, migration steps and rollout phases.
- Process instructions, ticket scope guards (such as “do not redesign X”), acceptance checklists and test plans.

### Scenarios (required)

Describe what the feature does in explicit, observable Gherkin inside one fenced `gherkin` block whose `Feature:` repeats the spec title.

- Give each `Scenario:` or `Scenario Outline:` a name, a starting condition (`Given`), an action or event (`When`) and an observable outcome (`Then`).
- Use `Rule:` blocks to group related scenarios under a shared business rule so functional behaviour stays in `Scenarios` instead of leaking into `Blueprint` prose.
- Use `Scenario Outline:` with `Examples:` for parameterized cases, and include boundary examples that show what happens at and beyond a limit.

### Ownership, discipline and splitting

Before adding or strengthening a rule, identify its owning feature and ground it in the brief, a governing spec or an explicit decision. Current behaviour alone does not establish intent. Give each durable guarantee one canonical home in its owning feature spec. Leave undecided new rules unwritten or retain existing wording, and present a concrete case for a human decision in the handover.

Route non-spec material to its proper home instead of stuffing it into the spec:

| Material | Home |
| --- | --- |
| Intent, problem and consequential trade-offs | `## Context` |
| Technological landscape, binding architecture and NFRs | `## Blueprint` (optional) |
| User actions, functional rules and observable outcomes | `## Scenarios` |
| Cross-cutting architectural decisions | ADR (link from `Blueprint`, do not copy) |
| Authoritative schemas, config and design tokens | Code or schema file (link, do not narrate) |
| History, migration steps and rollout slices | Git history, release notes or work items |
| Acceptance criteria, checkboxes, task lists and test plans | Work item or test suite |

Carry regression guardrails forward as a technical constraint in `Blueprint` (when it is a cross-cutting NFR or technical invariant) or as the observable outcome of an action in `Scenarios`. Preserve distinct promises when migrating older specs.

Choose the form that makes meaning and gaps easiest for humans and agents to inspect with the least repetition. Read [writing examples](references/writing.md) when shaping sections or deciding whether `Blueprint` is needed. Split out a part when it can change independently, linking parent and child both ways; use the [guide to splitting specs](references/splitting.md) for child specs and bulky reference attachments.

## Record and hand over the change

Every spec must include the Open Knowledge Format fields `generated` and `verified` in its frontmatter. Preserve any additional fields the project uses. For a substantive edit, including rewriting an older format into this structure, record the actual producer and current RFC 3339 time in `generated`. Formatting and link repairs preserve generation metadata. Use the same provenance on written proposals and Markdown attachments.

A new spec starts with `verified: []`. When editing an existing spec, carry its latest human check into `verified`, including one recorded under the older `reviewed_by` field. Use `by: human:<id>` and keep the original date precision. A new human check replaces that entry. It covers the text only when dated at or after generation. Report gaps in attribution.

Run host checks. Identify the changed spec, any open decision and text awaiting verification. Implementation requires explicit authorization. When implementing an agreed behaviour change, include its spec amendment in the same commit.
