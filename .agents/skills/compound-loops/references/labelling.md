---
generated:
  by: claude-code/claude-fable-5-2
  at: "2026-12-04T07:24:10Z"
verified: []
---

# Brief for one labeller

Give each labeller this brief with the two paths filled in, and nothing else.
Start three labellers in separate sessions that cannot see each other's
output. Use the cheapest model the host offers: the task is reading one short
text at a time against a fixed list.

```text
Label close-loop findings. This is a reading task; change nothing else.

1. Read the codebook at <path to codebook.md>.
2. Read the findings at <path to the findings file>. Each line is one finding
   with an "id" and its "text".
3. Label every finding from its own text only. Do not open the project, the
   reports or any other file, and do not compare findings with each other.
4. Write your labels to <path to this labeller's vote file>, one JSON object
   per line in the codebook's output format, in input order.

Reply with the number of findings you labelled.
```
