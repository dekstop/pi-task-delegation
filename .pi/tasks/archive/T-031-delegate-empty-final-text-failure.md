## T-031 — Delegate "empty report" despite full transcript: never a silent success

Delegates complete, the live transcript log ends with a full report, but the
parent receives "(delegate completed without a final text response)". 8 of 14
delegate runs on 2026-18/19 (firmware project) hit this: xed9b, chxds, aqc46,
9c73j, fbz48, yjg9n, kfmcx, evb4m.

## Root cause (proven)

The child is a local thinking model (`unsloth/Qwen4-35B-A3B-GGUF` via
llama.cpp, `reasoning_content` + `content` stream fields). In the failed runs
the model streamed its ENTIRE final response — including the report — through
`reasoning_content` and left `content` empty (likely under the huge child
contexts, ~100–140k tokens; a fresh small-context request on the same server
splits thinking/answer normally). The stream then ended cleanly, so the
provider committed an assistant message with only `thinking` parts and
`stopReason: "stop"` (the provider's initial value is "stop"; a missing
finish_reason also yields "stop").

The extension then:
- `extractFinalAssistantText` reads only `type: "text"` parts → `""`.
- `classifyOutcome` sees stopReason "stop" → ok.
- `finalizeChildOutcome` returns `{ ok: true, output: "" }` (the T-015 guard
  only covered stopReason "length").
- The flat transcript log (`transcript-log`) merges thinking and text into one
  string, so the report is visible at the log tail — indistinguishable from a
  real final answer. Hence "reported a result but returned empty".

Reproduced with a fake SSE server + real pi-ai provider + real pi-agent-core
Agent: reasoning-only response → committed message parts `["thinking"]`,
stopReason "stop" → extraction "" → classified ok → empty success. (Baseline
thinking+text → works.) Stream resets/errors classify as failures already;
only the clean-stop-without-text shape is silent.

## Fix

`finalizeChildOutcome`: success-path empty/whitespace output → failure with a
descriptive error + transcript tail (parent can see the work may be complete
and read the report from the log). No SDK-level changes.

## Outcome (2026-12-19)
Fix landed in `finalizeChildOutcome` (src/executor.ts): success-path
empty/whitespace output is now a failure carrying the transcript tail.
2 unit tests added; full suite 222 passing; tsc clean. Repro harness
deleted (depended on runtime packages and hung under vitest); the
mechanism + evidence are recorded above.

## Acceptance criteria
- [x] Empty output after a "stop"/"toolUse" success finalises as a failure carrying the transcript tail.
- [x] Existing length/stop/error/abort handling unchanged.
- [x] Unit tests cover the new case; full suite passes.

### Next
None — complete.

### Notes
- Evidence: parent session JSONL of the firmware project (tool results),
  /tmp/pi-delegate-*.log tails, fake-server repro (deleted; mechanism recorded here).
- The `(delegate completed without a final text response)` mapper line in
  tool.ts stays as a defensive fallback (now unreachable via the success path).
- Not fixed: why the model/server leaks the answer into reasoning_content
  under large contexts — upstream (llama.cpp/template/model) behaviour; the
  extension can only stop reporting it silently.