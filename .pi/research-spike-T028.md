# Spike T-028.0: stock tool renderers outside the main TUI

Status: COMPLETE (2026-12-18). Scripts: /tmp/pi-spike-T028/ (throwaway). Pi v0.70.2.
VERDICT: **FEASIBLE.** No obstacles; requirements below.

## 1. Theme bootstrap — WORKS
`initTheme()` (root-exported; synchronous; default dark; `enableWatcher=false` → no file
watcher, no TUI needed) populates
`globalThis[Symbol.for("@mariozechner/pi-coding-agent:theme")]`.
- Renderers split: **bash ignores its `theme` arg** (module singleton proxy); **read/edit/write
  USE the passed arg** and throw on `undefined`.
- `theme` proxy / `getThemeByName` are NOT root-exported (doc claim wrong). Get the instance:
  `const theme = globalThis[Symbol.for("@mariozechner/pi-coding-agent:theme")]` — globalThis
  sharing is explicit design for cross-loader (jiti) use. Pass it as `theme` always.

## 2. bash — `createBashToolDefinition(cwd)`
- renderCall: `"$ cmd"` bold toolTitle + muted `(timeout Ns)`, width-padded, idempotent
  (byte-stable repeats). Sample (w=100):
  `"\u001b[39m$ echo hello world; ls -la\u001b[39m\u001b[38;2;128;128;128m (timeout 30s)\u001b[39m..."`.
- renderResult partial: collapse hint `... (3 earlier lines, to expand)`, last 5 lines, blank,
  `Elapsed Ns` muted. Timing needs `state.startedAt` — set by **renderCall** when
  `context.executionStarted` (or preset it). Final: full lines + `Took Ns`. Error: error text
  + timing.
- **Timer contract**: renderCall starts no timers. Partial renderResult (startedAt set) starts
  `state.interval = setInterval(() => context.invalidate(), 1000)` (verified firing). Next
  **non-partial** renderResult on the same `state` clears it, sets `endedAt`.
- **Leak**: a partial render never finalised on that state keeps the 1s interval forever
  (holds the event loop; no-op invalidate). Eviction cleanup: `clearInterval(state.interval)`.
- keyHint degrades: default KeybindingsManager → empty dim key text, no throw.

## 3. edit (`renderShell: "self"`)
- Needs real theme arg. Own Box(1,1,bg): pending `#282832` → preview `toolSuccessBg #283228`
  → error `toolErrorBg #3c2828`. Diff body colours verified (added #b5bd68, removed #cc6666,
  context #808080) against a real temp file.
- **Async diff preview**: when `argsComplete`, `computeEditsDiff(path, edits, context.cwd)`
  (real I/O, cwd-relative) resolves later → `context.invalidate()` (sync, returns undefined).
  Preview draws only when **renderCall is invoked again** (rebuilds from
  `state.callComponent.preview`, cached per args key — no re-I/O for identical args).
  Push-based re-render per flush: workable.
- Failures degrade, no throw: missing file → `File not found: x` fg(error) on errorBg;
  no-match → explanation text fg(error).
- renderResult: needs theme + `context.args` + `state.callComponent`; success silent unless
  `result.details.diff` differs from preview; error → joined text.
- state: `callComponent` shared between call and result slots of one row.

## 4. read / write
- read call: bold `read` + accent path (+ warning `:2-2` offset/limit). Result: needs
  `context.args` (language); shiki highlight else toolOutput lines; 10-line collapse +
  `... (20 more lines, to expand)`; `expanded:true` → all lines.
- write call: bold `write` + accent path + language-highlighted content preview; result:
  success empty, error `\n` + error text.
- No timers/async. Image path not exercised (indicator fallback would render).

## 5. Cost (ms per renderCall/renderResult + render(width), fresh ctx)
| tool | call | result |
|---|---|---|
| bash | 0.019 | 0.019 small / **1.04** (500-line output) |
| edit | 0.018 sync (I/O async) | ~0 silent |
| read | 0.007 | 0.14 small / 0.24 (30-line) |
| write | 0.032 | ~0 |
10 flushes/s has ≥400x headroom. Cost grows linearly with output length only; nothing global
accumulates with transcript length. Node exited cleanly after all spikes (no --force).

## 6. Integration sketch (next phase)
Per-row state keyed by toolCallId, built once, reused across flushes:
```js
{ def,      // createXToolDefinition(childCwd)[name], once per session
  ctx: { args, toolCallId, invalidate: () => {},   // no-op ok (push model)
         lastComponent: undefined, state: {}, cwd, // childCwd (== parent in Phase 1)
         executionStarted, argsComplete, isPartial, expanded: false,
         showImages: false, isError },
  theme }   // globalThis symbol instance, fetched once at init
```
Per flush: `renderCall(args, theme, ctx)` (edit rebuilds preview from state), then
`renderResult(result, {expanded:false, isPartial}, theme, ctx)` if a result exists, then
`.render(width)`. Order matters for bash: renderCall first (sets startedAt), then partial
result. Cleanup: final renderResult (isPartial:false) clears bash interval; on eviction also
`clearInterval(state?.interval)` defensively. Tool-execution chrome (Spacer, pending/success/
error Box backgrounds, hide-when-empty) is NOT in the renderers — replicate in the panel for
parity.

## Surprises / risks
- Only bash ignores the theme arg; read/edit/write throw without a real instance.
- Edit preview needs renderCall re-invocation — `.render()` alone won't rebuild children.
- `getThemeByName` not root-exported (research doc claim incorrect).
- keyHint renders empty key text without keybinding registration — cosmetic.
- Bare-node baseline handles: 2 PipeWrap (stdio), unrelated to renderers.