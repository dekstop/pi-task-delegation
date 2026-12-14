# T-014 Investigation — Rich tool output rendering in Pi extensions

Date: 14 Dec 2026. Read-only investigation; no code changes.

Reference installation (read-only):
`/home/mongo.guest/.nvm/versions/node/v24.24.0/lib/node_modules/@mariozechner/pi-coding-agent` (call it `$PI` below;
`$TUI` = `$PI/node_modules/@mariozechner/pi-tui`).

Everything asked is documented and implemented in the installed Pi — no guessing needed.
Key caveat up front: **there is no Collapsible/Expandable component in pi-tui.** Collapse/expand is a
*global* ctrl+o toggle whose behaviour each tool's own `renderResult` implements.

---

## 1. Long-output collapse and "ctrl+o to expand"

### The toggle mechanism (global, not per-row)

- Keybinding: `app.tools.expand` → default `ctrl+o`, "Toggle tool output"
  (`$PI/dist/core/keybindings.js:27`).
- `InteractiveMode` binds it (`$PI/dist/modes/interactive/interactive-mode.js:1902`) to
  `toggleToolOutputExpansion()` (`:2803`) → `setToolsExpanded()` (`:2806`), which flips a single
  `this.toolOutputExpanded` flag and calls `component.setExpanded(expanded)` on **every** expandable
  child of the chat container. So ctrl+o expands *all* tool rows at once; there is no per-row
  expand state. A `ToolExecutionComponent` is "expandable" if it has a `setExpanded()` method
  (`isExpandable`, `interactive-mode.js:62`).
- `ToolExecutionComponent` (`$PI/dist/modes/interactive/components/tool-execution.js`) stores
  `expanded`, exposes `setExpanded()`, and passes it to renderers in two places:
  `renderResult(result, { expanded, isPartial }, theme, context)` (options) and
  `context.expanded` (see §3).

### How built-ins render the collapsed state (in their own renderResult)

There is no shared collapsible component — each tool truncates in its renderer and appends a hint:

- **read** (`$PI/dist/core/tools/read.js`, `formatReadResult` ~lines 100–125): when not expanded,
  shows only the first 10 highlighted lines, then
  `... (N more lines, ${keyHint("app.tools.expand", "to expand")})`.
- **bash** (`$PI/dist/core/tools/bash.js:100–165`): collapsed shows only the **last 5 visual lines**
  (`truncateToVisualLines(styledOutput, 5, width)` from `visual-truncate.js`) inside a custom inline
  `Component` (a plain object with `render(width)`/`invalidate()`) that caches the preview; hint is
  `... (N earlier lines, ctrl+o to expand)`. Note: bash does *not* syntax-highlight output.
- **grep/find/ls/write** use the same `keyHint("app.tools.expand", "to expand")` pattern
  (`grep.js:54`, `find.js:54`, `ls.js:41`, `write.js:114`).

### Hint helpers (public API)

`keyHint(keybinding, description)`, `keyText(keybinding)`, `rawKeyHint(key, description)` are
**exported from the package root** `@mariozechner/pi-coding-agent`
(`$PI/dist/index.d.ts:23`; implemented in
`$PI/dist/modes/interactive/components/keybinding-hints.js`). `keyHint` renders the configured key
in `dim` + description in `muted`, so the hint respects user keybinding overrides. Docs:
`$PI/docs/extensions.md` ~lines 2055–2075 ("Keybinding Hints").

---

## 2. Syntax highlighting facilities

### pi-tui

pi-tui has **no built-in syntax highlighter**. The relevant hook is on the `Markdown` component:
`MarkdownTheme.highlightCode?: (code: string, lang?: string) => string[]`
(`$TUI/dist/components/markdown.d.ts`) — used for fenced code blocks; without it, code blocks get
plain `codeBlock` styling. pi-tui also exports `TruncatedText` (single-line viewport truncation only,
not syntax-aware) and utility `truncateToWidth`, `wrapTextWithAnsi` (`$TUI/dist/index.d.ts`).

### pi-coding-agent (public exports)

`$PI/dist/index.d.ts:24` exports from the package root:
- `highlightCode(code, lang): string[]` — theme-aware highlighting via `cli-highlight`
  (highlight.js under the hood, `$PI/node_modules/cli-highlight`). Implementation:
  `$PI/dist/modes/interactive/theme/theme.js:818`. Token classes map to theme colours
  (`syntaxKeyword`, `syntaxString`, `syntaxComment`, `syntaxVariable`, `syntaxOperator`,
  `syntaxPunctuation`, … via `buildCliHighlightTheme`, theme.js ~lines 780–812). If `lang` is
  missing/unsupported it falls back to `theme.fg("mdCodeBlock", line)` per line (auto-detection is
  deliberately disabled).
