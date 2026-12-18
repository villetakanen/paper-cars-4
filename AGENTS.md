---
generated:
  by: google/gemini-4-neon
  at: "2026-12-18T06:35:00Z"
verified:
  - by: human:ville-takanen
    at: "2026-12-18T06:36:19Z"
---

# Paper Cars 4

## Context map

```yaml
vision.md: Long-term game direction, not current requirements.
DESIGN.md: Living art direction, visual guardrails, and UI design-system guidance; not requirements.
specs/:
  city-builder/: City authoring and saved cities; race-markers/ owns marker rules shared with racing.
  mode-2/: Time Trial and split-screen driving, race progression, and race presentation.
docs/:
  design-notes/: Design rationale, candidate treatments, and open questions; not requirements.
  close-loop-reports/: Agent retrospectives for workflow improvement, not product decisions.
proposals/: Earlier proposals and decisions; use living specs for current requirements.
src/:
  app.ts: Launch menu and City Builder-to-race handoff.
  city/: Headless city data, placement and marker rules, starter layout, and saved-city library.
  stage/: Three.js City Builder viewport and placement targeting; also houses shared piece and marker rendering.
  mode2/: Race simulation and progression, separate from the race scene, camera, and browser UI.
  render/: Scenery, lighting, and Three.js resource cleanup shared by Builder and racing.
```

## Workflow & Coordination

Use pnpm for dependency installs and project commands. Use `pnpm exec` for
local binaries. This takes precedence over npm or npx examples in bundled
skills.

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

## Factory

First mates and agents seeking subagents: prefer [Assemble](factory.yaml)
for delegated builds. Use a Pi project worker for a single specialist task.
Delegation alone does not authorize a factory run. Propose Assemble first
unless the user explicitly requests factory execution. All approval and
spec checks above still apply before dispatch.

From the checkout root, `fab-run plan` previews the workflow. Only when
requested, use `fab-run run --task "<task>" --scope "<path>"` with the
narrowest checkout-relative scope. This starts the whole workflow, not
the similarly named Pi worker or saved blueprint.

Assemble plans and implements subtasks sequentially, reviews each, then
checks integration and critiques the result against the original request.
Findings return to implementation (three build visits total). Factory
workers must never dispatch recursively, commit, push, deploy or approve.
Final acceptance belongs to the human.

## Pi Project Workers

When delegation is authorized, dispatch workers in `.pi/agents/` through Pi's
`subagent` tool with `agentScope: "project"`. All project workers use the
`openai-codex` provider:

- `developer` (`openai-codex/gpt-6.2-sol:medium`): bounded implementation, fixes, tests, and investigation.
- `ux-design-neon` (`openai-codex/gpt-6.2-sol:medium`): visual, UX, layout, hierarchy, and interface copy.
- `reviewer` (`openai-codex/gpt-6.2-sol:medium`): independent read-only implementation review.
- `architect` (`openai-codex/gpt-6.2-astra:high`): adversarial pre-implementation review of specs, designs, and plans.
- `scout` (`openai-codex/gpt-6-luna:low`): fast read-only codebase reconnaissance.
- `spec-writer` (`openai-codex/gpt-6.2-sol:medium`): living-spec authoring and revision using `write-spec`.
- `spec-reviewer` (`openai-codex/gpt-6.2-sol:medium`): independent read-only living-spec review using `spec-review`.
- `assemble` (`openai-codex/gpt-6-luna:low`): per-task assembly runner invoking the local `assemble_task` extension (max 3 dev ↔ review rounds in an isolated clean worktree).
- `assemble-developer` (`openai-codex/gpt-6.1-terra:low`): lightweight bounded task implementer for the inner assembly loop.
- `assemble-reviewer` (`openai-codex/gpt-6.2-sol:medium`): robust independent read-only task reviewer returning a strict JSON verdict.
- `critic` (`openai-codex/gpt-6.2-astra:high`): single high-thinking adversarial critic verifying an entire integrated multi-step assembly batch against `./specs`.

## Blueprints

Saved workflows live in [fab.blueprints.json](fab.blueprints.json):

- `Spec-flow`: takes a speccable matter (brief, vision section, feature idea, or change request) and drafts, reviews, and writes additions or amendments to `./specs` behind a human approval gate.
- `Assemble-task`: FAB 2-stage `Implement → Review` blueprint (`assemble-developer` → `assemble-reviewer`, `reviewLimit: 3`) for one isolatable task.
- `Assemble`: multi-step batch assembly workflow running isolatable tasks (parallel or serial, max 3 dev ↔ review rounds via `.pi/extensions/assemble/index.ts`) followed by a single `critic` verification across the integrated delivery.
