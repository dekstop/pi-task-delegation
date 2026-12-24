## T-033 — Clear the "Sent to delegate" confirmation once the delegate receives the message

`/delegate <message>` confirms with `ctx.ui.notify("Sent to delegate <id>.")`, which appends a permanent (dim) chat line. Steering messages are only delivered after the child's current turn's tool calls, so the line can linger a long time and go stale. Replace it with a removable widget above the editor, cleared once the delegate actually picks the message up.

## Dependencies
- none

## Acceptance criteria
- [x] The `/delegate` confirmation is a widget (above the editor), not a chat notify line.
- [x] The widget is removed once the child's steering queue drains (the delegate received the message).
- [x] The widget is also removed if the run ends with the message still queued (finished/aborted).
- [x] Tests cover drain, multiple queued messages, run-end, and registration-after-delivery.

### Next
None — complete.

### Outcome
- `DelegateHandle` (registry.ts) gained `onSteerSettled(callback)`; the executor tracks `pendingSteerCount`, fires settled callbacks when a `queue_update` event reports an empty steering queue (delivery or queue clear), on run end (finally block), or immediately when registered with nothing pending (steer→deliver→register race). A rejected `steer()` undoes its count.
- index.ts `/delegate` handler: `ctx.ui.setWidget("delegate-steer-<id>", ["Sent to delegate <id>…"])`, cleared via `onSteerSettled(() => setWidget(key, undefined))`. notify() chat lines are permanent (showStatus appends to chat); widgets are the only removable confirmation channel.
- Tests: new test/steer-delivery.test.ts (5 cases, fake session driven event-by-event); steering.test.ts handle literal updated. Full suite 235 passed; no new typecheck errors (pre-existing edit-preview-race failure tracked as T-034).
- README steering section documents the confirmation behaviour.