## T-037 — Brighten the delegate instruction preview

User report: the task instruction under the delegate title row is `theme.fg("dim", …)` — dimGray (#666666 in the dark theme), darker than the live transcript's reasoning text (thinkingText = gray, #808080). Too hard to read; wants it "a bit more readable".

## Acceptance criteria
- [ ] Instruction preview no longer uses `dim`; at least as readable as the reasoning text.
- [ ] README and code comments updated (no stale "dimmed body text" claims).
- [ ] `npx vitest run` and `npx tsc --noEmit` pass.

### Next
Change the fg colour in renderCall, update docs/comments, run tests, commit.

### Notes
- Chosen approach: default text colour (no fg wrapper) — brightest, hierarchy still carried by the bold title row. Alternative if too bright: "toolOutput"/"muted" (gray, same as thinkingText).
- src/index.ts renderCall, the `content += "\n" + theme.fg("dim", preview.text)` line.
## Outcome (done)
- Instruction preview no longer uses `theme.fg("dim", …)`; it renders in the
  default text colour (brightest — the dimGray #666666 was darker than the
  live transcript's reasoning text, thinkingText gray #808080). The bold
  title row still carries the visual hierarchy.
- README ("dimmed body text" → "body text"), the renderCall comment, and the
  render-call test header comment updated.
- Validation: 247 tests pass, tsc --noEmit clean.
- If the default colour proves too bright in practice, the fallback is
  "toolOutput"/"muted" (gray — same level as reasoning text).
