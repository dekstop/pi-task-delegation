# pi-task-delegation

A Pi agent extension to delegate tasks to a fresh, isolated child agent session.

## Purpose

With a constrained local LLM context window, continuing a large parent conversation can become expensive or impossible. This extension lets an agent delegate self-contained work into a fresh child context, so the child starts with a clean context budget rather than inheriting the parent's accumulated history.

The child receives only the explicit task text, executes it independently, and returns a concise result to the parent.

## Installation

Install locally (project-scoped) via the Pi CLI:

```bash
pi install -l https://github.com/dekstop/pi-task-delegation.git
```

Or install globally:

```bash
pi install https://github.com/dekstop/pi-task-delegation.git
```

Verify with `pi list`.

## Usage

The extension registers a `delegate` tool. The parent agent calls it with a `task` string and optional `scope`, `scratch` and `status` parameters.

### Basic (project-scoped) delegate

A typical user prompt:

```
Run a delegate to investigate why the test suite is failing and report back
```

This is a **project-scoped** delegate (the default). The child works in the project working directory and has full access to project files.

### Isolated delegate

A typical user prompt:

```
isolated delegate to research how pi agent extensions can update their status message
```

An **isolated** delegate works in a fresh scratch directory with no access to project files. Use this for sandboxed work. Only the final output of an isolated task is reported back into the calling context.

### Retaining the scratch directory

By default, isolated delegates delete their scratch directory after execution. To retain it, include an instruction like:

```
isolated delegate to generate 100 test records in this format, keep the files
```

When the scratch directory of an isolated delegate is retained, the path is included in the result so the parent can access any files created during execution.

### Custom status label

The delegate's title row shows the label and id (`Delegate [k3f9]`), plus a short, human-readable `status` label after a colon when set — e.g. `Delegate [k3f9]: Building project`. The label is shown verbatim and in full for the whole run, so it should be written as a complete label — no trailing ellipsis, which would wrongly suggest the text is being trimmed. It is display-only — it is not sent to the delegate and does not appear in the result.

Below the title row, the task instruction is shown as dimmed body text: the top `taskLines` lines when collapsed (default 5, see Configuration), with a `... (N more lines, ctrl+o to expand)` hint when longer. Expanding the delegate row (ctrl+o) shows the full instruction.

### Parallel delegates

Multiple `delegate` calls emitted in a single response run in **parallel** — each gets its own child session, context, and live output row. When there are independent tasks, emit several delegates at once instead of one per turn; only serialise when a task depends on another's result.

Caveat: Pi serialises `edit`/`write` calls to the same file process-wide, but concurrent `bash` commands (git, builds, tests) are not serialised, and logical races remain possible. For parallel work, give each project-scoped delegate a disjoint set of files, or prefer `isolated` scope where feasible.

## Steering a running delegate

Each running delegate has a short, deterministic ID (e.g. `k3f9`), shown in its row title: `Delegate [k3f9]: <task>`. The `/delegate` command sends a steering message to a running delegate — it queues a user message that the delegate receives after its current turn's tool calls, without disturbing the main session:

- `/delegate <message>` — send to the only running delegate (errors if zero or several are running).
- `/delegate <id> <message>` — send to a specific running delegate (running IDs are autocompleted). With several delegates running, this form is required.

The command reports an error if no delegate is running or if the delegate finished before the message was delivered. A `Sent to delegate <id>…` confirmation appears above the editor and disappears once the delegate actually receives the message — delivery happens after the current turn's tool calls, so it can take a while.

## Viewing delegate output

Long output is collapsed by default; `ctrl+o` (the global Pi expand shortcut) reveals it. The renderer adapts to the delegate's state:

| State | Rendering | Syntax highlighting |
|-------|-----------|---------------------|
| Live transcript (while running) | Stock Pi tool styling + styled text, last N *visual* (post-wrap) rows (default 10) under a separator + hint | Yes — fenced code blocks (including ones still streaming) |
| Final result, collapsed | Plain text, collapsed to the first N lines (default 10) | No |
| Final result, expanded (`ctrl+o`) | Markdown (`getMarkdownTheme()`) | Yes — fenced code blocks |

