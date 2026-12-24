## T-038 — Delegate title row once missing until expand/collapse (not reproducible)

User report (24 Dec): on a first delegate call the title row appeared to be
missing — only the instruction payload visible — and "the title just appeared"
after expanding and collapsing the delegate row (ctrl+o twice).

## Investigation findings (24 Dec, T-036/T-037 session)
- Simulated the full streaming render sequence (empty args → partial task →
  complete args → status → expand → collapse) against the real renderCall and
  a real theme: the title row (`Delegate [id]`, separator) is unconditional —
  it renders even with empty args. No extension code path produces a title-less
  row while the instruction shows.
- During streaming, args arrive incrementally (partial-json), so the title row
  can transiently render before the task/status are parsed — expected, but the
  title itself is present throughout.
- Plausible explanations: (a) a one-off pi-tui differential-renderer glitch —
  same family as T-021 (shrink re-anchor, high-water ratchet); expand/collapse
  forces a clean re-render, which matches the observed recovery; (b) the user
  was running a pre-T-035 build for the "first instance" (every version had a
  title row, so unlikely).
- Not actionable from the extension side. Keep for reference; if it recurs,
  ask for a screenshot, the Pi version, and whether it repeats on the same
  call — then consider a minimal repro against pi-tui and fold into T-021.

### Next
Nothing until a recurrence with more detail; do not start without evidence.