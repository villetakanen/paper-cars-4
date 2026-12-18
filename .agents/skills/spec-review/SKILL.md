---
name: spec-review
description: Review a living spec or draft for unsupported decisions, lost guarantees, section drift and claims that can drift as other features change.
generated:
  by: antigravity/gemini-4-neon
  at: "2026-12-16T14:37:00Z"
verified: []
---

# Review a living spec

## Mandatory scope on invocation

| Situation | Procedure |
| --- | --- |
| Entire affected spec or draft is available and can be assessed | Review all of it and return the full review's findings, even when the caller requests only changed lines. A diff, section or line range is a focus, not a boundary. Never deliberately restrict the review and report it as incomplete to accommodate a narrower request. |
| Entire affected spec or draft is unavailable, or cannot be assessed | Report the review as incomplete and explain why rather than approving it. |

For example, if asked to “review only changed lines” and the full spec is available, respond: “I'll review the entire spec, with attention to the changed lines,” then complete that review and return its findings.

Read the brief, the entire affected spec or draft, and governing rules. Consult neighbouring specs as needed, but do not audit them by default.

Check consequential claims wherever they appear, including scenarios and tables. Before returning, sweep the unedited sections for consequential claims and apply the same checks to them; reading them for context alone is not enough. Flag existing problems without requiring the change under review to fix them, and label inherited findings separately from findings introduced by the change.

1. **Which feature decides this?** Trace each claim to its governing rule or configuration. Preserve interface guarantees, illustrative examples and grounded reasons for consequential choices.
2. **Has this decision been made?** Look for explicit agreement or a rule that requires it. Implementation establishes current behaviour. It cannot alone establish intent.
3. **Could this statement become false without this feature changing?** Try a concrete change elsewhere. Look for duplicated rules, release settings and temporary migration details.
4. **Has a guarantee been lost?** When earlier agreed guarantees are available, compare them with the revision. Flag any omission without an agreed change.
5. **Does this belong in this section—or in the spec at all?** Check section roles: `Context` explains why the feature exists; `Blueprint` (optional) defines only the technological box (binding architecture, technical landscape, non-obvious source links/diagrams/pseudocode, and non-functional requirements or technical constraints); `Scenarios` expresses what the feature does in explicit Gherkin. Flag user interaction flows, UI styling or color narration, feature history, migration notes, rollout slices, process or ticket directives, exhaustive file inventories, or prose restatements of scenarios sitting in `Blueprint` (or a `Blueprint` that carries no binding technological box). Preserve genuine architectural boundaries, non-functional requirements, technical diagrams or code blocks, and targeted links to complex source files.

For example, flag a claim that every subscription plan includes export when plan entitlements are governed elsewhere. A plan can remove export independently. A scenario that assumes export access to illustrate an empty-selection outcome can stay. Likewise, flag a `Blueprint` paragraph describing button colors or a retired v1 migration while preserving a `Blueprint` constraint that webhook signatures are verified with HMAC-SHA256 within 5 seconds.

Return **problems** and **open questions** separately to the caller. For each finding, cite the evidence and quote and locate the claim. For an omitted guarantee, quote its earlier source and point to the affected section of the revision. Explain the consequence of each demonstrated problem and propose the smallest correction. For an open question, explain what the evidence leaves unresolved and ask about a concrete outcome. Say when there are no problems or open questions. Explicitly confirm that the entire affected spec or draft was assessed, or state that the review is incomplete and why.

Keep the review read-only. The human decides product behaviour.
