---
generated:
  by: google-ai-ultra/gemini-4-carbon
  at: "2026-12-14T11:03:00Z"
verified: []
---

# Paper Cars 4

## Workflow & Coordination

Work directly by default. Only when explicitly requested to use first-mate or
conductor mode, follow [first-mate](.agents/skills/first-mate/SKILL.md); mere
mentions or multi-step requests do not activate it.

Specs in `specs/` describe expected behaviour; implementation and observation
establish actual behaviour. Discrepancies require a human decision about which
to revise.

## Judgment Boundaries

**NEVER**

- Commit directly to `main` or push without being asked.
- Edit installed prefab skills in `.agents/skills/` in place; update them from
  their prefab source.
- Load `first-mate` unless explicitly requested.

**ASK**

- Before adding a dependency or build tool.
- Before implementing or delegating a product change when its governing spec is
  missing, unverified, or stale.

**ALWAYS**

- Keep spec changes in the same commit as the behaviour they describe.
- Use OKF v0.3 `generated` and `verified` frontmatter on maintained Markdown,
  with `verified: []` until a human reviews the text.

## Pi Project Workers

When delegation is authorized, dispatch workers in `.pi/agents/` through Pi's
`subagent` tool with `agentScope: "project"`:

- `developer` (`openai-codex/gpt-6.1-terra:medium`): bounded implementation, fixes, tests, and investigation.
- `ux-design-neon` (`google/gemini-4-neon:medium`): visual, UX, layout, hierarchy, and interface copy.
- `reviewer` (`openai-codex/gpt-6.2-sol`): independent read-only implementation review.
- `architect` (`openai-codex/gpt-6.2-astra`): adversarial pre-implementation review of specs, designs, and plans.
- `scout` (`openai-codex/gpt-6-luna:off`): fast read-only codebase reconnaissance.
- `spec-writer` (`openai-codex/gpt-6.2-sol`): living-spec authoring and revision using `write-spec`.
- `spec-reviewer` (`openai-codex/gpt-6.2-sol`): independent read-only living-spec review using `spec-review`.
