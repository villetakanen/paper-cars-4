---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T12:15:00Z"
verified: []
---

# Paper Cars 4

## Context map

```yaml
vision.md: Long-term game direction, not current requirements.
DESIGN.md: Living art direction, visual guardrails, and UI design-system guidance; not requirements.
apps/studio/:
  content/: MDX design rationale, historical references and interactive examples.
  components/: Astro components embedded in chapters.
  layouts/: Studio layout, styles and topic tree.
  routes/: Studio landing page, chapter pages and study assets.
specs/:
  studio/: Design diary behaviour, shared source and build isolation.
  city-builder/: City authoring and saved cities; race-markers/ owns marker rules shared with racing.
  mode-2/: Time Trial and split-screen driving, race progression, and race presentation; audio/ owns music and engine sound.
docs/:
  backlog.md: Pointer to GitHub Issues and archived ideas.
  plans/: One plan per committed iteration, named by version (0-4.md, 0-4-1.md); not requirements.
  close-loop-reports/: Agent retrospectives for workflow improvement, not product decisions.
src/:
  pages/: Astro game and standalone study routes.
  content.config.ts: Studio collection and frontmatter schema.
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

Work directly by default. When explicitly asked for First Mate (including
"first-made") or conductor mode, follow [first-mate](.agents/skills/first-mate/SKILL.md).
Mere mentions and multi-step requests do not activate it.

### Feature assembly

First Mate handles conversation and investigation directly or with specialists.
Use scouts, designers, architects, spec writers and independent reviewers as
needed. Questions, proposals, planning, spec work and standalone reviews do
not commission implementation. Clarify unclear requests before coding.

Only for a clear, authorized coding assignment in First Mate mode, after the
spec checks below, use the same factory command as the human operator.

```sh
fab-run run --factory workflows/assemble/factory.yaml --scope . --task 'Goal, verified specs, constraints, acceptance checks and authorized changes'
```

Use a dedicated checkout with dependencies installed. See
[Assemble](workflows/assemble/README.md) for setup and recovery. The factory
plans, delegates, verifies and handles corrections. First Mate monitors it,
answers questions and accepts delivery within delegated authority. Report
blockers. Never substitute self-coding, direct developer dispatch or a demo
workflow. This project rule overrides generic delegation and direct edits.
Keep commits, pushes and merges subject to their own authorization.

### Project guidance

Specs in `specs/` describe expected behaviour; implementation and observation
establish actual behaviour. Discrepancies require a human decision about which
to revise.

For visual work, consult the relevant guidance in [DESIGN.md](DESIGN.md).
Identify what each reference contributes and resolve the overall visual
hierarchy before refining details. Judge the result in representative game
views at actual scale and lighting. Treat the current implementation as
evidence of the starting point and the art direction as the target.

Studio renders the root `DESIGN.md` directly. Use Studio chapters for detailed
rationale, observations and examples, and keep expected behaviour and binding
constraints in `specs/`. Describe which game views demonstrate the design and
what each reference contributes. Use shared production code for live examples
and identify experiments and historical references in the chapter text. See
[Studio authoring](README.md#author-a-studio-chapter).

**Pre-alpha bias** — Keep player journeys working. When a fundamental
parameter changes, accept the resulting changes in proportions, timing and
feel. Only compensate when an explicit requirement calls for it or playtesting
reveals a player-facing problem. For example, changing tile size alone is
no reason to retune cars to preserve their previous speed.

During pre-alpha, let compatible saves load normally. Skip migrations,
recovery tooling and compatibility guarantees. A spec edit alone is never
a reason to invalidate saved cities.

### Branches and delivery

`dev` is the default base for new work. Continue existing work on its current
branch. Check the branch and how it differs from `origin/dev` before starting,
especially in shared checkouts.

If delivery is blocked, report what remains and where the work is saved.

## Planning

[GitHub Issues](https://github.com/villetakanen/paper-cars-4/issues) is the authoritative backlog.
Open issues without a milestone are unscheduled. Assign a milestone when
a human commits to the iteration. Keep proposals distinct from decisions.
Archived ideas and design studies do not authorise work.

- Keep the goal, links to issues, delivery order and pending decisions in
  the iteration plan. Keep ticket scope and acceptance scenarios on GitHub.
- Use milestones for versions. At closure mark the plan closed and remove
  the milestone from unshipped issues unless explicitly rescheduled.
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
- During pre-alpha, playtest only when explicitly requested, to investigate
  a specific player-facing risk or to answer a question about visuals or feel.
  For visual checks, use representative in-game viewpoints. When comparing
  a study with the game, match the lighting where it affects the comparison.
- For UI, input, rendering or race changes, run focused Chromium cases with
  `pnpm test:browser <file> -t '<name>'`.
  Exercise autosave, multiple cities, undo and developer tools when the change
  could affect them. Add `pnpm test:geometry` for road assets, catalog,
  placement or marker geometry and `pnpm build` for bundle or asset changes.
- Run affected Chromium groups with `pnpm test:browser --tagsFilter=<tag>`.
  Choose tags by what the tests prove and include downstream groups for shared
  changes. Use a quoted OR expression for mixed coverage, for example
  `pnpm test:browser --tagsFilter='design-industrial || gameplay-circuit'`.
  Check discovery after moving tests with
  `pnpm exec vitest list --project browser --static-parse`.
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

- Commit directly to `main`.
- Push or merge into `main` or `dev` without explicit authorization naming the destination.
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
- Link plans to GitHub issues. Keep unscheduled work on GitHub only.
- Use OKF v0.3 `generated` and `verified` frontmatter on maintained Markdown,
  with `verified: []` until a human reviews the text.
  Each spec has at most one entry in `verified`. A new human verification
  replaces the previous entry. Keep verification history in Git.

## Codex Project Workers

Work directly by default. In first-mate mode, coordinate native Codex
specialists from `.codex/agents/` for work outside feature assembly.
Follow the feature assembly rule above. Do not use Pi dispatch in Codex.

- Use `scout` for reconnaissance and `architect` for proposed designs and plans.
- Use `spec-writer` and `spec-reviewer` for delegated living spec work.
- Outside feature assembly use `developer` for implementation, `ux-design-neon` for interface design
  and copy, and `reviewer` for independent code review.

Workers do not delegate. Human verification and product decisions remain
with the human. Spec work alone never authorizes implementation.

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
