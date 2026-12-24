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