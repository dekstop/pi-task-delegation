# T-024 — Render the transcript-path note below the result text

## Problem

`mapChildResultToText` appends the transcript log path (and the scratch
retention/cleanup lines) as trailing lines of the result text. The
collapsed final render uses `collapsePreview` head mode, so with long
delegate output the note lands beyond the previewed lines and is hidden —
exactly when the user most needs the log path.

## Design (options considered)

- Chosen: split the rendered text in `renderResult` — preview the main
  body, render the trailing metadata lines as a dim footer *below* the
  result text (`PreviewText` gains a footer region, never row-capped).
  The LLM-facing text is unchanged: the note stays in the model's context
  so the parent can `read` the full transcript.
- Rejected: structured `details` payload + footer — still needs stripping
  the note from the display body to avoid double display, and adds a
  payload path for no gain; the meta lines are generator-controlled, so a
  shared prefix constant makes parsing exact.
- Rejected: keep it inline and stop collapsing — loses the panel-size
  guarantee T-022 established.

## Acceptance criteria

- [x] Collapsed final render shows `[Delegate transcript: …]` (and the
      scratch/warning lines) below the previewed result text, for short
      and long outputs alike.
- [x] The meta lines are not part of the collapsed body preview (no
      duplication); the LLM text still contains them.
- [x] Footer is never trimmed by the row cap; expanded render unchanged.
- [x] Tests cover the splitter and footer rendering; suite green.

## Outcome

- src/tool.ts: meta-line prefixes are named constants used by both
  `mapChildResultToText` (generator) and the new `splitResultMeta`
  (strips the trailing meta run) — they stay in sync by construction.
- src/preview.ts: `PreviewText.setFooter()` — footer lines render below
  the body, wrapped, never row-capped.
- src/index.ts: collapsed final render splits content, previews the body
  (head mode, unchanged), renders metaLines as a dim (theme.fg("dim"))
  footer. Expanded Markdown render and the live partial path untouched.
- Tests: 5 splitter + 3 footer tests; 112 passed, typecheck clean.