- `getLanguageFromPath(path)` — extension→language map (theme.js:842).
- `getMarkdownTheme(): MarkdownTheme` — full `MarkdownTheme` including a working `highlightCode`
  (theme.js:908).

### How built-ins use it

- **read**: `getLanguageFromPath(path)` → `highlightCode(replaceTabs(output), lang)` → join lines
  (read.js ~105–112). Highlighted lines are added without extra `toolOutput` colouring.
- **Markdown rendering of assistant messages** uses `getMarkdownTheme()` so fenced code in replies
  is highlighted (pattern documented in `$PI/docs/tui.md:425–433`).
- **bash**: no highlighting.

---

## 3. What renderCall/renderResult may return; state between renders

Types: `$PI/dist/core/extensions/types.d.ts:354–358`:

```ts
renderCall?:   (args, theme, context: ToolRenderContext<TState, TArgs>) => Component;
renderResult?: (result, options: ToolRenderResultOptions, theme, context) => Component;
// ToolRenderResultOptions = { expanded: boolean; isPartial: boolean }   (types.d.ts:292)
```

- **Return value: any pi-tui `Component`** — `Text`, `Markdown`, `Box`, `Container`, `Spacer`, or a
  hand-rolled `{ render(width): string[]; invalidate(): void }` object. Not just `Text`.
- `renderShell: "default" | "self"` (`types.d.ts` ToolDefinition): default wraps output in a padded
  background `Box`; `"self"` = you frame everything yourself
  (extensions.md ~lines 1979–1990).
- **ToolRenderContext** (`types.d.ts:299–327`) fields: `args`, `toolCallId`, `invalidate()` (rerender
  this row), `lastComponent` (component you returned for this slot last time), `state`
  (**shared row-local state object**, same object across renderCall/renderResult and all rerenders;
  initialised once in the `ToolExecutionComponent` constructor as `rendererState = {}`),
  `cwd`, `executionStarted`, `argsComplete`, `isPartial`, `expanded`, `showImages`, `isError`.
- **State persistence patterns** (both documented in extensions.md ~lines 2001–2010 and used by
  built-ins):
  1. Reuse `context.lastComponent`: mutate and return the same instance (e.g. the `Text` setText
     pattern in extensions.md; bash's `BashResultRenderComponent` is a stateful `Container` subclass
     carrying a `state` cache — bash.js:104–110).
  2. Keep data in `context.state` (a plain object owned by the row).
  The renderer is **re-invoked on every rerender** and `ToolExecutionComponent.updateDisplay()`
  clears the render container and re-adds the returned component each time — so returning a *fresh*
  component each render is legal but loses cached work; returning the cached one is preferred for
  expensive renders (highlighting, wrapping).
- Fallbacks if a renderer throws/omitted: call → bold tool name; result → raw text of `content`
  (tool-execution.js `createCallFallback`/`createResultFallback`).

---

## 4. Streaming updates (onUpdate) in the TUI

Flow: tool calls `onUpdate({ content, details })` → pi-agent-core agent loop emits
`tool_execution_update` with `partialResult` verbatim
(`$PI/node_modules/@mariozechner/pi-agent-core/dist/agent-loop.js:375–381`) →
`InteractiveMode` `case "tool_execution_update"` →
`component.updateResult({ ...partialResult, isError: false }, true)` →
`updateDisplay()` → **`renderContainer.clear()` and re-invoke `renderResult` with
`isPartial: true`** (tool-execution.js `updateResult`/`updateDisplay`).

- **Replacement, not append.** Each onUpdate fully replaces the result slot; the renderer rebuilds
  it. The partial `content`/`details` you sent is all the renderer sees — the TUI keeps no history
  of previous updates. So a "live transcript" must be sent **cumulatively** (as the subagent example
  does — see below) or the tool must keep its own buffer.
- **No built-in truncation/preview for streamed output.** Truncation and throttling are the tool's
  responsibility. The bash tool throttles onUpdate to 100 ms (`BASH_UPDATE_THROTTLE_MS`,
  bash.js:101) and sends `OutputAccumulator.snapshot()` — tail-only, with overflow persisted to a
  temp file (bash.js:200–230).
- **Extensions fully influence this**: they own `onUpdate` cadence/content and see
  `isPartial`/`expanded` in `renderResult`. There is no extension hook to change
  `ToolExecutionComponent`'s update handling itself.
