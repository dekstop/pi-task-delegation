## T-014 — Delegate output rendering: syntax highlighting & collapsible previews

The delegate's final result (`renderResult` in `src/index.ts`) renders as plain
`Text` with no syntax highlighting. The live transcript (child tool calls +
tool output streamed via `onStatus`/`onUpdate`) dumps everything verbatim, so
long tool output floods the TUI. Goal: highlighted final output, and long
content shown as a preview with an expand affordance (like pi's built-in
"ctrl+o to expand").

## Dependencies
- None (investigation informs design)

## Acceptance criteria
- [x] Investigation: how built-in pi tools get syntax highlighting and the ctrl+o expand behaviour (docs/tui.md, extensions.md, and pi-coding-agent source) — see `T-014-investigation.md`
- [x] Final delegate result renders with syntax highlighting where applicable
- [x] Long content (live transcript sections and/or final result) is truncated to a preview with an expand affordance
- [x] Unit tests updated; README updated if user-visible behaviour changes
- [x] `npx vitest run` passes

### Next
Verify collapse/expand UX on a long real delegate run (ctrl+o). Optional
follow-up: richer per-item live transcript (investigation §5b) instead of
cumulative plain text.

### Review fix (parent agent)
- `renderResult` now guards `context.lastComponent instanceof Text` before
  reuse: after an expanded final render the cached component is a `Markdown`,
  and collapsing with ctrl+o would otherwise call `setText` on it and crash.

### Notes / decisions (14 Dec 2026)
- Implemented exactly per design A–D:
  - `collapsePreview(text, { expanded, mode: "head"|"tail", limitLines?, hint? })`
    added to `src/tool.ts` — pure string logic, SDK-free, default `limitLines: 10`;
    returns `{ text, hiddenLines }`. Hint segment (", hint") omitted when no hint given.
  - `renderResult` in `src/index.ts` branches on `options.isPartial` (falling back
    to `context.isPartial`/`context.expanded`):
    - Partial → plain `Text` (reuses `context.lastComponent`), tail-collapsed to
      last 10 lines + `... (N earlier lines, <keyHint>)`; full text when expanded.
    - Final, not expanded → `Text`, head-collapsed to first 10 lines +
      `... (N more lines, <keyHint>)`; short/empty content passes through with no hint.
    - Final, expanded and non-empty → `new Markdown(SEPARATOR + content, 0, 0,
      getMarkdownTheme())` so fenced code is syntax highlighted.
  - `keyHint` and `getMarkdownTheme` verified exported from the `@mariozechner/pi-coding-agent`
    package root (dist/index.d.ts lines 23–24); `Markdown(text, paddingX, paddingY, theme)`
    signature verified in pi-tui. No API corrections needed vs the investigation.
- The `────────────────────` separator is kept in all branches (also prepended to the
  Markdown content in the expanded branch — U+2500 dashes are not a Markdown hr trigger).
- Tests: new `test/collapse.test.ts` (7 tests: head/tail counts, hint presence,
  no-op when fits, empty string, expanded passthrough, custom limit, hint omitted).
  `npx vitest run` → 46 passed. `npx tsc --noEmit` (package has a typecheck script)
  → clean.
- Not done (out of scope, per task instructions): executor.ts/scratch.ts untouched;
  the live transcript remains cumulative plain text via onUpdate (status lines);
  the richer per-item transcript from investigation §5b would be a follow-up.
- Completed 14 Dec 2026; parent review applied the instanceof fix above,
  re-ran tests (46 passed) and typecheck (clean).

### Notes (original)
- `renderCall`/`renderResult` return pi-tui components; `onUpdate` currently
  sends plain text content for the live transcript.
- Built-in read/bash tools already implement long-output collapse — mirror their UX.