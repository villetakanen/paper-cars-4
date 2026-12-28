# Shared Start / Finish line

The original Studio study had its own stripe. The active Studio workbench already mounted the production game, where the old line was capped at 0.455 units. Release 5571427 removes the unused study code and derives the painted width from the road.

## Assemble

- 1798401936841007000-32632 paused because the writer lacked file deletion. A scaled-road test also failed. Candidate preserved without application.
- 1798402350153159000-54249 passed factory checks but independent mesh probes found buried paint on a graded sweeping bend. Superseded without application.
- 1798402723765789000-74245 completed review, critique, checks and smoke. Applied after operator verification. Removed the six resulting newline-only files as housekeeping. Original GLB and texture remain in source control and are excluded from published Studio assets.

## Verification

Operator checks passed for 690 headless tests including 12 geometry tests, five marker browser tests, five Studio workbench tests, and the 12-page build. Rebuilt and reran all three smoke tests after cleanup. Independent review traced both fixtures through the production Builder and race renderer and sampled checker clearance on flat and graded road meshes. Hosted Studio reported the release revision. No change to main.
