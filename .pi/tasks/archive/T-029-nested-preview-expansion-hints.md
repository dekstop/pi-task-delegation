## T-029 — Nested preview: propagate expansion, neutralise dead ctrl+o hints

In the delegate live preview, nested tool results rendered by the stock
renderers carry the stock truncation hint `... (N more lines, ctrl+o to
expand)`. Inside the preview that keybinding is a dead end (ctrl+o expands
the delegate's own result, not the nested call), and the nested renderers
are hardcoded to `expanded: false` — so even an expanded delegate keeps
nested results truncated with the dead hint.

Related upstream bug (separate report, see T-030): the hint's trailing `)`
is built outside the muted colour wrap in pi's read/write/grep/ls/bash
renderers, so it paints in the default foreground.

## Subtasks
All three landed in one pass (single small change set, no separate files):
- T-029.1 Propagate delegate `expanded` state into nested renderers — done
- T-029.2 Neutralise expand/collapse hints in nested preview lines — done
- T-029.3 Tests — done

## Acceptance criteria
- [x] Collapsed delegate: nested read/write results show the stock preview,
      with the hint rewritten to a neutral muted note (no keybinding offered).
- [x] Collapsed delegate: nested bash status lines drop the "(ctrl+o to
      expand)" part, keeping a neutral note.
- [x] Expanded delegate: nested renderers receive `expanded: true` — full
      content, no truncation hints (bash "(ctrl+o to collapse)" stripped).
- [x] Render cache keyed by (version, width, expanded).
- [x] Tests cover hint rewriting (read/write + bash patterns) and expanded
      propagation; full suite passes (220 tests, 17 files).

### Outcome (implemented 2026-12-18)

- `src/tool-preview.ts`: `renderToolCallLines`/`buildLiveSegments` take an
  `expanded` flag, forwarded to both the renderCall ctx and the
  renderResult options. New `neutraliseHints()` post-processes rendered
  call/result lines: collapsed rewrites the read/write own-line hint and
  the bash status fragment to a muted `... (N more lines — preview only)`
  note; expanded strips bash's `(ctrl+o to collapse)`. Pattern-gated (must
  contain "more lines" + "to expand"/"to collapse"), so content lines are
  untouched. Bash fragment regex tolerates the ANSI reset between the
  count and the paren.
- `src/index.ts`: `setToolSegmentProvider` takes `expanded`; renderCache
  keyed by (version, width, expanded).
- `test/tool-preview.test.ts`: +6 tests (expanded propagation, read/write
  hint rewrite, bash fragment rewrite keeping other status parts, bash
  collapse-hint strip, real-renderer long read collapsed/expanded).
- README: viewing-delegate-output section documents the neutral note and
  the expansion propagation.
- Follow-up filed as T-030 (upstream unstyled close bracket).

### Notes
- Stock hint shapes (pi dist): read/write/grep/ls emit their own line
  `... (N more lines,` + key hint + unstyled `)`; bash emits
  `... N more lines (ctrl+o to expand)` (and `(ctrl+o to collapse)` when
  expanded) inside a status line that may hold other parts.
- Colours in the preview match main Pi (same renderers/theme); the
  muted-vs-bright difference users see is stock Pi behaviour keyed on file
  extension (known-language files render un-muted), not an extension bug.
- `renderToolCallLines`/`buildLiveSegments` in src/tool-preview.ts are the
  only render path; `ctxBase.expanded` and the renderResult `options.expanded`
  are both currently hardcoded false.

### Unknowns
- (none)