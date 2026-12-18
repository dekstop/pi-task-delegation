# Research: Pi TUI tool-call rendering (for live child-agent transcript in pi-task-delegation)

Status: COMPLETE (2026-12-18). Package: @mariozechner/pi-coding-agent v0.70.2, root dist/index.js.
All paths relative to `node_modules/@mariozechner/pi-coding-agent/dist/`.

## A. renderCall per tool (colour inventory)

Theme keys used (exact strings in fg()/bg() calls):
`toolTitle`, `toolOutput`, `accent`, `muted`, `warning`, `error`, `dim` (via keyHint),
plus background keys `toolPendingBg`, `toolSuccessBg`, `toolErrorBg`, and diff keys
`toolDiffAdded`, `toolDiffRemoved`, `toolDiffContext` (plus `theme.inverse()` for word-diff).
All are declared in modes/interactive/theme/theme.js ColorValueSchema.

### bash (core/tools/bash.js)
- renderCall → `formatBashCall(args)`:
  - `theme.fg("toolTitle", theme.bold(\`$ ${commandDisplay}\`))` — command text, bold, toolTitle colour, `$ ` prefix.
  - timeout: `theme.fg("muted", \` (timeout ${timeout}s)\`)`.
  - empty command: `theme.fg("toolOutput", "...")`; invalid arg: `invalidArgText` = `theme.fg("error", "[invalid arg]")` (render-utils.js).
  - Returns `context.lastComponent ?? new Text("", 0, 0)` with setText (component reuse across partial arg updates).
  - Timing bookkeeping in `context.state.startedAt/endedAt` keyed off `context.executionStarted`.
- renderResult → BashResultRenderComponent (Container):
  - each output line: `theme.fg("toolOutput", line)`;
  - collapsed preview = last `BASH_PREVIEW_LINES = 5` visual lines (visual-truncate.js); skip hint `theme.fg("muted", ...)` + `keyHint("app.tools.expand", "to expand")` (dim key + muted description);
  - truncation/full-output path: `theme.fg("warning", \`[${warnings}]\`)`;
  - timing: `theme.fg("muted", \`${label} ${duration}\`)`, label "Elapsed" if `options.isPartial` else "Took";
  - while partial, a **1s setInterval** calls `context.invalidate()`; cleared when result is final or isError.
- GOTCHA: bash ignores the `theme` argument and uses the module-level singleton `theme` (a Proxy reading globalThis; throws "Theme not initialized" if initTheme() never ran). Same in keybinding-hints.js and diff.js.

### read (core/tools/read.js)
- renderCall: `theme.fg("toolTitle", theme.bold("read"))` + path `theme.fg("accent", path)` (home shortened to `~` via shortenPath); offset/limit suffix `theme.fg("warning", \`:start-end\`)`; empty path `toolOutput "..."`, invalid `error "[invalid arg]"`.
- renderResult: text via `getTextOutput(result, showImages)`; if path has a language → `highlightCode` (syntax colours), else each line `theme.fg("toolOutput", line)`; collapsed to 10 lines unless `options.expanded`; overflow `theme.fg("muted", \\n... (N more lines,` + keyHint); truncation notices `theme.fg("warning", "[Truncated: ...]")`.
- GOTCHA: renderResult reads **`context.args`** (not its first param) to detect language.

### edit (core/tools/edit.js) — renderShell: "self"
- renderCall builds its own framed component: `Box(1, 1, bgFn)` (padding 1,1) where bgFn =
  `theme.bg("toolPendingBg")` while streaming/pending, `theme.bg("toolSuccessBg")` once a preview exists, `theme.bg("toolErrorBg")` on error (getEditHeaderBg).
  - Header line: `theme.fg("toolTitle", theme.bold("edit"))` + accent path (same pattern as read).
  - Async **diff preview**: when `context.argsComplete`, `computeEditsDiff(path, edits, context.cwd)` reads the file from disk and computes the diff without applying it; body rendered by `renderDiff(diff)` (see below) or `theme.fg("error", previewError)`; `Spacer(1)` between header and body. Calls `context.invalidate()` when the async preview lands.
