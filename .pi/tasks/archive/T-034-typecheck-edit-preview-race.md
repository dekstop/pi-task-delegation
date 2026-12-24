## T-034 — Fix pre-existing typecheck failure in edit-preview-race.test.ts

`npm run typecheck` fails on clean main: `test/edit-preview-race.test.ts(50,5): error TS2740: Type '{}' is missing the following properties from type 'ExtensionContext': ui, hasUI, cwd, sessionManager, and 10 more.` The test builds a partial context that no longer satisfies the SDK's `ExtensionContext` type (SDK version drift — devDependency `^0.70.2` resolves newer). Vitest passes; only tsc is affected.

## Dependencies
- none

## Acceptance criteria
- [x] `npm run typecheck` exits clean.
- [x] The test still exercises the edit diff-preview race it was written for.

### Next
None — complete.

### Outcome
- Root cause: the SDK's `ToolDefinition.execute` now takes a 5th `ctx: ExtensionContext` argument; the test passed `{}`. The edit tool ignores the context (`execute(_…, _ctx)`), so the fix is a typed stub: `{} as ExtensionContext` (imported from the package root), with a comment explaining why.
- Validated: `npm run typecheck` clean; full suite 235 passed.