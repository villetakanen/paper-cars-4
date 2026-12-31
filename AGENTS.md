---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T11:33:44Z"
verified: []
---

# Paper Cars 4

This project is an experiment in developing Futurice FAB,
a software factory and agent harness builder. We use a real
software project to explore, develop and evaluate how humans
and AI agents collaborate throughout the software development
lifecycle.

Paper Cars 4 is a sleek, fast-paced stunt racing game with
a distinctive contemporary design aesthetic. It is easy to
pick up, rewarding to play and designed around the joy of
driving, performing outrageous stunts and spectacularly
wrecking cars.

## Ways of Working

**NEVER**

- Edit this file without an explicit request from a human.

**ASK**

- Before opening a pull request, pushing or merging into
  `main`. It automatically deploys to production.
- Before opening a pull request, pushing or merging into
  `dev`. It automatically deploys to acceptance testing.

**ALWAYS**

- Present the exact diff of any changes to this file in
  the conversation before applying them.

## Product requirements

Read [Platform support](specs/platform-support/spec.md) and
the relevant feature specs before changing or reviewing UI.
Only humans adopt new product requirements. Tests, device
presets and external guidelines can suggest improvements.

For a blocking finding, cite the governing requirement or
contract, where it applies, evidence of failure and impact.
Keep suggestions separate. Report failing checks even when
their assumptions need review.

## Repository Map

This is one package, one product and one release. Folders
such as `apps/` and `packages/` only organise the code.
There is no pnpm workspace: no `package.json` per folder,
and code crosses folders through the Vite aliases in
`aliases.ts`. Do not add workspace or monorepo tooling.

```yaml
vision.md: Creative ambition and long-term direction.
DESIGN.md: Living art direction. Studio uses it as its landing page where available.
specs/: Living specifications of expected product behaviour.

apps/studio/: Companion design diary and interactive studies, where present.
packages/design/: Design tokens and interface parts shared by the game and Studio.
src/:
  city/: Headless city data and authoring rules.
  stage/: Builder viewport and shared road rendering.
  mode2/: Both solo and split-screen racing.
  render/: Rendering shared between Builder and racing.

workflows/assemble/: Project-specific FAB software factory, where present.
docs/close-loop-reports/: Agent retrospectives on development.
```

## Agent Modes

Work directly by default.

When explicitly asked to act as First Mate (including
"first-made") or conductor, read both the
[First Mate skill](.agents/skills/first-mate/SKILL.md)
and [project-specific instructions](FIRST-MATE.md).
