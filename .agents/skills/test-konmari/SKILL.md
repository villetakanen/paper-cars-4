---
name: test-konmari
description: Review Paper Cars test cost and regression value at phase or iteration closure, or on explicit suite maintenance requests. Prune only when authorized.
generated:
  by: openai-codex/gpt-6.3-astra
  at: "2026-12-18T11:51:00Z"
verified: []
---

# Review tests by the failure they prevent

Review by default. Phase closure is not permission to delete or weaken tests.
During delivery, keep checks useful for diagnosis or unfinished work. Never
edit another worker's changes. Do not set a deletion or coverage quota.

1. Start with tests touched this phase and expensive or flaky checks identified
   in [loop reports](../../../docs/close-loop-reports/). State the scope. Use
   verbose timings and repeated maintenance edits, not line count, to prioritize.
2. Group by concrete failure across files and tiers. Name the user consequence,
   the cheapest reliable guard and what would escape without this test. Read
   specs for intent. A demonstration, screenshot or spec example alone doesn't
   justify a permanent gate. Flag ambiguous product decisions for a human.
3. Choose one action per group:
   - **Keep** unique guards against lost saves, failed writes, cross-tab drift,
     invalid courses, scoring errors, stuck input, split-player leakage, broken
     handoffs or resource failures on remount. Protect real browser boundaries.
   - **Consolidate** repeated journeys after extracting unique assertions.
   - **Demote** valuable asset matrices or tuning-tool checks to focused and
     exhaustive runs. Keep representative cases in the quick path.
   - **Replace** real-time driving with deterministic simulation where only
     state matters. Keep real keyboard, WebGL and persistence integration where
     those are the actual risk. Never substitute a mock for a visual check.
   - **Remove** redundant implementation mirrors, obsolete phase evidence and
     incidental style pins only when no material protection is lost. A timeout
     alone is not evidence that a check is redundant.
4. If changes are authorized, first demonstrate the surviving guard against the
   relevant failure where practical. Run [the appropriate tiers](../../../AGENTS.md#verification)
   before and after under comparable conditions, one WebGL run at a time.
   Confirm filters still select the intended cases and the full command still
   includes demoted checks. Never claim savings from counts alone.

Report decisions, surviving guards by file, residual risk, measured wall time,
checks actually run and any outstanding release evidence. Separate one-off
visual captures from repeatable correctness checks.
