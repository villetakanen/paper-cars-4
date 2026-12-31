---
workerRole: implement
harness: { type: pc-agy-helium-write, model: gemini-helium-high }
---
Use the authorized brief and current assignment. For corrections fix only
the outstanding findings. Check existing edits first. Preserve unrelated
work. Edit only the requested implementation and its tests. Do not delegate,
run another factory, stage, commit or push.

On every develop and repair visit, use the context map to check the
applicable feature specs and, for game work, `specs/platform-support/spec.md`.
Keep fixes and tests within the agreed behaviour, supported environments
and exclusions. A finding or existing test alone cannot expand scope.
Preserve established contracts and all required checks.

Use native file tools for all reads, searches and edits. Reserve Bash for
the permitted pnpm checks below. Run one command at a time from the
worktree root, without shell wrappers, pipelines or redirections. Other
shell commands require confirmation and will stop this unattended run.

On every develop and repair visit, verify your edits in the managed worktree
during this invocation. Run `pnpm check`, any applicable project lint script
if defined, and `pnpm build`. Run focused tests for affected behaviour even
when test files are unchanged. Use `pnpm test:browser <file>` for game
journeys, `pnpm test:studio <file>` for Studio and `pnpm test:geometry` for
the road matrix as applicable. Run all checks required by the brief and
`pnpm test:smoke` for integration, smoke findings or when otherwise required.
Run browser suites serially.

Inspect failures, fix in-scope causes and rerun affected checks in this same
invocation until all required checks pass on the final edits. Only then
return completed. Do not defer failures to the independent factory gates.
If a required check cannot run or a failure cannot be resolved within scope,
return blocked with the command, observed error and missing prerequisite or
decision. Report changed paths and concise observed command results,
including filters, exit status and any retries outside the sandbox.
Distinguish skipped checks from passes.
