# Theme & TUI background research (pi-task-delegation parity)

Source: node_modules/@mariozechner/pi-coding-agent/dist. Read-only, 2026-12-18.

## 1. Themes
JSON at `modes/interactive/theme/{dark,light}.json`, loaded by `theme/theme.js`. Both dark
AND light themes are built-in; `setTheme(name)` + file-watcher; custom themes from user
themes dir. Var values: `""` = terminal default (`\x1b[39m`/`\x1b[49m`); `#hex` → truecolor
or 256 via `detectColorMode()`; ints = 256 index.

Dark hex: toolTitle/text `""` (default fg); toolOutput #808080; accent #8abeb7; muted
#808080; **dim exists** — dedicated key #666666 (not fg manipulation); error #cc6666;
warning #ffff00; toolPendingBg #282832; toolSuccessBg #283228; toolErrorBg #3c2828;
toolDiffAdded #b5bd68; toolDiffRemoved #cc6666; toolDiffContext #808080; thinkingText
#808080. Root bg: TUI paints none — terminal default (HTML export pageBg #18181e as proxy).

Light hex: toolTitle/text `""`; toolOutput/muted/toolDiffContext #6c6c6c; dim #767676;
accent #5a8080; error #aa5555; warning #9a7326; toolPendingBg #e8e8f0; toolSuccessBg
#e8f0e8; toolErrorBg #f0e8e8; toolDiffAdded #588458; thinkingText #6c6c6c; pageBg #f8f8f8.

API: `fg(ThemeColor, text)` / `bg(ThemeBg, text)` accept **only theme keys** (unknown throws).
ThemeBg = selectedBg|userMessageBg|customMessageBg|toolPendingBg|toolSuccessBg|toolErrorBg.
Plus bold/italic/underline/inverse/strikethrough, getFgAnsi/getBgAnsi.

## 2. Background mechanism
`components/tool-execution.js`: tool row always sits in `Box(1,1,bgFn)` (contentBox), except
tools with `renderShell:"self"` (only built-in `edit`) using a bare Container.

```js
const bgFn = this.isPartial ? theme.bg("toolPendingBg", …)
  : this.result?.isError ? theme.bg("toolErrorBg", …) : theme.bg("toolSuccessBg", …);
```

- (a) Live/streaming output: toolPendingBg.
- (b) Finished: `interactive-mode.js:2277` calls `updateResult({...})` (isPartial defaults
  false) → box **keeps a background**, now toolSuccessBg/toolErrorBg. No revert to root bg.
- renderCall AND renderResult components are children of that box, so a custom preview from
  renderResult renders on the tinted bg while normal assistant text has none → terminal
  default. That explains the grey/coloured background discrepancy.
- Nothing else wraps renderResult; plain fallback = `theme.fg("toolOutput", output)` Text.

## 3. Non-tool parity
`components/assistant-message.js`: visible text = `new Markdown(text, 1, 0, markdownTheme)`
— "Assistant text messages with no background", no fg override. Thinking = Markdown with
`{ color: t => theme.fg("thinkingText", t), italic: true }` (#808080 dark / #6c6c6c light).
`user-message.js`: user msgs DO have a bg — `Box(1,1, theme.bg("userMessageBg"))` (#343541
dark / #e8e8e8 light).

## 4. Type surface
```ts
export interface ToolRenderResultOptions { expanded: boolean; isPartial: boolean; }
export interface ToolRenderContext<TState = any, TArgs = any> {
  args: TArgs; toolCallId: string; invalidate: () => void;
  lastComponent: Component | undefined; state: TState; cwd: string;
  executionStarted: boolean; argsComplete: boolean; isPartial: boolean;
  expanded: boolean; showImages: boolean; isError: boolean;
}
// ToolDefinition:
renderShell?: "default" | "self";
renderCall?: (args: Static<TParams>, theme: Theme, context: ToolRenderContext<TState, Static<TParams>>) => Component;
renderResult?: (result: AgentToolResult<TDetails>, options: ToolRenderResultOptions, theme: Theme, context: ToolRenderContext<TState, Static<TParams>>) => Component;
// ToolExecutionComponent extends Container:
constructor(toolName: string, toolCallId: string, args: any,
  options: ToolExecutionOptions | undefined, /* {showImages?, imageWidthCells?} */
  toolDefinition: ToolDefinition<any, any> | undefined, ui: TUI, cwd: string);
updateArgs(args); markExecutionStarted(); setArgsComplete(); setExpanded(b);
setShowImages(b); setImageWidthCells(n); invalidate(); render(width);
updateResult(result: {content: Array<{type:string;text?:string;data?:string;mimeType?:string}>;
  details?: any; isError: boolean}, isPartial?: boolean);
```
Other members private. Renderers re-run on every updateDisplay; reuse via context.lastComponent.

## 5. Contrast pairs (WCAG)
Dark — fg on toolPendingBg #282832 / toolSuccessBg #283228 / toolErrorBg #3c2828:
| fg | ratios | note |
|---|---|---|
| toolOutput #808080 | 3.69/3.37/3.48 | borderline (AA-normal 4.5) |
| dim #666666 | 2.54/2.32/2.40 | **low, flag** |
| accent #8abeb7 | 7.04/6.42/6.64 | ok |
| error #cc6666 | 3.93/3.59/3.71 | borderline; weak on errorBg |
| warning #ffff00 | 13.58/12.40/12.81 | ok |
| diffAdded #b5bd68 | 7.25/6.62/6.84 | ok |

Root bg (ref #18181e): gray 4.47, dim 3.08 (dim low even on root).
Light — on {pending/success/error}: toolOutput 4.31/4.52/4.35; dim 3.73/3.91/3.77; accent
3.56/3.74/3.60; warning 3.55/3.72/3.59; green 3.55/3.72/3.59 — 3.5–4.5 band (AA-large ok,
AA-normal borderline). On root #f8f8f8: 4.94/4.28/4.09/4.07/4.07.

Implication: parity means rendering the preview on root bg (no bg, like assistant text) or
accepting the tinted box; dim text on tool bg fails AA.