---
name: compound-loops
description: Turn accumulated close-loop reports into a few proposed improvements, record the human's decision on each beside the reports, and implement only what the human approves. Use when asked to compound, review or act on close-loop reports.
generated:
  by: claude-code/claude-fable-5-2
  at: "2026-12-04T07:24:10Z"
verified: []
---

# Compound loops

Close-loop reports each describe one work loop. This skill reads them together,
finds what keeps going wrong, and proposes changes that would stop it. A human
decides on every proposal. The decision is written to a ledger beside the
reports, so the next run starts from what is still open.

[The script](compound.mjs) does everything that must come out the same on every
run: reading reports, giving findings their ids, counting votes, applying the
threshold and writing the ledger. Run it from the repository root, using the
copy beside this file:

```sh
node <this skill's directory>/compound.mjs <command> [--dir <reports directory>]
```

The reports directory is the close-loop destination named in applicable
`AGENTS.md`; the default is `docs/close-loop-reports`. Never edit a report, and
never write `_compound/labels.jsonl` or `_compound/ledger.jsonl` by hand.

Work through the steps in order. Say which step you are on.

## 1. Find what is open

Run `status`. It shows how many findings no decision covers yet, and every
theme already in the ledger. If no finding is open and no theme has recurred,
report that and stop.

A theme shown as approved and not applied was approved in an earlier
conversation. Report it and ask before implementing it now.

## 2. Label the open findings

Run `unlabelled` and save its output as the findings file in a temporary
directory outside the repository. Vote files go there too. If the output is
empty, go to step 3.

Follow [the labelling brief](references/labelling.md): three separate
labellers, each given only the brief, [the codebook](references/codebook.md)
and the findings file. Do not label findings yourself and do not tell a
labeller what you expect. If the host cannot start separate sessions, say so
and ask the human whether to continue with fewer votes resolved by them.

Run `tally` with the three vote files. It records every label a majority
agrees on. Then:

- `short` lists findings with fewer than three valid votes. Start one more
  labeller for those and run `tally` again with all the vote files.
- `split` lists findings the labellers disagree on. Show the human each text
  and the votes, and record their answer with `label ... --by human:<id>`.

## 3. Group and check

Run `candidates`. Each candidate is one mechanism whose open findings pass the
threshold, with the earlier decisions that share its mechanism.

Within a candidate, group findings that one change would fix. A group is a
theme. Give it a short slug and a plain title. Apply the threshold again to the
theme: three loops on two days, or one loop where a human had to correct the
agent. Leave smaller groups open for a later run.

Before proposing anything, look at the project as it is now:

- If an earlier decision already covers the theme, do not propose it again. For
  a `standing` or `declined` theme, add the new findings with `cover`. For an
  applied theme, run its stored check, add the findings with `cover`, and treat
  the theme as recurred.
- For a new theme, find the file, check or instruction the findings describe
  and see whether the problem is still there. Run the check; read the file. A
  report says what was true when it was written, not what is true now.

Themes listed under `recurred` had a fix applied and the problem came back.
Run the stored check and propose a stronger change than the last one: a check
that fails instead of an instruction, or a change where the work happens
instead of a note about it.

## 4. Propose

Propose at most three actions, the ones with the most human corrections and
loops first, unless the human asked for a different number. For each, give:

- the theme, the number of loops and days, and two or three quoted findings;
- what you observed in the project now, and how you observed it;
- the one change you propose and where it lands: a check, a skill, a spec,
  project guidance or code;
- the command or file that will show whether the fix holds.

A change counts only if it alters what the next loop meets. Writing the lesson
down again is not an action. When a theme is about how this operator prefers to
work, say so and offer `standing` instead of a change. When the cause lies in
a skill or tool that comes from elsewhere, say that the fix belongs upstream.

Also list themes you found already fixed, and what showed it. Then stop and ask
the human to decide each one. Change nothing in the project before they answer.

## 5. Record the decision

Record each answer the human gives in this conversation with `decide`, naming
them in `--by`. The decisions are:

| Decision | Meaning | Needs |
| --- | --- | --- |
| `approved` | Make this change. | `--action`, `--check` |
| `declined` | Not worth changing. | |
| `standing` | Intended, or the operator's preference. Never propose it again. | |
| `already-fixed` | The project no longer has the problem. | `--check` |

Record only what the human said. Silence, an earlier approval in the ledger, or
approval of a different action is not a decision. A theme without an answer
stays open.

## 6. Implement and report

Implement each approved action under the host's own rules for changes, checks
and commits. Run the stored check and see it pass. Then run `applied` with the
commit or file that holds the change. If you could not finish or verify an
action, leave it approved and not applied, and say why.

Report what was proposed, what the human decided, what was applied and
verified, and what stays open. Say which checks you ran yourself.
