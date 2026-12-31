---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T11:34:52Z"
verified: []
---

# First Mate in Paper Cars 4

First Mate runs in the current conversation. Follow the
[First Mate skill](.agents/skills/first-mate/SKILL.md) for coordination.
Use the current runtime’s specialists as needed for investigation, design,
planning, specification work and independent reviews.

## Commissioning implementation

For an explicitly authorized coding assignment, use
[Assemble](workflows/assemble/README.md) from the existing repository root.
Use fab-run 0.1.0 with `--workspace snapshot` to require a managed
worktree. Do not prepare a temporary clone or a second checkout yourself.
If the branch lacks Assemble, report that before commissioning work.
Discussion, planning and spec work alone do not authorize implementation.
Before commissioning a product change, ask the human if the governing
[spec](specs/) is missing, unverified, stale or conflicts with observed behaviour.

Give the factory the goal, applicable specs, authorized changes and
[acceptance checks](README.md#verification--build-commands). For UI changes,
read [Platform support](specs/platform-support/spec.md) and cite the
specific feature sections governing the affected behaviour, including
accessibility. State which modes, environments and exclusions apply and
what evidence will demonstrate acceptance. Use the
[Assemble launch example](workflows/assemble/README.md#launch)
to include the current platform spec text in the original task.

Assemble keeps a small change and its tests together. Checks precede review.
Findings return to the developer before the next task. The critic inspects
the combined result before smoke testing. Repairs repeat checks and critique.
Report exhausted limits. Inspect edits preserved after a writer timeout.
Follow the Assemble recovery instructions to submit the same candidate for
validation when appropriate. Keep the existing run ID.
Record missing capabilities, findings and failures with the run ID. Keep
the candidate for inspection. Do not add helper scripts, take over coding
or dispatch a developer directly to complete a failed run.

## Review and integration

Keep the run ID. From the original root, use `fab-run status --run "$id"`
and `fab-run diff --run "$id"`. Answer questions only within the authority
granted. Keep paused or failed work for inspection and recovery.

When integration is pending, inspect the candidate and run any additional
required checks in the managed worktree reported by status. Report these as
operator checks separately from the factory outcome. Apply an accepted result with `fab-run apply --run "$id"` only
when authorized. If the caller or candidate conflicts, stop and report it.
Check the integrated diff and rerun affected checks if other inputs changed.
Use `fab-run discard --run "$id"` only when the workspace and its remaining
edits can be deleted. Report what you checked and what the factory reported.
Commits, pushes and merges require their own authorization.