- The `examples/extensions/subagent/index.ts` example is the closest prior art for our use case:
  it streams cumulative `details` (finished results + current streaming one) via `onUpdate`
  (:510–521, :585–590) and in `renderResult` (:716+) builds a `Container` with a `Text` header, a
  truncated item list (`COLLAPSED_ITEM_COUNT = 10`, showing the **last** 10 items with
  "... N earlier items"), and — when `expanded` — a full `Markdown` render of the final output with
  `getMarkdownTheme()` (:723, :775). Collapsed hint is literally `(Ctrl+O to expand)` (:792).
  It uses plain `Text` for transcript items (3-line previews per item when collapsed, :735).

---

## 5. Recommended design for the delegate tool

### (a) Final result — `renderResult` when `!isPartial`

- If the delegate's final output is prose/markdown: `new Markdown(text, 0, 0, getMarkdownTheme())`
  — fenced code blocks are then syntax-highlighted for free.
- If it is raw code/log: `highlightCode(replaceTabs(text), getLanguageFromPath-ish lang)` or plain
  `theme.fg("toolOutput", …)` lines, mirroring read.js.
- Apply read-style collapse even to the final result: when `!expanded`, show the first (or last)
  N lines + `... (N more lines, ${keyHint("app.tools.expand", "to expand")})`. Ctrl+o then works
  uniformly with the rest of the TUI, and you don't fight the global toggle.
- Keep padding `(0, 0)`; the default `Box` shell already pads (extensions.md Best Practices).

### (b) Live transcript — streaming via onUpdate + renderResult(isPartial)

Model it on the subagent example plus bash's preview component:

1. **Tool side**: keep an in-tool buffer of transcript items (child tool calls + tool outputs).
   Throttle `onUpdate` to ~100 ms and send a **cumulative snapshot**: recent N items in `content`
   (pre-truncated head/tail per item, bash-style — never the unbounded log) and the full structured
   transcript in `details` (e.g. `details.items`, capped or truncated head-ward if huge).
2. **Renderer side**: build one stateful container and reuse it via `context.lastComponent`
   (or stash the buffer/cache on `context.state`):
   - collapsed: last ~5–10 visual lines of the transcript (`truncateToVisualLines`, exported from
     the package root — index.d.ts:23) with `... (N earlier lines, ctrl+o to expand)` hint;
   - `expanded`: full transcript, with per-item previews (subagent does 3 lines per item);
   - code-looking tool output inside items: run through `highlightCode` and cache the highlighted
     lines on the component (highlighting is the expensive part; bash caches width/lines and
     invalidates on width change).
3. Expanded state needs no custom persistence: `expanded` arrives on every render via
   `options.expanded`/`context.expanded`; the ctrl+o toggle calls `setExpanded` → rerender →
   `renderResult` again. **Do not** keep your own expanded flag — it would desync from the global
   state and ctrl+o would appear to do nothing for collapsed-only-by-choice content.

### API limitations / gotchas to design around

- **Global expand toggle**: ctrl+o flips every tool row simultaneously; per-row expand affordances
  are not supported. Fine for us — use `keyHint("app.tools.expand", …)` so the hint text matches
  the user's actual keybinding.
- **Renderers are pure functions re-invoked per update**: any state must live on the returned
  component instance (`context.lastComponent`) or in `context.state`; there is no lifecycle hook
  between rerenders. `render(width)` must be side-effect-free apart from internal caching.
- **onUpdate is wholesale replacement**: cumulative snapshots only; no built-in throttling,
  truncation, or diffing — all ours.
- **Per-tool-call row state**: `context.state`/`lastComponent` live for one tool call (one
  `ToolExecutionComponent`), so transcript state naturally resets per delegate invocation. Nothing
  persists across sessions/reloads from these hooks.
- `renderShell: "self"` exists if the default pending/success/error background box interferes with
  a large stable transcript layout, but the default shell is usually what we want.

---

## pi-tui component inventory (relevant to us)

From `$TUI/dist/index.d.ts`: `Box`, `Container`, `Spacer`, `Text`, `Markdown` (+`MarkdownTheme`),
`TruncatedText`, `Image`, `Loader`, `SelectList`, `TUI`, and utils
`truncateToWidth`/`visibleWidth`/`wrapTextWithAnsi`. **No Collapsible/Expandable component exists.**
Syntax highlighting is injected via `MarkdownTheme.highlightCode`; the working implementation comes
from `@mariozechner/pi-coding-agent` root exports (`getMarkdownTheme`, `highlightCode`,
`getLanguageFromPath`, `keyHint`, `keyText`, `truncateToVisualLines`).