The live transcript is styled per section. Tool calls and tool output are
rendered by Pi's **actual tool renderers**, so they look exactly like the
main agent's session: bash shows a bold `$ command` line with its coloured
output (collapsed to the last 5 lines while running), read/write show the
path with syntax-highlighted content, and edit shows a live diff preview.
Nested truncation is marked with a neutral muted `... (N more lines —
preview only)` note instead of the stock `ctrl+o to expand` hint — inside
the preview that shortcut expands the delegate itself, not the nested call.
Expanding the delegate (`ctrl+o`) expands the nested output too: the
renderers receive the delegate's expanded state, so truncated previews
become full content with no hints. Reasoning uses the main agent's
reasoning colour (`thinkingText`), the child's visible output is normal
brightness, and fenced code blocks are syntax highlighted — including
fences that are still unclosed mid-stream. A tool call appears as soon as
the call starts streaming, with its command or path shown as soon as they are known from
the argument stream — so a long `edit`/`write`/bash call in progress never
looks like a hang. Sections are separated by a blank line, so reasoning,
output, and tool calls never run into each other. Rendering is incremental:
renderer output is cached per (transcript version, render width, expanded
state), and unchanged blocks are not re-wrapped or re-highlighted, so long
transcripts stay cheap even with the full preview expanded.

The live transcript is capped at the last N *visual* rows (N defaults to 10; see Configuration): it is wrapped at the panel width and only the last N wrapped rows are kept, under the separator and `... (x earlier lines)` hint. Because the delegate transcript only grows and the cap is tail-anchored, the panel height climbs to the cap and then stays pinned — it never shrinks mid-run. That keeps the TUI stable (Pi's differential renderer does not re-anchor content after a frame shrinks — tracked upstream) and leaves no blank lines inside the output background. The final result renders at its natural height; the shrink when the delegate completes is harmless, as the session continues and the vertical space fills back in.

The delegate's live transcript (tool calls, tool output, assistant text) is written to `<tmpdir>/pi-delegate-<task-id>.log` as the run proceeds — the child session is in-memory, so this log is the only persistent record of what the delegate did. `tail -f` it while a delegate works, or read the whole story afterwards. In the TUI the path is shown below the result text (as a muted footer, so long output can't hide it); it is also part of the result the model sees as `[Delegate transcript: …]`, so the model can use it for follow-ups too. Nothing is written for runs that produce no transcript.

Each result also closes with a `Took 12.3s` line (coarser units for long runs, e.g. `Took 4m 23s` or `Took 1h 5m`): the wall time of the child's execution, measured from the moment the child starts running (once its instructions are prepared) until it completes — excluding setup and cleanup. Like Pi's bash tool, it renders as a muted footer in the TUI and is also part of the text the model sees.

## Configuration

The preview line count is configurable through Pi's settings files —
`~/.pi/agent/settings.json` (user) and `.pi/settings.json` (project,
which overrides the user file):

```json
{
  "delegate": {
    "previewLines": 20,
    "taskLines": 6
  }
}
```

`previewLines` (integer, 1–50, default 10) sets how many lines the delegate
preview shows: the live transcript tail while a delegate runs, and the
collapsed final result. Invalid values fall back to the default. Changes
are picked up on the next delegate run.

`taskLines` (integer, 1–50, default 5) sets how many lines of the task
instruction the delegate call header shows when collapsed — the top lines,
with an expand hint; ctrl+o shows the full instruction. Invalid values fall
back to the default. Changes are picked up on the next delegate run.

## Setup

Optionally add something like the following to your project's `AGENTS.md` to instruct how delegates should be used on the current project:

```markdown
## Delegates

Use delegates for research tasks to save context. Use isolated delegates by default, especially when the work is self-contained and doesn't need access to project files.
```

