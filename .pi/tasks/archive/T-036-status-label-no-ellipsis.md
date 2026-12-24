## T-036 — Status label: never invite a trailing ellipsis

User report: a delegate status label rendered as "T-092 stage 1: disasm adjudication…" — the model added the ellipsis itself, mimicking our examples. An ellipsis suggests the label is being trimmed for display, which it is not (T-035 shows it in full). Root cause: every example of `status` in our docs carries "…".

## Acceptance criteria
- [ ] No `status` example anywhere (README, promptGuidelines, schema description, tool.ts JSDoc) contains a trailing ellipsis.
- [ ] Docs state the label is shown verbatim and in full — agents are told not to add a trailing ellipsis.
- [ ] renderCall defensively strips a trailing "…"/"..." from a supplied status (display-only, so stripping is safe).
- [ ] Tests cover the stripping; `npx vitest run` and `npx tsc --noEmit` pass.

### Next
Implement docs + defensive strip, add a test, commit.

### Notes
- T-035 already decided "status shown in full — no truncation ellipsis" for rendering; this task closes the remaining invitation on the input side.
- Locations found: README.md "Custom status label" section; src/index.ts promptGuidelines + parameters.status.description; src/tool.ts DelegateToolParams.status JSDoc.
## Outcome (done)
- Root cause confirmed: every `status` example in README.md, promptGuidelines, the
  schema description, and tool.ts JSDoc ended with "…" — the model mimicked it.
  T-035 had only fixed the display side (show in full); the input side still invited it.
- Fixed all four locations: examples now end without an ellipsis, and the guidance
  states the label is shown verbatim and in full — no trailing ellipsis.
- Defensive strip added in renderCall: trailing "…"/"..." removed from the supplied
  status before rendering (display-only, so stripping is safe). Test added
  (render-call.test.ts: "strips a trailing ellipsis…").
- Validation: 247 tests pass, tsc --noEmit clean.
