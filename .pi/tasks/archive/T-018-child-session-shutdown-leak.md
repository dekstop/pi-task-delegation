## T-018 — Child sessions leak MCP server processes (no session_shutdown on dispose)

Delegated child sessions created via `createAgentSession()` never receive
`session_shutdown`: `AgentSession.dispose()` (unlike `AgentSessionRuntime.dispose()`)
does not emit it. Extensions that spawn subprocesses in response to session
events (pi-mcp spawns one MCP server per configured server and reaps them on
`session_shutdown`) therefore leak one process per server per delegate for the
lifetime of the parent pi process (~140 MB RSS each in the reported case).

Bug report: 14 Dec 2026 (pi-coding-agent CLI 1.10.0 / package 0.73.1, Debian).
Repro: configure any stdio MCP server, run one delegate, `pgrep -f <server>` —
the PID survives the delegate and only dies when the parent pi exits.

Same root cause reported upstream: earendil-works/pi#12797 (1.7.0, `bindExtensions`
flow). That issue was auto-closed as not-planned with no maintainer response, so
no SDK-side fix is coming; the issue author's workaround is identical to the
approach chosen here: `await session.extensionRunner.emit({ type:
"session_shutdown", reason: "quit" })` before `dispose()`.

## Approach

Extension-side fix (the proper SDK-side fix is out of this repo's scope): in
`executeChildTask`'s finally block, mirror `AgentSessionRuntime.dispose()` —
await `emit({ type: "session_shutdown", reason: "quit" })` on the child's
public `session.extensionRunner` when it has `session_shutdown` handlers,
then `session.dispose()`. Both best-effort with `console.error` logging
(the SDK exposes no logger API). This also addresses the report's two
secondary nits: the emit is awaited rather than fire-and-forget, and
lifecycle errors are logged instead of silently swallowed.

Considered and rejected:
- Deep-importing `emitSessionShutdownEvent` from `dist/core/extensions/runner.js`
  — not a root export, fragile across SDK restructures; `runner.emit()` is the
  public equivalent (the helper only adds a `hasHandlers` guard, which we do).
- Disabling extension loading for child sessions — too heavy-handed; the leak
  affects any session-event cleanup, not just pi-mcp, and extensions are part
  of the child's intended environment.

## Acceptance criteria
- [x] `executeChildTask` emits `session_shutdown` (reason "quit") on the child's
      extensionRunner before `dispose()`, when handlers exist
- [x] `dispose()` still runs when the emit throws; delegate result unaffected
- [x] No emit when there are no `session_shutdown` handlers or no runner (older SDK)
- [x] Tests cover the above; full suite + typecheck green (60 tests, 2026-12-14)
- [x] Committed

### Outcome (2026-12-14)
Done. `src/executor.ts` finally block now mirrors `AgentSessionRuntime.dispose()`:
awaits `session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" })`
(guarded by `hasHandlers`) before `session.dispose()`; both wrapped in
best-effort try/catch with `console.error` logging (no SDK logger API exists).
New `test/shutdown.test.ts` (4 tests) covers ordering, emit failure, missing
handlers, and missing runner. Addressed both secondary nits from the bug
report (emit awaited; errors logged, not swallowed).

### Notes
- SDK facts (verified in package 0.70.2 devDep and 0.73.1 global install):
  `AgentSession` exposes a public `get extensionRunner()`; `ExtensionRunner`
  has public `hasHandlers(eventType)` and `emit(event)`. `dispose()` only
  invalidates the extension ctx, disconnects the agent, and cleans up session
  resources. The only `session_shutdown` emitters are
  `AgentSessionRuntime.dispose()` (reason "quit"), `.teardownCurrent()`, and
  `AgentSession.reload()` (reason "reload") — none run for SDK-created child
  sessions.
- Emit must happen BEFORE `dispose()`: dispose invalidates the extension ctx.
- Upstream SDK fix (make `AgentSession.dispose()` emit `session_shutdown`)
  would fix the bug class for all SDK embedders, but earendil-works/pi#12797
  was auto-closed as not-planned (bot, no maintainer reply) — don't wait on it.
- `extensionRunner` getter is public in 0.70.2, 0.73.1, and (per #12797's
  repro) 1.7.0 of the package; keep the runtime guards so older/odd builds
  degrade to plain dispose().