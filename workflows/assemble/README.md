---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-26T17:28:48Z"
verified: []
---

# Assemble

Run from the existing Paper Cars repository root. Both the human
operator and First Mate use the same commands. Only commission a clear coding
assignment with the applicable spec decisions already made. Keep discussion,
investigation, design and independent reviews outside this workflow.

## Setup

Use fab-run 0.3.0 or later, Node, pnpm, Git, Chromium for Playwright and
authenticated Codex and Antigravity CLIs. Review adapter.mjs before installing.
The installer copies the adapter into FAB_HOME (default ~/.fab) and registers
five pc- bindings there. It prefers the ChatGPT desktop CLI on macOS.
PAPER_CARS_CODEX can name another absolute CLI path with GPT-6.3 Astra access.
Reinstall after changing the adapter or CLI locations.

```sh
pnpm install --frozen-lockfile
node workflows/assemble/install.mjs
fab-run validate --factory workflows/assemble/factory.yaml
node --test workflows/assemble/factory.test.mjs
```

The test uses the real runtime with temporary bindings and stand-in providers.
Live runs use the configured accounts and execute project checks.

## Operation

```sh
fab-run run --factory workflows/assemble/factory.yaml --workspace snapshot --scope . \
  --task 'Authorized change, specs, constraints, acceptance checks'
# Set id to the run_id from the started event.
fab-run list
fab-run status --run "$id"
fab-run diff --run "$id"
```

The runtime creates a detached Git worktree from the current Git-visible
files, including uncommitted changes. Snapshot mode requires an initial
commit. Install dependencies in the caller first. The runtime copies
ignored top-level `node_modules` into the worktree. Keep using the original
root for all lifecycle commands. No temporary clone is necessary.

Astra assigns independent work to Helium by directory and selects any
additional task-specific check IDs from the local allowlist in `adapter.mjs`.
Empty slots make no model call. The integration slot handles dependent edits
and paths outside the parallel pool. Verification runs in the managed worktree.
A completed run with `integration: pending` leaves the caller unchanged.

Inspect the diff and acceptance evidence. When authorized, integrate with
`fab-run apply --run "$id"`. This preserves the caller’s staging area and
does not commit or push. Stop on conflicts and keep the result for review.
Check the combined checkout before cleanup. When no remaining workspace
edits are needed, `fab-run discard --run "$id"` removes the worktree and
its baseline. It preserves applied changes, the journal and SQLite history.
Keep failed or paused work for inspection and recovery.

### Verification checks

`check` and `smoke` receive `plan` context and always run mandatory
`pnpm check` and `pnpm test:smoke`, respectively, plus any deduplicated
allowlisted checks assigned to that stage. Unknown selections are rejected and
model-provided commands or shell text are never executed. After every `repair`,
both mandatory and selected checks rerun.

Allowed check IDs in `CHECK_CATALOG`:

- `check` stage: `build` (`pnpm build`), `build:studio` (`pnpm build:studio`),
  `test:geometry` (`pnpm test:geometry`).
- `smoke` stage (`pnpm test:browser --tagsFilter=<tag>`):
  `gameplay-builder`, `gameplay-circuit`, `gameplay-driving`, `design-camera`,
  `design-chrome`, `design-colours`, `design-industrial`, `design-lighting`,
  `design-lookdev`, `design-markers`, `design-scenery`.

Each verification stage records structured per-check evidence (`id`,
`mandatory`, `command`, `argv`, `exitCode`, `ok`, and bounded `detail` plus
`truncated` on failure).

### Cumulative review, critique and findings

When `plan` completes, the adapter snapshots the pre-run checkout (tracked,
dirty and untracked non-ignored files) under
`<worktree-git-dir>/pc-assemble-baselines/<id>`. The worktree Git directory
comes from `git rev-parse --absolute-git-dir` inside the managed workspace.
The journal carries the baseline location and manifest digest so both
reviewers can use the same starting files from isolated repositories.
The adapter removes that locator from model prompts. Both independent Neon reviewers, the Astra critic and `repair` receive
full runtime history (their `xFab.context` is omitted in `factory.yaml`).

For `review` and `critique`, the adapter computes the current cumulative
candidate diff relative to that pre-run baseline, retains every changed path,
and omits obsolete intermediate patches from `develop`, `integrate` and
`repair`. Superseded `check`/`smoke` failure details are also omitted. Diffs
and history are byte-bounded (`24000` bytes cumulative diff, `6000` bytes per
file, `24000` bytes history); truncation and missing baselines are explicitly
signalled so reviewers read current files directly from the checkout.

Workers separate blocking `findings` (demonstrated, actionable defects within
scope) from non-blocking `suggestions`. Advisory suggestions stay visible in
response text and `evidence.suggestions` without triggering repairs. Workers
require proportional tests, never send developers on shell or evidence-gathering
errands, and route genuinely missing verification through available checks or
`decision_required` for the operator.

The runtime limits stage visits. Run any [acceptance checks](../../README.md#verification--build-commands)
outside the allowlist separately. A completed run is a candidate for inspection.

Use the current pending.candidate token from status. For decision_required
supply an answer within your authority. For a retryable failure resolve the
external cause first. Do not edit the paused checkout or replay an uncertain
dispatch. Inspect its effects before using FAB reconciliation.

```sh
fab-run resume --run "$id" --candidate "$token" --answer 'Authorized clarification'
fab-run resume --run "$id" --candidate "$token" --retry true
```

## Limitations

- Baselines are private, local copies of Git-visible files. They survive
  pauses and completion until the managed workspace is discarded. Direct
  checkout runs require manual cleanup after recovery is no longer needed.
  Missing or damaged baseline data triggers a truncated review with paths
  from history and direct reads of the candidate. Keep sensitive files
  outside Git-visible inputs.
- `git ls-files -co --exclude-standard` excludes `.gitignore`d files and
  non-regular entries (symlinks and submodules).
- Large multi-file candidates or long repair histories can exceed prompt byte
  budgets; truncated files and omitted events are explicitly listed, and
  reviewers must read current files directly from disk.
- Each `pc-check` or `pc-smoke` invocation runs its mandatory check and all
  selected extra checks sequentially inside a single `1200`-second binding
  timeout (`install.mjs`). Selecting many checks (especially multiple Chromium
  tags alongside `test:smoke`) can exceed that limit and fail the stage without
  structured per-check command and exit evidence. Select as few extra checks as
  the task needs.
- `fab-run` enforces its own stage-visit limits on repeated repairs.
- Changes made to `adapter.mjs` take effect only after re-running
  `node workflows/assemble/install.mjs`.
