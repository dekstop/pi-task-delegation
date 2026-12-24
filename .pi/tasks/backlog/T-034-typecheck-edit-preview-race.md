## T-034 — Fix pre-existing typecheck failure in edit-preview-race.test.ts

`npm run typecheck` fails on clean main: `test/edit-preview-race.test.ts(50,5): error TS2740: Type '{}' is missing the following properties from type 'ExtensionContext': ui, hasUI, cwd, sessionManager, and 10 more.` The test builds a partial context that no longer satisfies the SDK's `ExtensionContext` type (SDK version drift — devDependency `^0.70.2` resolves newer). Vitest passes; only tsc is affected.

## Dependencies
- none

## Acceptance criteria
- [ ] `npm run typecheck` exits clean.
- [ ] The test still exercises the edit diff-preview race it was written for.

### Next
Inspect test/edit-preview-race.test.ts around line 50; cast the partial context (e.g. `as unknown as ExtensionContext`) or complete the stub.

### Notes
- Discovered while implementing T-033 (verified pre-existing via `git stash -u` + typecheck).