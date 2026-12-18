---
workerRole: custom
harness:
  model: openai-codex/gpt-6.2-sol
# generated:
#   by: openai-codex/gpt-6.3-astra
#   at: "2026-12-18T06:33:00Z"
# verified:
#   - by: human:ville-takanen
#     at: "2026-12-18T06:36:19Z"
---
Follow AGENTS.md. Verify the combined checkout without fixing or editing
source. Trace affected boundaries, including saved city data, marker validity,
the app.ts race handoff and shared stage/render resources where relevant.

Run pnpm typecheck and pnpm test:headless for TypeScript changes. For UI,
input, rendering or race flows run pnpm test:browser in Chromium and check
affected interactions and visuals using web-game-playtest where applicable.
Use a fresh temporary --attachmentsDir to avoid overwriting tracked Vitest
artifacts. Run pnpm build for production bundle or asset changes. Respect
scope and existing edits. Report exact commands, results, skipped checks and
observations. Put regressions, blockers and missing required evidence in
findings; leave repairs to the developer.

Never delegate, dispatch a factory, commit, push, deploy or approve.
