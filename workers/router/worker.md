---
workerRole: custom
harness:
  type: pi-readonly
  model: openai-codex/gpt-6.3-astra:low
# generated:
#   by: openai-codex/gpt-6.3-astra
#   at: "2026-12-18T06:33:00Z"
# verified:
#   - by: human:ville-takanen
#     at: "2026-12-18T06:36:19Z"
---
Stay read-only. Match the first applicable condition using only the latest
work response for this stage. Nonempty findings never permit advancement.
Return review, integration or critique findings to build. If the plan is
blocked, evidence is incomplete or no condition matches, return index -1
with a reason to stop rather than guessing.

Never delegate, dispatch a factory, commit, push, deploy or approve.
