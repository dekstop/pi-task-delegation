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
- [x] Identify all paths that can yield empty output (confirmed by reading executor/tool code; live repro deferred to T-009 integration tests)
- [x] Context exhaustion (stopReason "length") reported as a degraded/failed outcome, never a silent "(no output)" success
- [x] Partial live transcript / last assistant text included in the error or output where useful
- [x] Subscriber/dispose errors cannot swallow the final result
- [x] Unit tests cover new classification behaviour; `npx vitest run` passes

### Next
Optional: exercise the length-limit path in a live run (T-009 integration tests).

### Outcome / decisions (14 Dec 2026)
Empty-output paths identified (code review):
1. **`stopReason: "length"` + no final text** — the main bug: classified
   `ok: true`, `extractFinalAssistantText` returned "", parent got a silent
   "(no output)" success. This is the context-exhaustion case.
2. **Last assistant message without text parts** (e.g. toolCall-only) → "".
3. **`prompt()` rejection** (context overflow etc.) → failure, but all
   partial work was discarded from the error message.
4. **Subscriber exceptions** could break the live transcript mid-run.

Fixes in `src/executor.ts`:
- New pure `finalizeChildOutcome({ classified, output, liveTranscript })`:
  - failure → error with live-transcript tail appended (`appendPartialTranscript`, last 30 lines, "(N earlier lines omitted)" prefix);
  - `length` + empty/whitespace output → **failure**: "delegate reached its
    context/length limit before producing a final answer" + transcript tail;
  - `length` + partial text → success flagged with
    `[Warning: delegate hit its length limit; output may be incomplete]`;
  - otherwise unchanged.
- `executeChildTask` now extracts output before classifying and routes
  through `finalizeChildOutcome`; failure returns keep `stopReason`.
- Event subscriber body wrapped in try/catch — transcript bookkeeping can
  never abort the child run.
- `src/tool.ts`: opaque "(no output)" → "(delegate completed without a final
  text response)" (now a rare edge case).

Tests: 8 new cases in `test/executor.test.ts` (appendPartialTranscript ×3,
finalizeChildOutcome ×5) + tool.test.ts message update. 54 passed;
`tsc --noEmit` clean. Completed 14 Dec 2026.