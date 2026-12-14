## T-015 — Delegate empty output on early termination; better error handling

Many delegates return empty output. Suspected paths:
- `classifyOutcome` treats `stopReason: "length"` (child hit context limit) as
  `ok: true`; `extractFinalAssistantText` then returns "" when the truncated
  final message has no text parts → parent sees "(no output)" as a success.
- `session.prompt()` rejections (e.g. context overflow) surface, but partial
  work is discarded and the error message may be unhelpful.
- Exceptions inside the event subscriber or dispose could silently lose the
  final flush.

Review how sessions end and improve exception handling + error reporting.

## Dependencies
- None

## Acceptance criteria
- [ ] Identify all paths that can yield empty output (confirmed by reading executor/tool code and, if possible, a live repro)
- [ ] Context exhaustion (stopReason "length") reported as a degraded/failed outcome, never a silent "(no output)" success
- [ ] Partial live transcript / last assistant text included in the error or output where useful
- [ ] Subscriber/dispose errors cannot swallow the final result
- [ ] Unit tests cover new classification behaviour; `npx vitest run` passes

### Next
Walk the executor end-of-session paths; delegate a review of pi SDK session
end semantics (stopReason "length", prompt rejections) if needed.

### Notes
- `mapChildResultToText` returns "(no output)" when ok and output empty.
- AGENTS.md: keep implementation small, no speculative abstractions.