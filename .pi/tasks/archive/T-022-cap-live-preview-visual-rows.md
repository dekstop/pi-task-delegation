# T-022 — Cap the live preview at N visual rows (drop high-water padding)

## Problem

Two related display issues in the delegate output area:

1. `collapsePreview` tails 10 *logical* lines, but `PreviewText` wraps them
   at render width — so the preview can be 30+ visual rows tall, and its
   height oscillates as the tail window slides (shorter lines reduce the
   wrapped height).
2. The T-020 high-water workaround (never render shorter than the tallest
   frame so far) pads those oscillations with blank lines *inside* the grey
   tool-output background — the "blank lines under the message tail" the
   user kept seeing.

## Design (user-approved, 2026-12-16)

- Cap the live preview by *visual* rows: wrap the tail window at the render
  width, keep the last N=10 wrapped rows, with the header (separator +
  "... (x earlier lines, ctrl+o to expand)") on top. Because the delegate
  transcript only grows and the cap is tail-anchored, the panel height
  climbs to the cap and then pins — monotonic, no mid-run shrink events.
- Remove the high-water mechanism entirely: with the cap it is a no-op, and
  it was the source of the blank padding lines.
- The collapsed final result (head mode) is untouched — first 10 logical
  lines, natural height. Shrinks at completion are acceptable: the session
  continues and the vertical space fills back in.
- Hint still counts hidden *logical* lines (stable across resizes); it can
  under-represent what is hidden when kept rows wrap past the cap —
  user-approved.
- Known trade-off: when the transcript has ≤10 logical lines but they wrap
  to >10 rows, the cap trims silently (no hint line, since hiddenLines=0).
  The hint appears once >10 logical lines exist.

## Changes

- src/preview.ts: `PreviewText` — header + body + optional visible-row
  cap; no high-water; natural-height renders.
- src/tool.ts: `tailLines()` pure helper + `PREVIEW_LIMIT_LINES`;
  collapsePreview tail branch refactored onto it (behaviour unchanged).
- src/index.ts: renderResult partial path builds the header and sets the
  cap; final path behaviour unchanged.
- Tests: preview.test.ts rewritten (cap, header, monotonic growth);
  tailLines tests added.

## Outcome

Implemented and committed (598f1c0). The user ran it and asked for a
follow-up making the visible line count configurable at user and project
level (T-025) — treated as validation of this work.

### Notes

- Residual mid-run shrink edge case: the "done" status blip (the executor
  emits "done" just before the final result). If it renders at all it is a
  one-frame shrink immediately superseded by the final result — covered by
  the "don't care about heights once the result lands" policy.