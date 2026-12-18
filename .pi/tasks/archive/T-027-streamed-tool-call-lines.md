## T-027 — Streamed tool-call lines + minimal tool highlighting

User feedback on the live delegate transcript:

1. Tool calls should highlight only the `→ [tool]` tag — not the
   subsequent content (file paths, commands, outputs).
2. While a long `edit`/`write`/bash call is being generated, nothing shows
   until `tool_execution_start` — the delegate looks like it hangs. Show
   `→ [edit]` as soon as the call starts streaming and append the
   filename/command once known.

## Acceptance criteria
- [x] `→ [tool]` tag coloured; command/path/output bodies not coloured (error ✗ stays red)
- [x] Tool line appears at `toolcall_start` (streaming), detail appended as soon as `command`/`path` is parsed
- [x] `tool_execution_start` does not duplicate an already-shown line (id match); non-streaming fallback still emits the full line
- [x] Consecutive tool calls each get their own block (no merging)
- [x] Tests updated/added; `npx vitest run` + `tsc --noEmit` pass; README updated

### Next
Implement builder + executor wiring, then render tweak, then tests.

### Notes
- SDK (pi-ai ≥ 0.70): `toolcall_start/delta/end` assistant-message events;
  `partial.content[contentIndex]` is the `toolCall` block with `arguments`
  re-parsed incrementally (`parseStreamingJson`) on every delta — no manual
  JSON buffering needed. Both openai-completions and anthropic follow this.
- Edit tool args: `{ path, edits }` — `path` first, so it surfaces early.
- `tool_execution_start` fires only after the full assistant message has
  streamed, so every streamed id is known by then; match by `toolCallId`.
- Tool lines always open a new block: previously consecutive toolStart
  chunks merged into one line (existing bug, fixed here).
## Outcome (completed 2026-12-18)
- `src/executor.ts`: `TranscriptBuilder` gained `toolCallBegin`/`toolCallDetail`
  and the `openToolLine` helper (tool lines are always their own block —
  fixes consecutive tool calls merging into one line). Event wiring consumes
  `toolcall_start/delta/end`: line opens at `toolcall_start`, command/path
  appended from the SDK's incrementally re-parsed `arguments` on each delta,
  safety net at `toolcall_end` (also recovers when `toolcall_start` has no
  name). `tool_execution_start` skips ids registered at `toolcall_end`
  (non-streaming fallback still emits the full line).
- `src/render.ts`: tool output no longer coloured; only the trailing ✗
  (red) is. Tag-only tool-title colouring was already in place.
- Tests: builder unit tests, `toolDetailFor` tests, new
  `test/executor-streaming.test.ts` (mocked SDK, scripted events) covering
  streaming, safety net, fallback, name-less start, consecutive calls.
  186 tests pass; `tsc --noEmit` clean.
