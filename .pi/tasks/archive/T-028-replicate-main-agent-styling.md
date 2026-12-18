## T-028 — Replicate the main agent's tool-call styling in the delegate preview

Aim: the delegate live transcript should visually match the main agent's
session view as closely as possible — reusing Pi's core rendering where
possible rather than hand-rolling look-alike styles. The one accepted
difference: the delegate preview lives inside the delegate tool's tinted
box (grey in dark theme).

Evidence: `.pi/research-tool-rendering.md` (tool renderers, reusability)
and `.pi/research-theme-backgrounds.md` (theme colours, backgrounds,
types, contrast pairs). Pi v0.70.2.

## Review — current differences

| Element | Main agent (stock) | Delegate preview (current) |
|---|---|---|
| Container | Each tool call in `ToolExecutionComponent`: `Box(1,1,bg)` — `toolPendingBg` while streaming, `toolSuccessBg`/`toolErrorBg` when done; edit opts out (`renderShell:"self"`, own box) | One shared box: the delegate tool's own pending-bg box; preview content plain inside |
| Tool header | bash: `fg("toolTitle", bold("$ "+cmd))`, timeout `muted`; read/edit/write: bold `toolTitle` name + path in `accent` | `→ [tool]` in `toolTitle`, command/path unstyled |
| Tool output | Each line `fg("toolOutput")`; bash: collapse to last 5 + `muted` hint, `warning` truncation, `muted` timing + keyHint; read: syntax-highlighted; errors `error` | Unstyled (T-027 stripped it), ✗ red marker |
| edit | Async diff preview from disk: `toolDiffAdded/Removed/Context` + word-level `inverse()` | Nothing |
| Thinking | `fg("thinkingText")` (#808080) italic, on root bg | `dim` (#666), on grey box |
| Assistant text | Plain `Markdown`, no fg/bg | Default + fenced-code highlighting (close) |

Key facts from research:

- **Reuse surface (root exports of @mariozechner/pi-coding-agent)**:
  `createBashToolDefinition`, `createReadToolDefinition`, `createEditToolDefinition`,
  `createWriteToolDefinition(cwd)`, `ToolExecutionComponent`, types
  `ToolDefinition`/`ToolRenderContext`/`ToolRenderResultOptions`/`Theme`,
  `renderDiff`, `highlightCode`. The child session only exposes read/bash/
  edit/write — exactly the four factories.
- The main TUI renders with `session.getToolDefinition(name)` +
  `ToolExecutionComponent` (interactive-mode.js:1254) — same code path.
- Renderers read the **global theme proxy** (theme arg ignored in parts):
  reuse is automatically dark/light/custom-theme correct; `fg()`/`bg()`
  only accept theme keys (unknown keys throw) — so "stick to theme
  colours" is guaranteed by reuse.
- **Grey background**: pi wraps every running tool call+result in the
  tinted box; nothing else wraps a `renderResult`. Our preview inherits
  the delegate's box — hence grey. Main-session content sits on the
  terminal-default bg.
- **Gotchas**: `context.state` mandatory, fresh per row (bash timing,
  edit callComponent); bash partial mode leaks a 1s interval unless
  finalised (`updateResult(result, false)` / completion event);
  `edit.renderCall` does real file I/O against `context.cwd` + async
  `invalidate()`; read/edit `renderResult` need `context.args`;
  `render(width)` is width-dependent (segment caches must key on width);
  keyHint reflects parent keybindings (cosmetic).

## Contrast audit (grey-clash check)

Dark theme, text on `toolPendingBg` #282832 (success/error tints similar):

| Colour | Hex | Ratio on grey | Verdict |
|---|---|---|---|
| dim (current thinking, footer) | #666666 | 2.32–2.54 | **Worse than stock** — replace |
| thinkingText (stock thinking) | #808080 | 3.37–3.69 | Use this; below AA but stock-identical |
| toolOutput/muted | #808080 | 3.37–3.69 | Stock choice (pi's own tool output on its tinted box) — keep, flagged |
| accent | #8abeb7 | 6.4+ | Fine |
| warning | #ffff00 | 13.6 | Fine |
| error | #cc6666 | ~4+ | Fine |

Light theme sits uniformly in the 3.5–4.5 band — acceptable.

**Verdict**: reusing the stock renderers puts stock colours on the stock
background — no worse than the main agent by construction. The only
current offender is our `dim` (thinking + result footer): switch to
`thinkingText`/`muted`. No hardcoded colours are needed anywhere — all
elements map to theme keys. (Flag: nothing requires off-theme colour;
if a future element can't, flag before hardcoding.)

## Plan

Approach: **line-level reuse** — keep the proven preview pipeline
(PreviewText: tail cap, wrap/segment caches, monotonic height; see
T-020..T-022) but generate tool-call/output lines by invoking the real
tool renderers and capturing their rendered lines as pre-coloured
segments (`PreviewText.setSegments` already takes ANSI strings).
`ToolExecutionComponent` (full box/timing parity, nested-box look) is an
optional later upgrade; hand-rolled look-alike colours are rejected (drift).

- **T-028.0 Spike (de-risk)**: call `createBashToolDefinition().renderCall`
  directly with a synthetic `ToolRenderContext`; verify rendered lines at
  several widths, per-flush cost, interval hygiene, and what `renderResult`
  needs for partial results. Abort/adjust the plan if blockers appear.
  *(Decisions 1–3 apply: stock renderers untouched.)*
- **T-028.1 Tool headers via real renderers**: replace render.ts
  toolStart styling with renderer output (bold `$ cmd`, accent paths).
  Needs per-call render state (synthesised from executor events) and
  width-keyed caching. Flat transcript log stays plain text.
- **T-028.2 Tool output via renderResult**: partial results from
  `tool_execution_update` → `renderResult(..., {isPartial: true})`;
  restores toolOutput-coloured output with stock collapse/timing; errors
  via `isError` (replaces/absorbs the ✗ marker).
- **T-028.3 Non-tool parity + contrast fixes**: thinking → `thinkingText`;
  footer `dim` → `muted`; consider Markdown rendering for text blocks.
- **T-028.4 (optional) edit diffs / full component stack**: edit diff
  colours via the stock renderer (no isolated-scope special handling —
  Decision 3) and/or nesting real `ToolExecutionComponent`s (Decision 1:
  edit keeps its own box).

Each phase: tests (mock-SDK pattern of test/executor-streaming.test.ts +
render tests), README update, commit. T-027's stripping is superseded by
T-028.1/2 (colours return via the renderers, not hand-picked).

## Decisions (resolved 2026-12-18)
1. **edit's own tinted box: keep.** General principle: don't alter tool
   output/renderer behaviour where we can — reuse stock rendering as-is.
2. **The two caps compose; no conflict.** Bash's stock last-5-lines
   collapse is tool-level (inside its block); our 10-visual-row tail cap
   is panel-level (over the whole transcript). Bash keeps its 5 within
   our window. Keep both, untouched.
3. **Isolated-scope edit diffs: no special handling.** If the scratch dir
   is gone at render time, the renderer's error path is acceptable; don't
   add workarounds unless a hard need appears.

## Outcome (2026-12-18) — COMPLETE
Implemented per `.pi/specs/T-028-renderer-reuse.md` in three steps:
- T-028.1: width-aware segment provider on PreviewText (renderers bake width
  into output; provider cached by model version + width).
- T-028.2: executor render model — `RenderModelBuilder` + `onRenderModel`
  snapshots on the same coalesced flush; flat log untouched.
- T-028.3: `src/tool-preview.ts` invokes the ACTUAL stock renderers
  (createBashToolDefinition etc. → renderCall/renderResult) — bare coloured
  lines, no box-in-box chrome; edit keeps its own box (renderer draws it);
  bash 1s interval cleared on completion + run end; thinking →
  `thinkingText`, footer → `muted`.
T-028.4 (optional, nesting real ToolExecutionComponents) stays rejected by
Decision 1; edit diffs are covered by edit's own renderer. Not verified:
in-TUI smoke test (manual). Subtasks archived with this task.