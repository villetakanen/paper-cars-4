---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-21T19:04:26Z"
verified: []
---

# Paper Cars 4

## Context map

```yaml
vision.md: Long-term game direction, not current requirements.
DESIGN.md: Living art direction, visual guardrails, and UI design-system guidance; not requirements.
specs/:
  city-builder/: City authoring and saved cities; race-markers/ owns marker rules shared with racing.
  mode-2/: Time Trial and split-screen driving, race progression, and race presentation; audio/ owns music and engine sound.
docs/:
  backlog.md: All unscheduled work, as issue seeds and a wishlist; not requirements.
  plans/: One plan per committed iteration, named by version (0-4.md, 0-4-1.md); not requirements.
  design-notes/: Design rationale, reference material, and past decisions; not requirements.
  close-loop-reports/: Agent retrospectives for workflow improvement, not product decisions.
src/:
  app.ts: Launch menu and City Builder-to-race handoff.
  city/: Headless city data, placement and marker rules, starter layout, and saved-city library.
  stage/: Three.js City Builder viewport and placement targeting; also houses shared piece and marker rendering.
  audio/: Procedural race soundtrack and engine sound; headless score and engine-tone models apart from Web Audio playback.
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

**Pre-alpha bias** — Keep player journeys working. When a fundamental
parameter changes, accept the resulting changes in proportions, timing and
feel. Only compensate when an explicit requirement calls for it or playtesting
reveals a player-facing problem. For example, changing tile size alone is
no reason to retune cars to preserve their previous speed.

During pre-alpha, let compatible saves load normally. Skip migrations,
recovery tooling and compatibility guarantees. A spec edit alone is never
a reason to invalidate saved cities.

### Branches and delivery

`dev` is the living branch. Start from the latest `origin/dev` by default.
Work on `dev` or any suitable branch or worktree. Check the current branch and
how it differs from `origin/dev` before starting, especially in shared checkouts.

When asked to commit and push or merge work, always land it on `origin/dev`
unless the user explicitly names another destination. Integrate changes from
other branches with the current `dev`, verify the combined result, and push
`dev` or merge into it. Confirm the result on the remote before reporting
delivery. A pushed topic branch or open pull request alone is still pending.
If delivery is blocked, report what remains and where the work is saved.

## Planning

A piece of work lives in one place at a time: `docs/backlog.md`, then an
iteration plan in `docs/plans/`, then a GitHub issue, then specs and code.

- A plan exists only for an iteration a human has committed to. It holds the
  goal, the issue table, the delivery order, and decisions needing a human.
- Issues are seeded from a plan and carry that iteration's GitHub milestone,
  not a version in the title. An issue without a milestone is backlog.
- Pulling an item into a plan deletes it from the backlog. Closing an
  iteration marks its plan closed and returns unshipped items to the backlog.
- Close an issue as completed when its work lands on `dev`. When consolidating
  tickets, link each retired issue to its successor and close it as superseded
  outside the milestone. Keep the work open on the successor.

Before putting a product ticket in a plan or seeding it on GitHub, answer
these questions in its description.

1. What can a player do or observe that they couldn't before?
2. How can a human demonstrate it in the running game on `dev`? Give the
   starting state, actions and expected result.
3. If the iteration stopped here, would we ship this change? Name the
   existing journeys that must still work and check them before delivery.

Choose the smallest increment that passes all three checks with only its
already delivered prerequisites. Include the data, rendering, controls,
physics and tests needed for that outcome as tasks within the ticket.
Split out technical work only when it has its own independently useful,
demonstrable outcome. A passing test or a fixture alone cannot establish
player value.

## Verification

- Docs/planning only: check changed text and links; no game run.
- During edits use `pnpm test` for fast headless feedback. Run `pnpm check`
  at handoff for typechecking and the same tests.
- For UI, input, rendering or race changes, playtest the changed journey and
  run focused Chromium cases with `pnpm test:browser <file> -t '<name>'`.
  Exercise autosave, multiple cities, undo and developer tools when the change
  could affect them. Add `pnpm test:geometry` for road assets, catalog,
  placement or marker geometry and `pnpm build` for bundle or asset changes.
- At integration add `pnpm test:smoke` for Builder targeting, solo launch
  and split-screen racing. Reuse passing results on unchanged inputs.
  Reviewers reproduce specific concerns. Rerun affected checks after fixes.
- Reserve `pnpm test:full` for iteration closure, release and explicit requests.
  Report failures and gaps. During pre-alpha, record unrelated failures in
  unfinished features without blocking delivery. Investigate regressions in
  changed journeys, core gameplay and data loss. Honour explicit gates and
  distinguish focused results from a full pass.
- At iteration closure [review test value](.agents/skills/test-konmari/SKILL.md)
  before final verification. No automatic pruning.

See [verification commands and budgets](README.md#verification--build-commands).

## Judgment Boundaries

**NEVER**

- Commit directly to `main` or push without being asked.
- Edit installed prefab skills in `.agents/skills/` in place; update them from
  their prefab source.
- Load `first-mate` unless explicitly requested.

**ASK**

- Before adding a dependency or build tool.
- Before opening a new iteration plan, or creating, closing, or re-scoping
  GitHub issues and milestones.
- Before implementing or delegating a product change when its governing spec is
  missing, unverified, or stale.

**ALWAYS**

- Keep spec changes in the same commit as the behaviour they describe.
- Move an item between the backlog and a plan in one commit, so it is never
  in both or neither.
- Use OKF v0.3 `generated` and `verified` frontmatter on maintained Markdown,
  with `verified: []` until a human reviews the text.

## Codex Project Workers

In Codex, work directly by default. When explicitly requested, first mate
coordinates native specialists from `.codex/agents/` as needed. Do not use
preset workflows, `fab-run` or Pi dispatch in Codex. The factory, Pi worker
and blueprint instructions below apply only to Pi.

- Use `scout` for reconnaissance, `architect` for proposed designs and plans,
  and `spec-writer` and `spec-reviewer` for living specs.
- Use `developer` for implementation, `ux-design-neon` for interface design
  and copy, and `reviewer` for independent code review.

Workers do not delegate. All spec and approval gates still apply. The human
makes the final acceptance decision.

## Factory

First mates and agents seeking subagents: prefer [Assemble](factory.yaml)
for delegated builds. Use a Pi project worker for a single specialist task.
Delegation alone does not authorize a factory run. Propose Assemble first
unless the user explicitly requests factory execution. All approval and
spec checks above still apply before dispatch.

From the checkout root, `fab-run plan` previews the workflow. Only when
requested, use `fab-run run --task "<task>" --scope "<path>"` with the
narrowest checkout-relative scope. This starts the root native OFS workflow
in `factory.yaml`.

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
- `critic` (`openai-codex/gpt-6.2-astra:high`): single high-thinking adversarial critic verifying an entire integrated multi-step assembly batch against `./specs`.
