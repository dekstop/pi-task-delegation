## T-021 — Report pi-tui shrink re-anchor bug upstream

## Gating

Do not start this task without an explicit human request: it involves external communication (filing an issue against the upstream pi repository).

pi-tui's differential renderer leaves blank lines at the bottom of the
terminal when a rendered frame shrinks: `previousViewportTop` is a
high-water ratchet (`Math.max`), shrink frames clear extra lines in
place, and only a full re-render (width/height change or
`setClearOnShrink`) recomputes it. `clearOnShrink` is off by default.
Any oscillating-height UI (not just delegates) drifts upward until a
resize forces a full redraw.

Context and evidence: T-020 (this repo) — scratch simulation scripts
(sim.mjs shows drift with plain Text preview; sim-fix.mjs shows
anchoring with the high-water component; not committed).
Workaround: run Pi with `PI_CLEAR_ON_SHRINK=1`.

## Acceptance criteria
- [ ] Upstream issue filed against pi (earendil-works/pi) with the
      mechanism, repro, and the clearOnShrink interaction.
- [ ] Link the issue from this task file.

### Next

File the upstream issue (needs web access).

### Notes

- Candidate upstream fix directions: re-anchor the viewport on shrink
  (recompute viewportTop from the new buffer length), or render the
  bottom H lines on shrink without scrolling.