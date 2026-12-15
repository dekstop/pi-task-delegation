## T-019 — Steer running delegates via /delegate command

Let the user send a steering message to a running delegate from the TUI, without
disturbing the main session. Slash-command routing only (no bare-input
interception — that was considered and rejected for ambiguity).

## Design decisions

- **Delivery mode: `steer` only.** `session.steer(text)` on the child
  `AgentSession` queues a user message delivered after the current turn's tool
  calls, before the next LLM call. `followUp` rejected as unnecessary.
- **Command syntax** (registered via `pi.registerCommand`):
  - `/delegate <message>` → routes to the single running delegate; errors if
    zero or multiple.
  - `/delegate <id> <message>` → routes to that delegate; errors with a
    descriptive message (listing running IDs) if the ID is unknown or absent
    while multiple delegates run.
- **Delegate IDs**: deterministic, derived from the tool call's `toolCallId`
  (available in both `execute()`'s first arg and `ToolRenderContext.toolCallId`,
  stable across renders). Pure function: SHA-256 → first bytes mapped onto a
  5-char unambiguous lowercase alphabet (Crockford-style: digits 2-9, letters
  a-z minus i, l, o, u). Replaces `randomUUID()` as the task ID (also the
  scratch dir key). Rendered in the tool title, e.g.
  `Delegate [k3f9]: <task>` / `Isolated delegate [k3f9]: <task>`.
  Collision fallback (practically unreachable): suffix the registry/scratch key,
  log a warning; title shows the base ID.
- **Registry**: module-level `Map<id, handle>` in a new `src/registry.ts`;
  executor exposes the child's `steer` via a new optional `onSessionReady`
  hook in `ExecuteOptions`; `runDelegateTask` registers/unregisters around the
  run. Steer failures (session disposed between completion and unregister) are
  caught and reported as "delegate finished before the message was delivered".
- **Routing logic is a pure function** (`routeDelegateInput`) so all branches
  are testable without the Pi runtime.
- Feedback via `ctx.ui.notify` (command handlers return `Promise<void>`).

## Dependencies

None.

## Acceptance criteria

- [x] `shortIdFor(toolCallId)`: deterministic, 5 chars, unambiguous alphabet; unit tested.
- [x] `routeDelegateInput` covers: no running delegates; single running (with/without ID prefix); multiple running with known/unknown/absent ID; empty message; unit tested.
- [x] `/delegate` command registered; routes via registry; descriptive errors in all ambiguous cases.
- [x] Child session `steer()` wired through executor `onSessionReady`; unregistered on completion (no leaks, including failure paths).
- [x] Tool title shows the delegate ID; ID used as scratch key for isolated scope.
- [x] `npx vitest run` and `npx tsc --noEmit` pass; existing tests unchanged (signature-driven updates to tool.test.ts call sites only).
- [x] README documents the command (user-facing).

## Implementation outcomes

- `shortIdFor` and `routeDelegateInput` live in `src/tool.ts` (pure, SDK-free).
- `src/registry.ts` is a plain module-level Map (register/unregister/get/runningIds); no extra logic, so no dedicated unit test beyond basic smoke coverage in `test/steering.test.ts`.
- Collision fallback: single-level suffix `<id>-2` (registry key only; the scratch key keeps the base id) with a console warning — simpler than a loop and still practically unreachable (~1 in 24M pairs).
- Executor `onSessionReady` hook is called immediately after `createAgentSession()` succeeds, wrapped in try/catch so a hook failure cannot kill the child run; shutdown/dispose behaviour (T-018) untouched.
- `runDelegateTask(toolCallId, params, ctx, options)`: registers the steer handle in `onSessionReady`, unregisters in a `finally` covering all exit paths.
- `/delegate` includes `getArgumentCompletions` suggesting running IDs (trivial: prefix filter over `runningIds()`).
- notify levels in the SDK: `"info" | "warning" | "error"`.

### Next

Done — review + commit.

### Notes

- `AgentSession.steer()`/`followUp()` — SDK docs `sdk.md` lines ~80, 217–238.
- `ToolRenderContext.toolCallId` — `core/extensions/types.d.ts` in the SDK dist.
- `registerCommand` handler: `(args, ctx) => Promise<void>`; `getArgumentCompletions` available (optional ID autocomplete).
- Executor already handles child shutdown/dispose (T-018) — keep that intact.