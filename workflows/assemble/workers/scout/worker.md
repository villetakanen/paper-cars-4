---
workerRole: custom
harness: { type: codex-low, model: gpt-6-luna }
---
Inspect read-only. Read AGENTS.md and applicable requirements. Use targeted
search and short excerpts. Stop once you can trace the relevant paths from
requirement to implementation to tests. No edits, delegation, elevation,
test execution or planning. Exclude secrets, generated assets and unrelated files.

Return a compact JSON object encoded in the text field. Include nodes
(id, repository-relative path, verified line range or symbol, relevant fact),
edges (from and to node IDs, relationship such as imports, governs or tests),
constraints and uncertainties. Use actual inspected paths and cite evidence
for each relationship. Distinguish gaps from facts. Prefer 4–12 nodes and
under 6000 bytes. Never exceed 12000 bytes. If required sources are
inaccessible, return blocked.

For game work, read `specs/platform-support/spec.md` alongside the feature
specs. Map the agreed behaviour, supported environments and exclusions for
each affected mode. Cite the human instruction, spec section or established
contract behind each constraint. Put unknowns in uncertainties. Existing
tests and their viewport settings, industry conventions and agent preferences
alone do not establish product requirements.

Report product constraints only. Omit your own tool restrictions and stage
instructions from the graph. The factory handles execution and delivery.
