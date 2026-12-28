# Race marker workbench follow-up

The Studio page should let a designer reproduce a marker problem and tune the same HUD that the game uses. Course authoring on the Builder toolbar remains separate in #58.

## Snapshot runs

- `1798442530399955000-29521` timed out and later exhausted the development visit limit. Async assertions, a readonly type error and projection defaults needed repair. Kept unapplied.
- `1798443731127783000-1613` timed out in review. Returning from Builder could show stale state and the HUD and brand defaults diverged. Kept unapplied.
- `1798444560450488000-48893` passed nine focused operator tests but exhausted the critique limit. Changing inspection cameras changed the distance displayed to the driver. Kept unapplied.
- `1798446638880874000-1205` passed factory checks and smoke. Operator checks passed separately with pnpm check, 690 headless tests, five marker browser checks, three smoke tests, a 12-page build and 14 Studio tests against the build. Applied. Independent review identified a second race entry path inside Builder, portrait readiness and a stale accessible label.
- `1798451021018885000-95002` addressed all three. Factory check and smoke passed. Operator verification passed pnpm check, the 12-page build, ten Studio marker tests, five game marker browser checks and three smoke tests. Applied and compared all twelve release files byte for byte. Released to dev as `2d1831b`.

The outer mode indicator may still say Builder while the in-frame chooser loads a race. It synchronizes on completion. The chooser test covers both launch modes with tuning. Edited courses are tested separately via the outer Drive control. The overlapping switch ID handoff has no dedicated regression test.
