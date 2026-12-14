# T-017 — Delegate concurrency cap (semaphore) — GATED: explicit human request only

Optionally cap how many delegates may run at once (module-level semaphore,
e.g. max 3 concurrent, extra calls queued), to protect a local LLM backend or
system resources when the model fans out many parallel delegate calls.

## Gating — read this first

**Do not start this task without an explicit human request, triggered by a
relevant use case actually occurring.** This is deliberately not speculative
work:

- Parallel delegates are unbounded by default because the *model* controls
  fan-out (one tool-call batch per response), and Pi's agent loop already
  runs them in parallel. In practice users see no saturation problem, so a
  cap would be a speculative abstraction (see AGENTS.md: keep it small).
- A cap changes observable behaviour: queued delegate calls sit "pending"
  with no transcript until a slot frees, which can confuse users who expect
  immediate feedback. That trade-off should be an informed human decision.
- Trigger conditions that justify picking this up: a user reports local-LLM
  saturation, resource exhaustion, or rate-limiting caused by parallel
  delegates; or a user explicitly asks for a maximum-concurrency setting.

## Dependencies
- T-016-parallel-delegate-support — parallel execution (done; the cap only makes sense on top of it).

## Acceptance criteria
- [ ] Human has explicitly requested a cap, citing a use case (record the request in this file before starting).
- [ ] Module-level semaphore in the tool layer caps concurrent `execute()` runs (cap configurable, sensible default).
- [ ] Queued calls remain visible as pending in the TUI (row exists from call start).
- [ ] Abort of a queued call works without consuming a slot.
- [ ] README documents the cap and how to change it.
- [ ] Tests cover: cap enforced, queue drains in order, abort-while-queued.

### Next
If triggered: decide default cap and configurability (env var vs tool param vs constant), then implement in `src/tool.ts`.

### Notes
- Implementation sketch: lazy-initialised module-level queue in `tool.ts`/`executor.ts`; each `runDelegateTask` awaits a slot token; FIFO; release in `finally`. No Pi imports needed, so it stays unit-testable.
- Alternative considered and rejected for now: subagent-example-style `tasks` array (one tool call, internal Promise.all) — loses per-delegate live rows and per-call abort.

### Unknowns
- Whether Pi's loop or TUI imposes any limit on concurrent tool rows (believed: none).

### Hypothesis
- None.