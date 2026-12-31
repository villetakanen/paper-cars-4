---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-31T21:41:32Z"
verified: []
---

# First Mate in Paper Cars 4

First Mate runs in the current conversation. Follow the
[First Mate skill](.agents/skills/first-mate/SKILL.md) for coordination.
Use the current runtime’s specialists as needed for investigation, design,
planning, specification work and independent reviews.

Within authorized implementation, First Mate owns acceptance and integration
into the caller’s working tree, including after factory failure. Decide from
the evidence without another human approval. Assemble serves that assignment.
Ask the human before writing or repairing implementation code yourself.

## Commissioning implementation

For an explicitly authorized coding assignment, use
[Assemble](workflows/assemble/README.md) from the existing repository root.
Use fab-run 0.1.0 with `--workspace snapshot` to require a managed
worktree. Do not prepare a temporary clone or a second checkout yourself.
If Assemble is unavailable, report the limitation and delegate to specialists.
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
Report exhausted limits and missing capabilities. Inspect edits preserved
after a timeout. Follow [Assemble recovery](workflows/assemble/README.md#review-and-recovery)
to continue validation or delegate missing checks, review or repairs to
specialists. Keep the run ID and preserve the candidate.

## Review and integration

Inspect the complete diff and judge findings against the authorized goal,
adopted requirements and established contracts. Dismiss unsupported demands
with reasons. Only humans adopt new product requirements. Resolve genuine
defects and obtain missing evidence before acceptance. A failed factory run
can yield an acceptable candidate, and a successful run can miss a defect.

Follow the Assemble integration steps for the exact accepted changes. Verify
the integrated result yourself. Report the decision, remaining issues and
failed checks, distinguishing factory results, specialist reports and your
own observations. Commits, pushes and merges require separate authorization.
