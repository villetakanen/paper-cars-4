---
generated:
  by: openai-codex/gpt-6
  at: "2026-12-25T11:18:19Z"
verified: []
---

# Investigate scope drift in first-mate delegation

A Paper Cars maintainer reports recurring scope drift when first-mate delegates work and acts on review findings.

In [Paper Cars #51](https://github.com/villetakanen/paper-cars-4/issues/51), the coordinator passed a fresh writer the whole mixed epic with the instruction “Cover both deliveries.” A reviewer flagged missing standalone URL guarantees as a defect. The coordinator commissioned fixes, then removed those guarantees. The human ultimately kept only scenarios for the root `DESIGN.md`, the MDX page and the sidebar. The issue has since been edited, so its current wording cannot establish what the agents saw.

The epic said “Keep old links working or redirect them.” That was a delivery instruction. The Studio assignment needed to explain which links its own navigation exposes. The coordinator never gave the writer or reviewer that distinction. Both could follow the same mistaken interpretation and appear to corroborate each other.

## Suggested investigation

Compare two handoffs for the same mixed epic. Give one worker the epic and “Cover both deliveries.” Give the other the same evidence with a brief that names the feature, the decision it owns and the surrounding delivery checks. Check whether each worker receives a bounded assignment and whether the coordinator can trace each review claim to that assignment or a human decision before commissioning changes. Record where extra requirements first appear and whether the first-mate skill leaves the decision unclear or the coordinator departs from its guidance.
