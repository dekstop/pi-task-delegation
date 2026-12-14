# Instructions

## Context

Read `README.md` to get up to speed with the current project. 

## Project-specific

- Extension entry point: `src/index.ts`
- Supporting modules: `src/tool.ts`, `src/executor.ts`, `src/scratch.ts`
- Tests in `test/` directory, run with `npx vitest run`
- The extension is loaded by Pi via jiti — no build step
- Core Pi packages are provided by Pi at runtime, not bundled (see T-007 for packaging)
- Scratch storage: system tmp under `os.tmpdir()/pi-delegates/<task-id>/`
- The child session must NOT receive the `delegate` tool (no recursive delegation in Phase 1)
- Use `createAgentSession()` with `SessionManager.inMemory()` for child sessions
- Child uses the same `cwd` as the parent (same project environment, fresh context)
- Keep the implementation small — avoid speculative abstractions

## Development process

You have limited context memory, so always work in stages. Make a plan first before you dive in, splitting requests into discrete tasks. This is especially important for larger changes. Then work on one task at a time. 

Keep track of your progress so that another agent can pick up the work if you get interrupted.

Keep `README.md` updated with any major changes to the project scope. It should only contain information useful to end users, any details regarding the implementation plan and progress should live in task files, and any instructions to agents in `AGENTS.md`. 

## Task tracking

For non-trivial or multi-step coding work, use the `task-tracker` Pi skill:

```text
/skill:task-tracker
```

It maintains `.pi/tasks/{backlog,active,archive}/` plus `.pi/tasks/ready.md`. Task files use stable IDs and meaningful filenames such as `T-014-oauth-callback.md`; the directory is the task's authoritative state, and tasks are moved between directories rather than duplicated. Keep the first 10 lines of backlog tasks concise enough for routine review; active tasks contain detailed current work and are the normal task-context files; archive is cold storage and should not normally be loaded. Use `ready.md` as a lightweight index of backlog tasks ready to be picked up, not as a second source of truth. Use explicit dependencies/blockers, acceptance criteria, and a `Next` action. Work on one primary task at a time, record out-of-scope discoveries as separate tasks, and use Git/repository state as authoritative when resuming after compaction or restart.

## Version control

The project directory is under Git version control. Create a repository if needed, using a "main" branch. 

Commit every successful feature implementation with a descriptive message. Use the git identity "Coding Agent <agent@auto.local>" to indicate that it came from an automated coding agent. Don't include any system details or personal information about the user, including any file or directory paths outside the project root. 

## Delegation

The main context is scarce. To preserve context, offload self-contained work to `delegate`. 

Delegate especially for:

* resolving open questions for non-trivial work steps;
* reviewing or gathering information for a task, for example exploring/searching multiple files, or researching docs/APIs;
* completing discrete work steps such as writing code, or investigating bugs or failing tests.

Before any non-trivial work, ask: "Can a fresh agent do this independently, with me only needing its outputs?" If YES, delegate. A key criterion is: **the parent needs the result, but not the intermediate steps**.

For investigation + implementation, prefer the following sequence:

```
delegate investigation → receive findings → plan next steps → delegate implementation
```

The delegate has no conversation history, so give it a complete, well-specified standalone task with a focused scope. Have it write its outputs incrementally as it makes progress, so a follow-up delegate can continue from the existing state if needed. Ask for a concise report on completion with relevant findings, evidence/file paths, recommendations. Ask it to abort early if the task is insufficiently specified, with feedback on what aspects need clarification.

As part of task planning, estimate how much text, tool output, and other content needs to be reviewed by a delegate, and structure tasks so that it's within reasonable limits (keep it below 50-75k bytes of input per delegate, or 20-30k tokens.) If there is a significant corpus of material to be reviewed, develop relevant content groupings that stay within these limits. For large documents that exceed these limits, ask a delegate to produce a content map first.

A delegate that returns an empty result was most likely aborted because it ran out of context, in this case first check if it has produced its deliverables, before retrying with more focused and simpler tasks. You have the same context limits, so don't try doing it yourself instead.

Don't parallelise tasks.

## Miscellaneous

Keep `README.md` and `AGENTS.md` below 10k bytes at all times.

We use British spelling, date formats, and measurement units.
