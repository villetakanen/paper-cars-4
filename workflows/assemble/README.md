---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T21:41:32Z"
verified: []
---

# Assemble

Luna Low (`gpt-6-luna` on read-only `codex-low`) scouts the initial
snapshot once. The plan, developer, reviewer, critic and repair worker
receive `artifacts.context-map.data` even on feedback turns. Use its paths
and relationships to focus reads. Verify changed files, missing evidence
and uncertainties against the current candidate. Checks receive no map.
The private run journal holds the map. Inspect the scout event for its
digest and size and invocation events for `artifact_bytes`.

Start with one cohesive assignment including tests. Split work only for
independently verifiable pieces or an explicit request. Explain each split.
Planned assignments run in order in the same managed snapshot.

| Stage | Success | Findings |
| --- | --- | --- |
| Develop | Run checks | Resolve outstanding defects |
| Project and selected tests | Review | Return to the developer |
| Review | Next task or combined critique | Correct this task and repeat checks |
| Critique | Browser smoke | Repair and repeat checks and critique |
| Browser smoke | Deliver candidate | Repair and repeat checks and critique |

The foreman and critic use read-only Astra Low (`codex-low`). Helium High
(`pc-agy-helium-write`) writes and repairs. Configure this machine CLI profile
with the installed AGY CLI, model `gemini-helium-high` and
`read_only: false`. The writer needs workspace
write access and permission to run project checks. Neon Medium (`agy-review-medium`)
reviews the task diff, check results and acceptance criteria. The critic
sees the combined diff. Read missing context when a patch is truncated.
Each assignment has up to three visits per stage. A read-only review or
critique that times out without edits gets one automatic retry.

Use fab-run 0.1.0 from the repository root. Read-only machine profiles use
the `check` driver and model `local`. Set `argv` to the absolute pnpm
executable alone, `cli.format` to `exit` and `cli.args` to the arguments below.

In `~/.fab/adapters.json`, use the Codex CLI profile for `codex-low` and
the AGY CLI profile for `pc-agy-helium-write` and `agy-review-medium`.
Copy the corresponding object from FAB's `apps/fab-run/examples/cli-profiles.json`
into each work binding's `cli` field. Keep model allowlists and access modes
on those bindings. The developer runs checks while editing. The reviewer
uses native reads and search under its own worker instructions.

For the writer only, set a 1200-second timeout and prepend `--settings`
and the absolute path to `~/.fab/pc-agy-verification.json` to the AGY
profile's `cli.args`. Save the following JSON in that settings file.
Keep the sandbox enabled. These permissions apply to this invocation.
AGY can retry approved commands outside the sandbox when cache writes
fail. Treat the project scripts as trusted code and report any such retry.

```json
{"permissions":{"allow":["command(pnpm check)","command(pnpm build)","command(pnpm test:browser)","command(pnpm test:studio)","command(pnpm test:geometry)","command(pnpm test:headless)","command(pnpm test:smoke)","command(pnpm test:fast)"]}}
```

| Profile | Arguments |
| --- | --- |
| pc-native-check | `check` |
| pc-changed-browser | `test:browser` `{changed:src/*.browser.test.ts}` |
| pc-changed-studio | `test:studio` `{changed:apps/studio/tests/*.test.ts}` |
| pc-native-smoke | `test:smoke` |

On each develop and repair visit the writer runs `pnpm check`, applicable
lint if available, focused tests for affected behaviour, `pnpm build` and
any checks required by the brief. Include `pnpm test:smoke` for integration,
smoke findings or when otherwise required. Select browser, Studio and
geometry tests by impact even when test files are unchanged. Run browser
suites serially. Fix and recheck in the same invocation until green. Report
commands and observed results, or return blocked with the specific obstacle.

The independent gates still run after development and repair. Changed-file
selectors include nested paths. No match is recorded as skipped. Final
browser smoke remains mandatory.

## Launch

