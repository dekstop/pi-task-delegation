# T-016 — Parallel delegate support

Make parallel execution of multiple delegates a first-class, documented feature.
The Pi runtime already parallelises tool calls from one assistant message
(`executeToolCallsParallel`, default `toolExecution: "parallel"`), and our
per-call design (unique task ids, per-task scratch dirs, own sessions, own
abort signals) has no blockers. The work is guidance, docs, and tests.

## Dependencies
- None.

## Subtasks
- [x] T-016.1 Prompting guidance: update `delegate` description + promptGuidelines in `src/index.ts` to encourage emitting multiple delegate calls in one response for independent tasks.
- [x] T-016.2 README: add "Parallel delegates" usage section; document the file-conflict caveat (Pi's process-global file mutation queue serialises `edit`/`write` to the same file across child sessions, but `bash` and logical races are not covered — prefer isolated scope or disjoint file sets).
- [x] T-016.3 Concurrency test: `test/concurrency.test.ts` with a mocked SDK and a two-party barrier proving two isolated delegates overlap in time and stay independent (distinct scratch dirs, distinct outputs).
- [x] T-016.4 README: document the output-rendering behaviour (highlighting table) from the T-014 investigation.

## Acceptance criteria
- [x] Tool description/guidelines tell the model it can run independent delegates in parallel by emitting multiple calls in one response.
- [x] README documents parallel usage and the conflict caveat.
- [x] Concurrency test passes and fails if execution were serialised (barrier design).
- [x] `npx vitest run` and `npm run typecheck` pass.
- [x] README and AGENTS.md remain under 10k bytes.

### Next
None — complete; archived.

### Notes
- Runtime evidence: `$PI/node_modules/@mariozechner/pi-agent-core/dist/agent-loop.js:233-240` picks parallel unless `config.toolExecution === "sequential"` or a tool declares `executionMode: "sequential"`; `AgentLoopConfig.toolExecution` defaults to `"parallel"` and pi-coding-agent never overrides it. Extension tools pass `executionMode` through (`tool-definition-wrapper.js`), so leaving it unset = parallel.
- Pi serialises `edit`/`write` per resolved file path process-wide (`file-mutation-queue.js`, module-level Map) — this works across in-process child sessions. `bash` is not serialised.
- `delegate` must NOT declare `executionMode: "sequential"` — that would force whole batches serial.
- Concurrency cap/semaphore is deliberately out of scope → T-017.
- **Vitest limitation (discovered while testing):** `vi.mock` factories sit behind a shared callstack guard that breaks under concurrent dynamic imports of the same mocked module — vitest's own executor source comments "this will not work if user does Promise.all(import(), import())". The executor's lazy `await import("@mariozechner/pi-coding-agent")` hit exactly this: the second concurrent import fell through to the real SDK and threw inside `DefaultPackageManager`. Symptom: flaky hang (second delegate never reaches `createAgentSession`). Fix: tests stagger the launches (`vi.waitFor` until the first session is created) so only the SDK import is serialised, never delegate execution (the two-party barrier still proves overlap). Production is unaffected — the real SDK is a plain cached Node import.
- Debugging trail worth remembering: synchronous I/O instrumentation (console.error/appendFileSync) appeared to "fix" the flake by shifting timing — do not trust a flaky test that instrumentation makes green.

### Unknowns
- None.

### Hypothesis
- None.