- renderResult: mostly silent — only renders when the final `result.details.diff` differs from the already-shown preview diff, or on error: `theme.fg("error", errorText)` joined from text content; otherwise returns an empty Container. Uses `context.state.callComponent`, `context.isError`, `context.args`.

### write (core/tools/write.js)
- renderCall: `theme.fg("toolTitle", theme.bold("write"))` + accent path; content preview below: syntax-highlighted via `getLanguageFromPath`+`highlightCode` (incremental cache while streaming, full rebuild when `context.argsComplete`), else per-line `theme.fg("toolOutput", line)`; collapsed to 10 lines unless `context.expanded`; overflow `theme.fg("muted", ...)` + keyHint; invalid content `theme.fg("error", "[invalid content arg - expected string]")`. Uses `context.expanded`, `context.isPartial`, `context.argsComplete`.
- renderResult: error text only, `theme.fg("error", output)` (prefixed `\n`); success renders nothing (empty Container).

### diff colours (modes/interactive/components/diff.js, `renderDiff`)
- Diff line format from edit-diff.js `generateDiffString`: `+<lineNum> <content>` / `-<lineNum> <content>` / ` <lineNum> <content>`, 4 context lines, `...` for skipped runs, line numbers width-padded.
- Colours: added → `theme.fg("toolDiffAdded")`, removed → `theme.fg("toolDiffRemoved")`, context/unparseable → `theme.fg("toolDiffContext")`; single-remove+single-add pairs get word-level `theme.inverse()` on changed tokens.
- Uses the singleton theme, not the passed one.

## B. renderResult summary (output vs error)
- Output bodies: `toolOutput` (bash/read/write plain lines) or syntax highlight (read/write when language known) or diff colours (edit).
- Errors: `error`. Truncation warnings: `warning`. Hints/timing/overflow: `muted`.
- Truncation: bash/read truncate inside `execute` (truncate.js, DEFAULT_MAX_LINES/DEFAULT_MAX_BYTES) and pass `details.truncation`; renderers only display notices. Live preview: bash streams partial results via onUpdate → renderResult with `options.isPartial=true` shows "Elapsed" + tail-truncated output.

## C. Reusability verdict — YES, with caveats
1. **Session API (preferred)**: `AgentSession.getToolDefinition(name): ToolDefinition | undefined` (core/agent-session.d.ts:266) returns the full definition **including renderCall/renderResult**. This is exactly what the main TUI uses (interactive-mode.js:1254 `getRegisteredToolDefinition` → `session.getToolDefinition`).
2. **Root factories**: dist/index.d.ts:20 re-exports `createBashToolDefinition`, `createEditToolDefinition`, `createReadToolDefinition`, `createWriteToolDefinition` (+ find/grep/ls, `createLocalBashOperations`, truncate helpers). `createXToolDefinition(cwd)` returns the definition object directly — no session needed. `createXTool(...)` wrappers (root-exported via core/sdk.js) strip renderers (tool-definition-wrapper.js only keeps name/label/description/parameters/execute).
3. **NOT root-exported**: `createToolDefinition`, `createAllToolDefinitions`, `createAllTools` (only inside core/tools/index.js). package.json `exports` allows only "." and "./hooks", so deep imports are blocked under Node/jiti resolution — don't rely on them.
4. `ExtensionAPI.getAllTools(): ToolInfo[]` exists but `ToolInfo = Pick<ToolDefinition, "name"|"description"|"parameters">` — no renderers. Use session.getToolDefinition or the root factories instead.
5. Types exported from root: `ToolDefinition`, `ToolRenderResultOptions`, `ToolRenderContext` (via core/extensions), `Theme`, `initTheme`, `getThemeByName`, `highlightCode`, `getLanguageFromPath`, `renderDiff`, `ToolExecutionComponent`.

## D. TUI wrapper: ToolExecutionComponent (modes/interactive/components/tool-execution.js)
- `export class ToolExecutionComponent extends Container` (plain pi-tui Container) — **exported from the package root** (index.js:33), so reusable outside the main TUI.
- Constructor: `(toolName, toolCallId, args, options?: {showImages, imageWidthCells}, toolDefinition?, ui, cwd)`.
  - Internally always builds `builtInToolDefinition = createAllToolDefinitions(cwd)[toolName]`, so built-in renderers apply even if `toolDefinition` is undefined (extension-registered defs override built-ins).
  - `ui` is only used for `ui.requestRender()` on invalidate → a stub `{ requestRender() {} }` suffices.
