## T-020 — Stable-height delegate preview (fix TUI upward drift)

Delegate output wrapping caused the whole TUI to drift upward over time,
leaving blank lines at the bottom of the terminal. Fixed by rendering the
live preview at a high-water height during the run so no shrink events
reach the TUI mid-run.

## Investigation findings (verified)

- pi-tui's differential renderer treats `previousViewportTop` as a
  high-water ratchet (`Math.max`, tui.js ~L1033). Shrink frames clear the
  extra lines in place but never re-anchor content to the screen bottom;
  only a full re-render (width/height change, `setClearOnShrink`)
  recomputes it. `clearOnShrink` is OFF by default.
- Shrink events during a delegate run: (a) the 10-line tail window slides
  and shorter lines reduce wrapped height, (b) the final "done" status
  replaces the transcript, (c) the collapsed final result replaces a
  taller live preview.
- Simulations against real pi-tui (scratch scripts sim.mjs / sim-fix.mjs,
  not committed):
  sim.mjs — plain Text preview: every shrink left N blank lines below
  content, permanently; sim-fix.mjs — PreviewText preview: frame stays
  bottom-anchored (blanksBelow=0) through a 40-flush simulated run with
  a sliding tail window and mixed line lengths.
- Extensions have no API to force a full re-render (checked
  ExtensionUIContext), so the fix had to remove mid-run shrink events.
- Width IS available to renderers: components receive `render(width)`;
  pi-tui exports `wrapTextWithAnsi`/`visibleWidth`/`truncateToWidth`.
  `renderCall`/`renderResult` may return any Component.
- Interim user workaround: run pi with `PI_CLEAR_ON_SHRINK=1`.

## Decisions

- User clarification (2026-12-16): grow to high-water during the run —
  NOT pad to a fixed panel size; no artificial constant height.
- Completion shrink is acceptable and explicitly not handled: the final
  result renders at its natural height (fresh component instance), and
  the session continues so the vertical space fills back in.
- High-water resets when `render(width)` width changes (resize triggers
  a full re-render anyway, so resetting is safe and keeps panels tidy).
- Expanded (ctrl+o) Markdown stays variable-height (pre-existing
  behaviour; collapsing back can still cause a one-time jump).
- "done" status placeholder kept (height-neutral mid-run).
- Upstream pi-tui bug worth reporting → T-021.

## Outcome

- `src/preview.ts`: `PreviewText` component — wraps text at `render(width)`
  (tab-normalised, ANSI-safe, `truncateToWidth` safety net), renders at
  the high-water wrapped line count, top-aligned with blank padding.
- `src/index.ts` renderResult: reuses the instance via `lastComponent`
  only while `isPartial` (high-water carries through the run); starts a
  fresh instance for the final render (natural height).
- `test/preview.test.ts`: 10 tests — wrapping, empty/tab handling,
  high-water growth + padding, width reset, ANSI width safety, fixed-width
  monotonicity over a simulated live stream, natural-height final render.
- Validation: full suite 86/86 passing, `tsc --noEmit` clean,
  sim-fix.mjs end-to-end PASS (anchored through the run).
- README "Viewing delegate output" updated.

### Next

None — complete.