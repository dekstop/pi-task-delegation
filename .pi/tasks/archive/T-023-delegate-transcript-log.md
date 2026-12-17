# T-023 — Persist the delegate transcript and surface its log path

## Problem

The child session is in-memory, so the delegate's live transcript (tool
calls, tool output, assistant text) only exists while the run is in
progress: the TUI preview is capped at 10 visual rows and the transcript
is gone afterwards (except the tail attached on failure). Pi itself does
not log extension tool output — the `Full output: /tmp/pi-bash-*.log`
mechanism is bash-specific (bash-executor writes it when output exceeds
50KB, because bash truncates output before the LLM sees it).

## Design (user-approved, 2026-12-16)

- Log the **full live transcript**, not just the final output: the
  executor's append-only `live` string, flushed incrementally (~10Hz,
  delta-appends) so `tail -f` works mid-run and crashes/aborts still
  leave everything captured.
- Bash-style location: `<logDir>/pi-delegate-<taskId>.log`, default
  logDir `os.tmpdir()`. Deliberately outside the scratch directory —
  ephemeral cleanup deletes `<tmpdir>/pi-delegates/<taskId>/` wholesale,
  which would leave a dangling path.
- Lazy file creation on first non-empty flush: runs that produce no
  transcript leave nothing on disk.
- Closing status line (`=== finished ===` / `=== failed: … ===`) so the
  file is self-describing. The final answer text is already in the
  transcript (assistant text streams through `live`).
- Path appended to the result text as `[Delegate transcript: <path>]`
  on both success and failure — LLM-visible, so the parent can `read`
  the full transcript for follow-ups (mirrors the bash precedent, whose
  log path is in the LLM context).
- Shown only on completion (user decision) — not in the live preview
  header. Always shown when a transcript exists; no threshold.

## Changes

- src/transcript-log.ts (new): `createTranscriptLog()` — sync fd, lazy
  creation, delta appends, defensive restart on shrink, never throws
  (logging must not kill the run).
- src/executor.ts: `transcriptLogDir` option, `ChildResult.transcriptPath`,
  flush on each transcript flush + final flush, finalize on all completion
  paths, transcriptPath on the three late return sites.
- src/tool.ts: `mapChildResultToText` appends the transcript line; the
  no-final-text fallback now precedes metadata (was only emitted when no
  metadata lines existed — misleading with a transcript path present).
- Tests: transcript-log.test.ts (new, 6 tests); executor early-abort
  no-log test; tool mapping tests (success/failure/fallback).

## Outcome

Implemented and committed (6137a04). The user ran it and asked for two
follow-ups, which double as validation: the transcript note should render
below the result text rather than hidden as the last line of long output
(T-024), and the preview line cap should be user/project-configurable
(T-025).