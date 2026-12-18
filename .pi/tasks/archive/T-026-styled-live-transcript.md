## T-026 — Styled live transcript: section breaks, colours, code highlighting

The live delegate preview rendered one flat, unstyled string: reasoning ran
into output text with no breaks, no per-section colours, and no code
highlighting. Also, on long transcripts the first render after expanding the
full preview was slow (whole-transcript re-wrap on every render).

## Outcome (implemented 2026-12-17)

- `executor.ts`: pure `TranscriptBuilder` — tracks typed blocks (thinking /
  text / toolStart / toolOutput); block transitions normalise to exactly one
  blank line in the flat string (fixes run-together sections in TUI and log);
  new `onTranscript(blocks)` hook alongside `onStatus`.
- `render.ts` (new): `buildStyledSegments(blocks, deps)` — pure, no SDK
  imports (theme painter + highlighter injected). dim=reasoning, toolTitle
  for `→ [tool]` tags, toolOutput for output, error for ✗, fenced code via
  `highlightCode` (unclosed mid-stream fences treated as code, as in pi's
  streaming markdown). Highlights degrade to plain text if the highlighter
  throws (e.g. theme not initialised). `SegmentCache` reuses styled segments
  for unchanged prefix blocks.
- `index.ts`: per-toolCallId `liveBlocks` store (parallel-safe), deleted when
  the run ends; partial renders use styled segments, raw status strings
  ("starting…"/"done") fall back to plain text.
- `preview.ts`: `setSegments()` + two-level caching — per-segment wrap cache
  (keyed by text+width, truncated at cache time) and a full-line render
  cache (content-identity keyed). Steady frames O(1); flushes only process
  the growing last block. Row cap unchanged (monotonic height, T-021).

Measured on a real 789KB transcript (283 blocks, ~20k rows): steady frame
0.00ms, flush (style+render) ~0.5ms, expand re-render 0.3–0.6ms (was tens of
ms per render). One-time cold cost ~150ms wrap + ~30ms style.

## Decisions

- Markdown component rejected for the live view: no row cap (height reflow
  would violate T-021), full re-parse per flush, no per-section styling.
  Kept for the expanded final result.
- ANSI not baked into the flat string (executor has no theme; log must stay
  plain): styling happens at render time from typed blocks.
- Section separators normalised in the builder (one blank line regardless of
  how the previous block ended) and mirrored in segments ("\n" prefix per
  segment after the first — segments wrap independently).

## Known limitations

- A single very large text block (e.g. one 10KB answer with ~150 code
  fences) is re-highlighted wholesale each flush (~11ms); typical blocks are
  sub-millisecond. Caching per fence inside a block was judged not worth it.
- Cached segments keep the theme they were styled with; a mid-run theme
  change applies from the next full rebuild.

## Acceptance criteria

- [x] Thinking and output sections separated by blank lines; tool sections
      no longer run into following text (verified against old logs in
      /tmp/pi-delegate-*.log, e.g. dh8kf had "…key files. → Let's start…").
- [x] Live preview colours: dim reasoning, highlighted `[tool]` tags,
      toolOutput-coloured output, red ✗ on tool errors, syntax-highlighted
      fenced code (incl. unclosed mid-stream).
- [x] Log file remains plain text with readable section breaks.
- [x] Completed blocks not re-wrapped/re-styled between flushes; row cap
      behaviour unchanged.
- [x] Tests pass: 168 tests, 14 files.

### Next

None — complete. Manual smoke in a live Pi session recommended before archiving.