- Styling around tool call+result (default shell): leading `Spacer(1)`; `contentBox = new Box(1, 1, bgFn)` i.e. 1-cell horizontal+vertical padding and a full background: `isPartial` → `theme.bg("toolPendingBg")`, settled error → `toolErrorBg`, success → `toolSuccessBg`. No borders. Tools with `renderShell: "self"` (edit) get a plain `Container` instead and paint their own bg box.
- Fallback without renderer: `theme.fg("toolTitle", theme.bold(toolName))` + JSON.stringify args + `toolOutput` result text.
- Component hides itself entirely when renderers produce no content and there are no images (`hideComponent`).
- Control API for a live preview: `updateArgs(args)`, `markExecutionStarted()`, `setArgsComplete()`, `updateResult(result, isPartial)`, `setExpanded(bool)`, `setShowImages(bool)`, `invalidate()`.
- It constructs the render context itself (getRenderContext) with all ToolRenderContext fields (types.d.ts:294): args, toolCallId, invalidate, lastComponent, state (fresh `{}` per row), cwd, executionStarted, argsComplete, isPartial, expanded, showImages, isError.

## E. Gotchas for synthetic/child contexts
1. **Global theme singleton**: bash.js renderCall/renderResult, keyHint, and renderDiff use the Proxy `theme` from theme.js (globalThis-backed), ignoring the passed `theme` arg. Throws if `initTheme()` never ran. Inside a Pi process it's initialized and shared — fine for child rendering, and it means child rows look identical to parent rows.
2. **context.state is mandatory** (bash: startedAt/endedAt/interval; edit: callComponent). Pass a fresh object per tool row; don't share between rows.
3. **lastComponent contract**: renderers mutate/reuse the previous component; ToolExecutionComponent tracks one per slot (call vs result). Reuse `context.lastComponent ?? new X()` when writing your own renderers.
4. **read/edit renderResult need `context.args`** — include args in any synthetic render context.
5. **edit.renderCall does real I/O**: async `computeEditsDiff` reads the file at `context.cwd` and calls `context.invalidate()`. Works with same-cwd child sessions; ensure invalidate actually re-renders.
6. **bash.renderResult leaks a 1s setInterval while `isPartial`** — always drive `updateResult(result, false)` at completion so the interval clears.
7. **keyHint** reads pi-tui's global keybindings (`getKeybindings()`) — hint text like "ctrl+… to expand" reflects parent keybindings; cosmetic only.
8. **write** needs `context.expanded`/`argsComplete`/`isPartial`; read/write highlighting needs `highlightCode`/`getLanguageFromPath` (root-exported) and the initialized theme module.
9. `getTextOutput` calls pi-tui `getCapabilities()` — fine in-process; image blocks render via pi-tui `Image` with `toolOutput`-coloured fallback (kitty-only PNG conversion path is in ToolExecutionComponent).
10. ToolExecutionComponent constructor calls `createAllToolDefinitions(cwd)` per instance (7 definition objects incl. execute closures; no side effects at construction) — cheap enough for a transcript of a few dozen rows.
11. Existing project code (src/render.ts) already implements its own pre-coloured transcript styling with injected `theme.fg`/`highlightCode`; the ToolExecutionComponent route would replace that with the stock look (including pending/success/error background boxes).

## Key file map
- core/tools/{bash,read,edit,write,edit-diff,render-utils,truncate,tool-definition-wrapper,index}.js
- modes/interactive/components/tool-execution.js (wrapper), diff.js (renderDiff), keybinding-hints.js, visual-truncate.js
- core/extensions/types.d.ts: ToolRenderContext (l.294), ToolDefinition + renderCall/renderResult signatures (l.337-353), ToolInfo (l.1012)
- core/agent-session.d.ts:266 getToolDefinition; root index.js:20/23/33/35 exports.