Set `work_order` to the authorized brief and `scope` to the narrowest
checkout-relative path covering the edits. For UI work, cite the affected
feature sections, supported environments, exclusions and evidence required.
Confirm missing, unverified, stale or conflicting requirements with the human
before commissioning a product change. Follow [First Mate](../../FIRST-MATE.md)
when activated.

Validate the bindings and check the resolved worker instructions and
context-map inputs in the plan. If a binding is missing, record the validation
failure and stop that launch. First Mate can delegate recovery. Do not install
project adapters or add scripts to finish a run.

```sh
fab-run validate --factory workflows/assemble/factory.yaml
fab-run plan --factory workflows/assemble/factory.yaml
```

For UI work, append the current [Platform support](../../specs/platform-support/spec.md)
text from the repository root. For unrelated work, pass `--task "$work_order"` alone
with the same factory, workspace and scope options.

```sh
(
  : "${work_order:?Set the authorized brief}" "${scope:?Set the edit scope}"
  spec=specs/platform-support/spec.md
  platform=$(cat "$spec") || exit 1
  printf '%s\n' "$platform" | grep -q '[^[:space:]]' || exit 1
  fab-run run --factory workflows/assemble/factory.yaml \
    --workspace snapshot --scope "$scope" --task "$work_order

Platform support ($spec)
$platform"
)
```

Every model stage receives the original task, including review, critique
and repair. Assignment selection and history filtering leave it intact.
Worker instructions and the scout's context map also point to the local
specs for direct launches and repeat visits.

## Review and recovery

Block only on a governing instruction, requirement or established contract.
Cite its source, affected path and supported use case, observed failure and
consequence. For example, overlapping Builder tools on a phone are an
observation. A reproduced regression that hides the road tool on a supported
iPad and prevents placement blocks the Builder editing scenario. Keep
suggestions separate. Tests, device presets and accessibility guidelines
alone cannot add requirements. Report failed checks even when their
assumptions are disputed. Never silently weaken or skip them.

Keep the run ID from the started event. From the caller, verify that
the `task` in status contains the brief and, for UI work, the labelled
spec text. Run any additional [project checks](../../README.md#verification--build-commands)
in the managed worktree.

```sh
fab-run status --run "$id"
fab-run diff --run "$id"
fab-run inspect "$id"
```

Record the run ID, stage, observed result and any missing capability in the
close-loop report. Separate operator checks from factory evidence. Unresolved
findings prevent factory success. A paused run retains its pinned plan. Inspect the
diff and pending reason. For a writer timeout that left the intended
edits, submit that candidate to the next validation stage with
`fab-run resume --run "$id" --candidate "$token" --continue-changed true`.
Use the current pending candidate token from status. This can also recover
a missing-change pause following a timed-out write. To repeat the worker
instead, use `--retry true`. For an authorized decision, use `--answer`.
Do not commission another developer to copy a preserved candidate.

In First Mate mode, factory status records what happened. First Mate
decides acceptance and integration within the authorized implementation,
even if the run failed. Assess findings against the brief and governing
contracts. Explain rejected findings and delegate any necessary repairs,
review or missing checks to specialists. Recheck the resulting candidate.
Ask the human before First Mate writes implementation code.

## Integration

Inspect the full candidate against its original snapshot, including new
files and deletions. Verify required evidence, including browser smoke.
Within your authority, apply the accepted candidate with
`fab-run apply --run "$id"` when available.

If the run cannot be applied because of its status or missing tooling,
transfer only the unchanged, reviewed delta from the original snapshot.
Verify the caller’s affected paths still match that baseline, including
absence for additions. Check the complete patch with `git apply --check`
before applying it with `git apply`. Preserve unrelated edits. Stop and
report any conflict, candidate drift or uncertainty about the baseline.
Never bypass a conflict or use a partial patch.

Compare the integrated changes with the accepted delta and rerun affected
checks when inputs differ. Report the integration method and outcome
separately from factory status. Use `fab-run discard --run "$id"` only
when the workspace and remaining edits can be deleted. Commits, pushes
and merges require separate authorization.
