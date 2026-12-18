# T-028.1/2/3 — Spec: render delegate tool calls with the stock Pi tool renderers

Goal: the live delegate preview's tool-call lines and tool output should look
like the main agent's — produced by Pi's actual tool renderers
(`createBashToolDefinition` etc. → `renderCall`/`renderResult`), not by the
extension's own simplified styling. Plus the small contrast fixes (T-028.3).

Read first (in this order):
1. `.pi/research-spike-T028.md` — feasibility, integration sketch, gotchas.
2. `.pi/research-tool-rendering.md` + `.pi/research-theme-backgrounds.md`.
3. `src/executor.ts`, `src/render.ts`, `src/preview.ts`, `src/index.ts`.
4. `test/executor-streaming.test.ts`, `test/render.test.ts`,
   `test/preview.test.ts`, `test/transcript-builder.test.ts`.

## Decisions already made (do not relitigate)
- Reuse the ACTUAL stock renderers. Do not hand-roll look-alike colours.
- bash/read/write render as BARE coloured lines inside the existing grey
  delegate panel — do NOT replicate ToolExecutionComponent's background box,
  spacer or hide-when-empty chrome. (Avoids box-in-box; "don't mess with tool
  output".)
- edit keeps its own tinted box (its renderer draws it; renderShell:"self").
- Tool output is NOT re-highlighted by us; the renderers own output colour.
- bash's 5-line collapse + the panel's 10-visual-row tail cap compose; keep both.
- No isolated-scope special handling (red edit diff after scratch deletion is fine).

## Key facts (verified — trust these)
- Root exports exist: `createBashToolDefinition`, `createReadToolDefinition`,
  `createEditToolDefinition`, `createWriteToolDefinition`, `initTheme`,
  `ToolExecutionComponent`, `renderDiff`. `createAllToolDefinitions` is NOT
  root-exported — use the individual factories. `createXToolDefinition(cwd)`
  takes cwd; `createWriteToolDefinition(cwd)`.
- The delegate tool's `renderResult(result, options, theme, context)` in
  `src/index.ts` already receives the real `theme` from the TUI. USE THAT
  theme for the tool renderers — do NOT call `initTheme()` in the preview path
  (that was only needed for the standalone spike script).
- Session events (all carry `toolCallId`):
  - `tool_execution_start`: `{ toolCallId, toolName, args }`
  - `tool_execution_update`: `{ toolCallId, toolName, args, partialResult }`
    where `partialResult` is an `AgentToolResult` `{ content, details, ... }`.
  - `tool_execution_end`: `{ toolCallId, toolName, result, isError }` —
    `result` is the FULL `AgentToolResult`.
  - Streaming: `message_update.assistantMessageEvent` `toolcall_start/delta/end`
    (already handled for the flat log).
- `ToolRenderContext` fields (build one per render slot):
  `{ args, toolCallId, invalidate: () => void, lastComponent, state, cwd,
     executionStarted, argsComplete, isPartial, expanded, showImages, isError }`.
- `renderCall(args, theme, ctx) → Component`;
  `renderResult(result, { expanded, isPartial }, theme, ctx) → Component`.
  `result` passed to renderResult is `{ content, details }`.
- ToolExecutionComponent flow to mirror (per tool call): keep a shared
  `state = {}` and `lastComponent` per slot; call renderCall, then (if a result
  exists) renderResult, each with `lastComponent` = that slot's previous
  component. `isError` = result?.isError ?? false.
- `selfRenderContainer` is a plain `Container` (edit's box comes from edit's
  own renderer). The default shell's `contentBox = Box(1,1,bg toolPendingBg)`
  is what we are deliberately NOT replicating.

## Gotchas (must handle)
1. **bash interval leak**: a PARTIAL `renderResult` with `state.startedAt` set
   starts `setInterval(() => context.invalidate(), 1000)` stored in
   `state.interval`; the next NON-partial renderResult on the same state clears
   it. An un-finalised partial leaks the interval forever (holds the event
   loop). On tool completion AND on any eviction/dispose, do
   `clearInterval(state?.interval)`. Call renderCall BEFORE renderResult for
   bash (renderCall sets `state.startedAt` when `executionStarted`).
2. **edit**: `renderCall` does real file I/O (`computeEditsDiff(path, edits,
   ctx.cwd)`) then calls `ctx.invalidate()` (sync) — the diff preview only
   redraws when renderCall is RE-invoked. So re-invoke renderCall on each flush
   for edit (it caches per args, no re-I/O after first). `renderResult` needs
   `context.args` and `state.callComponent`. Missing file → error-coloured text,
   no throw. `invalidate` may be a no-op (we re-render on our own flush tick).
3. **width-dependent output**: renderers bake width into their lines (bash
   pads, read truncates/collapses, edit sizes its Box). They MUST be invoked at
   the actual render width — see the width-aware provider below.
4. **theme arg**: read/edit/write `renderCall`/`renderResult` throw on
   `undefined` theme; always pass the real theme (from index.ts renderResult).
5. `context.state` must be a fresh object per tool call (not shared across
   calls). `lastComponent` per slot.

## Architecture

### 1. PreviewText (src/preview.ts) — width-aware segment provider
Add an OPTIONAL provider so the host can generate body segments at render
width. Backward compatible (existing `setSegments` callers unaffected).
```ts
private segmentProvider: ((width: number) => Segment[]) | null = null;
setSegmentProvider(fn: (width: number) => Segment[]) { this.segmentProvider = fn; }
```
In `render(width)`: when `segmentProvider` is set, compute
`const raw = this.segmentProvider(contentWidth)` and use `raw` in place of
`this.segments` for the existing `wrapSegments(...)` + tail-cap + footer path.
Everything else (wrap, `visibleRowLimit` tail cap, footer, monotonic height)
UNCHANGED. Keep `segments`/`body` as the fallback when no provider is set.

### 2. Executor (src/executor.ts) — per-tool-call render data + render model
Keep `TranscriptBuilder` producing the flat log (`builder.text`) exactly as-is
(log/tail consumers + `appendPartialTranscript` depend on it). ADD, driven by
the same events, a render model the preview can use:
- An ordered list of items: `{ kind: "thinking" | "text"; text }` OR
  `{ kind: "tool"; toolCallId }`. Merge consecutive thinking/text into one
  item (like the builder does); a tool call is ONE item positioned where the
  call started (its call+result render together).
- A `Map<toolCallId, ToolCallRenderData>`:
  `{ toolName, args, cwd, executionStarted, argsComplete, isPartial, isError,
     result?: { content, details } }`.
  Update from: toolcall_start/delta/end (args/name), tool_execution_start
  (executionStarted, args), tool_execution_update (partialResult → result,
  isPartial=true, args), tool_execution_end (result, isError, isPartial=false,
  argsComplete=true).
- `cwd` = childCwd (project → cwd; isolated → scratchPath).
- Expose via a new optional callback (e.g. `onRenderModel?: (model) => void`)
  OR extend `onTranscript`. Fire on the same coalesced flush (~10/s).
  Snapshot must be stable/immutable.
- IMPORTANT: a tool item whose args are still streaming (no complete args yet)
  should still be renderable — pass whatever partial args exist; renderers
  tolerate partial args (they show what they have). Guard renderer invocation
  with try/catch and fall back to the plain line on throw.

### 3. index.ts — invoke renderers at width, own per-call state + cleanup
- Keep `PreviewText`; call `setSegmentProvider(...)` instead of/in addition to
  `setSegments(...)`.
- The provider (width) => Segment[]:
  - Walk the render-model items. For thinking/text use the existing
    `styleBlock`/segment styling (width-independent — fine). For tool items,
    look up ToolCallRenderData and render via the stock renderer AT WIDTH.
  - Cache the result by (modelVersion, width): only re-invoke renderers when
    the model changed or width changed. (modelVersion = a counter incremented
    on each onRenderModel flush.) This keeps renderer invocation off the
    per-frame path.
- Per-toolCallId renderer holder (created lazily, keyed by toolCallId):
  `{ def, state: {}, callComponent, resultComponent }` where
  `def = createXToolDefinition(childCwd)` created ONCE per toolName+call.
- Render a tool item at width W:
  ```
  const ctxBase = { toolCallId, cwd: childCwd, invalidate: () => {},
                    state, expanded: false, showImages: false };
  const callCtx = { ...ctxBase, args, executionStarted, argsComplete,
                    isPartial: false, isError: false, lastComponent: callComponent };
  callComponent = def.renderCall(args, theme, callCtx);
  let lines = callComponent.render(W);
  if (data.result) {
    const resCtx = { ...ctxBase, args, isPartial: data.isPartial,
                     isError: data.isError, lastComponent: resultComponent };
    resultComponent = def.renderResult({ content: data.result.content, details: data.result.details },
                                       { expanded: false, isPartial: data.isPartial }, theme, resCtx);
    lines = lines.concat(resultComponent.render(W));
  }
  ```
  Wrap in try/catch → fall back to a plain `→ [toolName]` segment on throw.
- CLEANUP: on tool completion and when a delegate finishes/evicts, for every
  per-call holder do `clearInterval(holder.state?.interval)` and drop it. Also
  clear when the preview is disposed/replaced.

### 4. Contrast fixes (T-028.3, src/render.ts)
- thinking blocks: use theme colour `thinkingText` (was `dim`).
- footer: `muted` (was `dim`).
- Keep everything else. If `styleBlock` doesn't get the theme colour names it
  needs, thread them through (deps already carries `fg`).

## Constraints
- Do NOT break the flat transcript log, the tail cap, monotonic height, or the
  10 flushes/s coalescing. All existing tests must pass (update intentionally
  ONLY if an API you must change requires it — note each such change).
- The SDK is imported lazily inside `executeChildTask` in executor.ts — keep
  pure helpers Pi-runtime-free. The renderer invocation lives in index.ts
  (already has the SDK loaded) — do NOT import pi-coding-agent at module top
  level in executor.ts.
- No new dependencies. British spelling. Follow existing code style (tabs,
  comments explaining WHY).
- Keep changes minimal and focused; no speculative abstractions.

## Testing / acceptance criteria
- Unit tests for the new render-model logic (per-call data updates from the
  event sequence; ordering; merging) — pure, no SDK.
- Unit test for the width-aware segment provider (PreviewText): provider
  output is wrapped + tail-capped exactly like static segments; monotonic
  height preserved.
- A test (mocked SDK, like `test/executor-streaming.test.ts`) verifying tool
  call+result data is captured and the render model is emitted.
- Renderer invocation itself is hard to unit test without a TUI; at minimum
  ensure the try/catch fallback works and no interval leaks (assert
  `clearInterval` called on completion). If you can exercise a real renderer
  with `initTheme()` in a test, do so for at least bash + read.
- `npx vitest run` green; `npx tsc --noEmit` clean.
- Manual smoke (if feasible): run a delegate that uses bash + read + edit and
  confirm the preview shows `$ cmd` (bold), coloured output, and an edit diff
  box. Note in the report if you couldn't smoke-test.

## Process
- Work incrementally; commit each coherent step with
  `git -c user.name="Coding Agent" -c user.email="agent@auto.local" commit`.
- Update `.pi/tasks/active/T-028-replicate-main-agent-styling.md` progress and
  create/refresh subtask files T-028.1/2/3 as you go (task-tracker convention).
- If you hit a blocker or an ambiguity the spec doesn't settle, prefer the
  simplest option that satisfies the decisions above, and NOTE it in your
  report rather than stalling.
- Final report: concise summary of what changed, files touched, test results,
  any deviations/decisions you made, and any remaining risks.