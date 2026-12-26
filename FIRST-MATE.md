---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-26T09:37:13Z"
verified: []
---

# First Mate in Paper Cars 4

First Mate runs in the current conversation. Follow the
[First Mate skill](.agents/skills/first-mate/SKILL.md) for coordination.
Use the current runtime’s specialists as needed for investigation, design,
planning, specification work and independent reviews.

## Commissioning implementation

For an explicitly authorized coding assignment, use
Assemble in a dedicated checkout. Follow `workflows/assemble/README.md`.
If the branch lacks Assemble, report that before commissioning work.
Discussion, planning and spec work alone do not authorize implementation.
Before commissioning a product change, ask the human if the governing
[spec](specs/) is missing, unverified, stale or conflicts with observed behaviour.

Give the factory the goal, applicable specs, authorized changes and
[acceptance checks](README.md#verification--build-commands). Assemble handles
implementation, verification and repairs. If it blocks, report the blocker
and where the work is saved. Do not take over coding or dispatch a developer
directly.

Monitor the run, answer questions within the authority granted and inspect
the result yourself. Report what you checked and what the factory reported.
Commits, pushes and merges require their own authorization.
