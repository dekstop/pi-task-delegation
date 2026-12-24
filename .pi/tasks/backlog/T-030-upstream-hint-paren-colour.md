## T-030 — Report upstream: unstyled close bracket in "more lines" hints

## Gating

Do not start this task without an explicit human request: it involves external communication (filing an issue/PR against the upstream pi repository).

Pi's stock tool renderers build the truncation hint as
`theme.fg("muted", "... (N more lines,")` + key hint + a bare unstyled `)`,
so the closing bracket paints in the default foreground instead of muted.
Same pattern in bash's status line. Affects read.js, write.js, grep.js,
ls.js, bash-execution.js. Also relevant: the hint offers ctrl+o expansion
which is meaningless in nested contexts (see T-029).

Report upstream (GitHub issue or PR) once the wording/fix direction is
agreed; pi-task-delegation neutralises the hint locally meanwhile.

## Acceptance criteria
- [ ] Upstream issue filed (or PR sent) with repro and suggested fix.

### Next
Draft the issue text and file it against the pi repository.

### Notes
- Repro lines: pi dist core/tools/read.js:116, write.js:114, grep.js:54,
  ls.js:41; modes/interactive/components/bash-execution.js:143.