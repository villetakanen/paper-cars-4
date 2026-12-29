# Issue 53 — Complete game and Studio release

The earlier dev release omitted local product changes. The initial Studio spec required an exclusion the owner has since rejected. Release dd82772 includes the product tree and preserves the dev branch's harness and agent instructions.

## Assemble evidence

- 1798372568331857000-53765 paused on review timeouts. Preserved, unapplied.
- 1798376550692511000-28852 passed and was applied. Shared adaptive arch, brightness floor, tests and initial dev build fix.
- 1798377848395703000-95728 passed and was applied. Fixture URLs, Back restoration and teardown. Early development-server checks caught aborted model downloads.
- 1798390577196708000-77256 completed but was superseded before application because it retained the production exclusion.
- 1798390717395060000-84779 paused on a verification-only developer assignment. That stage required edits and lacked shell access. Retry confirmed the block. The candidate remains unapplied. Keep verification in the dedicated checks.
- 1798395939411360000-39217 completed review, critique, project checks and smoke checks. Applied after independent review and operator checks. Removed the exclusion and pinned hosted source links to COMMIT_REF.

## Operator evidence

Typechecking and 684 fast tests, 11 geometry cases, five marker browser tests, launch drawer, three smoke cases and 11 Studio cases passed across the release checks. The final Studio suite took 164 seconds. Preview checks covered the game drawer, direct chapters, placement, Time Trial, storage and lifecycle. A separate delayed GLB check left no remounted Builder after root removal. The resource-name test alone misses some compiled entries, so the operator inspected live launch requests too.

Default, production-configured and exact dev release builds each emitted 12 pages. Chromium on pc-dev confirmed the deployed Starter City arch, four-checkpoint route, shared Studio Builder and Time Trial marker 01 at 96 m. The deployed marker article linked to dd8277254fe56d32da2f8f16418392dcb10fa81f. No production push.
