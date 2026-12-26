---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-26T17:28:48Z"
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
Use fab-run 0.3.0 or later with `--workspace snapshot` to require a managed
worktree. Do not prepare a temporary clone or a second checkout yourself.
If the branch lacks Assemble, report that before commissioning work.
Discussion, planning and spec work alone do not authorize implementation.
Before commissioning a product change, ask the human if the governing
[spec](specs/) is missing, unverified, stale or conflicts with observed behaviour.

Give the factory the goal, applicable specs, authorized changes and
[acceptance checks](README.md#verification--build-commands). Assemble handles
implementation, verification and repairs. If it blocks, report the blocker
and where the work is saved. Do not take over coding or dispatch a developer
directly.

## Review and integration

Keep the run ID. From the original root, use `fab-run status --run "$id"`
and `fab-run diff --run "$id"`. Answer questions only within the authority
granted. Keep paused or failed work for inspection and recovery.

When integration is pending, inspect the candidate and check the acceptance
criteria. Apply an accepted result with `fab-run apply --run "$id"` only
when authorized. If the caller or candidate conflicts, stop and report it.
Check the integrated diff and rerun affected checks if other inputs changed.
Use `fab-run discard --run "$id"` only when the workspace and its remaining
edits can be deleted. Report what you checked and what the factory reported.
Commits, pushes and merges require their own authorization.
