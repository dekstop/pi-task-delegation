# T-025 — Configurable preview line count (user + project settings)

## Problem

The preview cap is hard-coded (`PREVIEW_LIMIT_LINES = 10` in tool.ts).
Terminal heights vary; users may want more (or fewer) visible transcript
lines, configurable per user and per project.

## Design options considered

- Settings mechanism: Pi's `SettingsManager` (exported from
  `@mariozechner/pi-coding-agent`, provided by Pi at runtime) reads
  `~/.pi/agent/settings.json` (user) and `<cwd>/.pi/settings.json`
  (project) and preserves unknown keys, so extension-specific settings
  can live there with Pi's documented project-overrides-user precedence.
  Rejected: hand-rolled fs reads of the two files (duplicates
  path/agentDir/env-var handling); AGENTS.md conventions (not
  machine-readable, wrong tool).
- Key shape: nested section `"delegate": { "previewLines": N }` —
  namespaced against Pi built-ins, room for future delegate options
  (concurrency cap, status message). Rejected: flat top-level key
  (`delegatePreviewLines`) — no room to grow, though it matches the
  `autocompleteMaxVisible` precedent.
- Read timing: resolve per delegate run in `execute` (ctx.cwd known),
  cache for the render — near-live (edits picked up on the next run),
  stable within a run, no per-render fs I/O. Rejected: once per session
  (edits need a restart); per render (fs I/O at ~10 Hz; SettingsManager
  locks even for reads).
- Validation: integer clamped to 1–50; invalid/missing → default 10. A
  settings read failure must never break the delegate tool.
- Scope: the value governs all three uses of the cap — live tail
  (logical lines), live visual-row cap, collapsed head preview.

## Acceptance criteria

- [x] `delegate.previewLines` in user and/or project settings.json sets
      the preview cap; project overrides user.
- [x] Invalid values fall back to the default; no failure path breaks
      the delegate tool.
- [x] Pure merge/validate logic tested without the Pi runtime; README
      documents the setting.

## Outcome

- src/config.ts (new): `resolveDelegateSettings(global, project)` —
  extracts the `delegate` sections, merges per key (project wins),
  validates (round + clamp 1–50, default 10 otherwise). SDK-free.
- src/index.ts: module-level `currentPreviewLines`, refreshed at the
  start of every `execute` via `SettingsManager.create(ctx.cwd)`
  (getGlobalSettings/getProjectSettings — unknown keys survive);
  renderResult uses it for the live tail, the visual-row cap, and the
  collapsed head preview. Wrapped in try/catch — a broken settings file
  warns and keeps the default.
- Smoke-tested against the installed package: user 40 + project 25 →
  25; unknown keys survive; missing files → `{}`, no dirs created.
- README: new Configuration section; cap wording de-hard-coded; T-024
  footer wording corrected.
- Tests: test/config.test.ts (7 tests); 119 passed, typecheck clean.