# T-035 — Two-tier delegate header: title + capped instruction preview

Since T-013 the delegate header shows the `status` label *instead of* the
task text, and the task instruction is not shown anywhere else (the live
preview only renders assistant messages). A human monitoring the TUI then
sees only the label. Requested redesign (2026-12-24):

- Title row (most prominent): `Delegate [id]` bold + optional `status`.
- Newline, then the task instruction as body text (less emphasis: dim).
- Body capped to the top N lines when collapsed, with an expand hint;
  N is a setting mirroring `delegate.previewLines` → `delegate.taskLines`.
- `context.expanded` (ctrl+o, row-level toggle shared with renderResult)
  shows the full instruction.

## Design decision

- Reuse `collapsePreview(text, { mode: "head", hint, limitLines })` from
  tool.ts for the body cap — same "top N lines + `... (N more lines, hint)`"
  shape as the collapsed final result.
- `hint` = `keyHint("app.tools.expand", "to expand")`; the whole body (hint
  included) is wrapped in `theme.fg("dim", …)` — keyHint's inner ANSI spans
  survive within their ranges, so the hint keeps its stock styling.
- No status → title row without a trailing colon (`Delegate [id]`).
- Empty task → title row only, no body.
- Status shown in full on the title row (human decision during design review:
  no truncation ellipsis) — `truncateForHeader` removed as dead code.
- Default `taskLines` = 5 (`TASK_PREVIEW_LINES` in tool.ts, mirroring
  `PREVIEW_LIMIT_LINES`); bounds 1–50, round/clamp like `previewLines`.

## Acceptance criteria
- [x] Collapsed delegate call: title row (label + id, bold; status after colon
      when set), instruction body dimmed below it.
- [x] Long instruction: top `taskLines` lines + `... (N more lines, … to
      expand)` hint; `ctrl+o`/expanded shows the full instruction.
- [x] `delegate.taskLines` setting: integer 1–50, default 5, project-over-user
      merge, invalid → default; picked up on the next run.
- [x] Empty task renders no body; no status renders no dangling colon.
- [x] README documents the new header layout and `taskLines`.
- [x] `npx tsc --noEmit` and `npx vitest run` pass (246/246, 20 files).

### Implemented (2026-12-24)
- `src/tool.ts`: added `TASK_PREVIEW_LINES = 5`; **removed `truncateForHeader`**
  — the human asked for no ellipsis in the title, so the status is now shown
  in full (helper became dead code; its tests removed from tool.test.ts).
- `src/config.ts`: `DelegateSettings.taskLines`; shared `resolveLineCount`
  helper (1–50, round/clamp, invalid → default) now used by both keys.
- `src/index.ts`: module-level `currentTaskLines` refreshed alongside
  `currentPreviewLines` in `refreshDelegateSettings`; `renderCall` rewritten
  to the two-tier layout (title row + dim `collapsePreview` body, head mode,
  `keyHint` expand hint, `context.expanded` gate); status schema description
  updated.
- `test/render-call.test.ts` (new): captures `registerTool` with a fake `pi`,
  real theme via `initTheme()`, asserts via `Text.render(width)` — title/
  status/colon rules, 5-line cap + hint, expanded full text, empty task,
  isolated labels. Note: `Text.render` wraps at the given width, so
  untruncated-status assertions need a wide render.
- `test/config.test.ts`: taskLines coverage; defaults now include taskLines.
- `README.md`: "Custom status label" section rewritten for the two-tier
  layout; Configuration documents `taskLines` (9,288 bytes — under the 10k cap).

### Next
None — complete.

### Notes
- `ToolRenderContext.expanded` is documented for both renderCall and
  renderResult (docs/extensions.md ~L2004); the stock read tool already
  switches renderCall output on `context.expanded` — same pattern.
- renderCall test harness: capture `registerTool` with a fake `pi`, real
  theme via `initTheme()` + the `Symbol.for("@mariozechner/pi-coding-agent:theme")`
  global, read output via `Text.render(80)` (pi-tui Text has no getter;
  render() returns the wrapped lines).
- T-030 (gated, upstream): the hint's closing `)` paints unstyled — known
  cosmetic issue, same as renderResult today; not in scope here.