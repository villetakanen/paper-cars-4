---
name: spec-review
description: Review a living spec or draft for unsupported decisions, lost guarantees and claims that can drift as other features change.
generated:
  by: openai-codex/gpt-6.1-terra
  at: "2026-12-14T07:59:43Z"
verified: []
---

# Review a living spec

Read the brief, the spec or draft, governing rules and relevant neighbouring specs. Check consequential claims wherever they appear, including scenarios and tables.

1. **Which feature decides this?** Trace each claim to its governing rule or configuration. Preserve interface guarantees, illustrative examples and grounded reasons for consequential choices.
2. **Has this decision been made?** Look for explicit agreement or a rule that requires it. Implementation establishes current behaviour. It cannot alone establish intent.
3. **Could this statement become false without this feature changing?** Try a concrete change elsewhere. Look for duplicated rules, release settings and temporary migration details.
4. **Has a guarantee been lost?** When earlier agreed guarantees are available, compare them with the revision. Flag any omission without an agreed change.

For example, flag a claim that every subscription plan includes export when plan entitlements are governed elsewhere. A plan can remove export independently. A scenario that assumes export access to illustrate an empty-selection outcome can stay.

Return **problems** and **open questions** separately to the caller. For each finding, cite the evidence and quote and locate the claim. For an omitted guarantee, quote its earlier source and point to the affected section of the revision. Explain the consequence of each demonstrated problem and propose the smallest correction. For an open question, explain what the evidence leaves unresolved and ask about a concrete outcome. Say when there are no problems or open questions.

Keep the review read-only. The human decides product behaviour.
