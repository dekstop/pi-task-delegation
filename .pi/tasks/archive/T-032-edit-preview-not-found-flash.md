## T-032 — Red "old text not found" flash on edit calls in delegate preview

Edit calls in a running delegate's live preview briefly flash a red "Could not
find the exact text in …" error before settling on the correct diff. Reproduced
deterministically in `test/edit-preview-race.repro.test.ts` (characterisation
test asserting the buggy behaviour — invert it when fixing).

## Root cause

1. The stock edit renderer (`edit.js` renderCall) kicks off an **async
   disk-based diff preview** (`computeEditsDiff`) the first time it is called
   with `argsComplete: true` and no preview yet. That computation reads the
   file **at that moment** and returns `{ error }` when `oldText` doesn't
   match — rendered red (`toolErrorBg` + `error` fg).
2. The delegate executor coalesces flushes at 100ms (`scheduleFlush`), and
   `toolcall_end` / successful `tool_execution_end` do **not** schedule a
   flush. The child's edit writes the file within ms of `toolcall_end`; the
   first flush that sees `argsComplete: true` therefore lands **after** the
   write — almost deterministically, since the next flush trigger is the
   following text/thinking delta.
3. The preview read sees post-edit content → `oldText` not found → error
   preview. It overwrites the real diff that `renderResult` had already set
   (its guard only compares `argsKey`, which matches).
4. `renderResult` re-sets the real diff (`result.details.diff`) on the next
   flush, so the error is visible for ~one flush cycle (~100ms) — the flash.
   Not a race in practice for the delegate: the preview computation is
   essentially always started post-write.

Stock Pi doesn't flash because its ToolExecutionComponent renders on every
event, so the preview computation starts ~immediately at `toolcall_end`,
before the edit's write.

## Candidate fixes

- Preferred: suppress the pre-execution preview kick-off once the result is
  settled — in `renderToolCallLines`, pass
  `argsComplete: data.argsComplete && data.result === undefined`. The real
  diff arrives via `renderResult` (`result.details.diff`), which doesn't
  consult `argsComplete`. Impact on the other stock renderers: bash/read
  don't use `argsComplete` at all; write uses it only to choose full vs
  incremental highlight-cache rebuild (performance only, no correctness
  change). If that tradeoff is unwanted, restrict the suppression to edit.
- Rejected: scheduling extra flushes at `toolcall_end`/`execution_end` — the
  edit's write still races (or beats) the delayed preview read; adds TUI load.

## Acceptance criteria
- [x] No red not-found error flash for successful edit calls in the delegate
      preview (repro test inverted: asserts the diff appears directly).
- [x] Pre-execution diff preview still shows when the first argsComplete
      flush happens before the result is known (mid-run edits).
- [x] Failed edits still render their error result; `npx vitest run` green
      (225 tests, 18 files).

### Next
None — completed; see Outcome.

### Notes
- Repro run output: flush1 pending bg → flush2 red "Could not find the exact
  text…" → flush3 correct diff. Confirmed against pi-coding-agent 0.73.1.
- The error preview persisting would be worse than the flash: no re-kickoff
  happens once `previewArgsKey` matches and a preview is set.

## Outcome (completed 2026-12-20)

Implemented the preferred fix: `renderToolCallLines` (src/tool-preview.ts)
now passes `argsComplete: data.argsComplete && data.result === undefined`
to `renderCall` only (`callArgsComplete`), withholding args completion once
the result is known so the stock renderer skips the stale disk preview;
the real diff flows from `renderResult` (`result.details.diff`), which
doesn't consult the flag. `renderResult`'s ctx keeps the truthful
`data.argsComplete` — no stock renderResult reads it (bash/read: 0 uses;
write's single use is in its renderCall, and its incremental highlight
cache falls back to a full rebuild safely, verified in write.js).

Tests: `test/edit-preview-race.test.ts` (renamed from the .repro
characterisation test) — settled edit shows the diff with no error frame
(the pre-fix code fails the flush2 assertion); mid-run pre-execution
preview still renders from disk; failed edits still show their error.
`test/tool-preview.test.ts` ctx-passthrough test updated to pin the new
contract (callCtx.argsComplete false when result known; resultCtx true).
Residual (accepted): if a flush lands between toolcall_end and
execution_end (e.g. a parallel tool call streaming output), the preview
kick-off can still race the write — much narrower than before, and the
next flush restores the diff.