---
generated:
  by: claude-code/claude-fable-5-2
  at: "2026-12-04T07:24:10Z"
verified: []
---

# Codebook: label one close-loop finding

Label each finding from its own text only. Do not open the project, other
findings or earlier labels.

## Mechanism

Pick exactly one code. Test the codes in this order and take the first that
fits.

1. `sandbox-denied`: the host refused something. Examples: a sandbox or permission classifier blocked a command, "Operation not permitted", a login or credential was missing.
2. `dirty-worktree`: uncommitted, untracked or concurrently changing files from outside this loop made scoping, committing, building or reverting harder.
3. `check-broken`: a project check, test, lint, grader or eval was stale, failing, flaky, too strict, incomplete or could not run, for a reason that was not a mistake in this loop's own change.
4. `delegation`: the issue arose between a coordinating agent and a worker. Examples: an unclear brief, a worker doing something unwanted, workers colliding, review passes that stopped finding anything.
5. `env-runbook`: the agent did not know how to run, start, restart, preview or call a local tool correctly. Examples: wrong port, wrong working directory, missing build step, wrong path to a command, wrong call shape.
6. `evidence-gap`: a claim, recommendation or handover rested on evidence that did not cover it. Examples: stated from memory, second-hand, not checked, or checks passed while the thing the user sees was not looked at.
7. `guidance-gap`: a ticket, brief, spec or project guidance was missing, stale or wrong about something the agent needed. The agent followed what was written, and what was written was the problem.
8. `overbuilt`: the agent produced more than wanted and the fix was to remove or shrink it. Examples: extra scope, extra files, an over-detailed document, unrequested features.
9. `intent-misread`: the agent acted on a wrong reading of what the user wanted and the fix was to redirect it. Examples: an ambiguous word read one way, editing when discussion was asked for, the same direction given repeatedly.
10. `product-defect`: a defect, debt or limitation in the product, code or skill under work, not in how the work was done.
11. `other`: none of the above. Examples: a transient service error, or text that only restates the task.

## Human correction

`true` only when the text says a human had to correct, reject, redirect,
clarify or simplify something the agent had already done or said. A human who
only authorized something or chose between options is `false`.

## Quote

Copy five to fifteen consecutive words from the finding, exactly as written,
that justify the mechanism.

## Output

One JSON object per finding, on one line, in input order, and nothing else:

```json
{"id":"<the finding's id>","mechanism":"<code>","human_correction":false,"quote":"<copied words>"}
```
