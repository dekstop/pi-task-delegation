# T-013: Custom status message parameter

Let the parent agent set a custom, human-readable status label shown during delegate execution.

## Dependencies
- None

## Design decision (2026-12-24) — Option A: persistent header row

Display the status in the `renderCall` header row (`Delegate: <status>`), which persists for the whole run. `renderCall` receives the tool args, so `status` is read from `args.status` at render time — no executor/`onStatus` changes needed for display.

**Rejected:** emitting the status as a one-shot message through the `onStatus` channel before "starting…". The live preview is a single scrolling channel capped to the last `currentPreviewLines` rows (T-010 design: "the transcript *is* the status line once it starts"), so an early status string would scroll off almost immediately.

Fallback: without `status`, the header keeps showing `Delegate: <task snippet>` as today.

## Acceptance criteria
- [x] `delegate({ task: "...", status: "Building project…" })` shows "Building project…" in the persistent header row for the whole run
- [x] Without `status`, behaviour is unchanged (task snippet in the header)
- [x] `delegate` tool schema, description and prompt guidelines document `status`
- [x] README documents the new parameter
- [x] `npx vitest run` and `npx tsc --noEmit` pass

### Next
Implement in src/tool.ts (param schema) and src/index.ts (renderCall + tool description); update README; validate; then archive.

### Notes
- renderCall currently builds `SEPARATOR + theme.fg("toolTitle", theme.bold(\`${label} [${id}]\`)) + ": " + task` (src/index.ts ~line 176-189); `task` is a truncated snippet of `args.task`. Apply similar truncation to `status` so the line stays bounded.
- No AGENTS.example.md exists in the repo (the original task referenced it); README.md is the doc target.
- T-017's gating precedent: gated backlog tasks must not be started without an explicit human request.

### Implemented (2026-12-24)
- `src/tool.ts`: added `status?: string` to `DelegateToolParams` (display-only) and a pure `truncateForHeader(text, maxLength = 60)` helper (trim + ellipsis cut).
- `src/index.ts`: `renderCall` uses `truncateForHeader(args.status)` as the header text when present, else the task snippet as before; `Delegate [id]` prefix unchanged. Added the `status` schema property, a prompt guideline, and passed `status` through in `execute` (runDelegateTask ignores it — display-only).
- `README.md`: usage intro mentions `status`; new "Custom status label" section.
- `test/tool.test.ts`: `truncateForHeader` unit tests + a run-with-status pass-through test.
- Validation: `npx tsc --noEmit` clean; `npx vitest run` 239/239 tests pass (19 files).
- Deviation: the spec referenced "existing task-snippet truncation", but `renderCall` had none (the raw task string is shown uncut today). Minimal choice: truncation applied to `status` only (60-char cap with ellipsis); task-snippet behaviour left untouched to keep "without status, behaviour unchanged" exact.