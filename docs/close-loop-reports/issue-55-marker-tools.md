# Race marker tools

- Assemble `1798459156725179000-10478` paused during preview review at 14:28 Helsinki time and resumed at 21:43. The log does not explain the gap. Review and critique led to compact toolbar, preview reuse, test typing and stale city snapshot fixes. Factory check and smoke passed. Operator Chromium tests caught duplicate checkpoint badges and hidden group locators in three cases. Kept unapplied.
- Repair `1798489430488226000-60667` timed out after editing. Its retry found the fixes in place and stopped at missing_change. All five focused operator Chromium tests passed. Kept unapplied.
- Assemble `1798491839693477000-4307` carried the repaired source forward unchanged. Review, critique, factory check and smoke passed. Operator checks passed separately with typecheck, 694 headless tests (5 skipped), 12 geometry tests, five marker browser cases, the compact Roads case and three smoke cases. Applied and verified the integrated source diff against the tested candidate.

Run the focused marker browser cases before accepting a candidate. The smoke suite did not exercise the closed group or distinguish preview badges from committed markers.
