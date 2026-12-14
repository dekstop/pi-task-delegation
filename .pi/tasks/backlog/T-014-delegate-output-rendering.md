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
- [ ] Investigation: how built-in pi tools get syntax highlighting and the ctrl+o expand behaviour (docs/tui.md, extensions.md, and pi-coding-agent source)
- [ ] Final delegate result renders with syntax highlighting where applicable
- [ ] Long content (live transcript sections and/or final result) is truncated to a preview with an expand affordance
- [ ] Unit tests updated; README updated if user-visible behaviour changes
- [ ] `npx vitest run` passes

### Next
Delegate the pi TUI rendering investigation; design the change from findings.

### Notes
- `renderCall`/`renderResult` return pi-tui components; `onUpdate` currently
  sends plain text content for the live transcript.
- Built-in read/bash tools already implement long-output collapse — mirror their UX.