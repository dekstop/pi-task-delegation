/**
 * Integration-style tests for the executor's session event wiring, with a
 * mocked Pi SDK: a fake session replays scripted events during prompt().
 * Covers the streamed tool call line (shown at toolcall_start, detail
 * appended as arguments stream in), the tool_execution_start de-duplication,
 * and the non-streaming fallback.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const mocks = vi.hoisted(() => ({
	session: null as any,
}));

vi.mock("@mariozechner/pi-coding-agent", () => ({
	DefaultResourceLoader: class {
		// eslint-disable-next-line @typescript-eslint/no-unused-vars
		constructor(_opts: unknown) {}
		async reload() {}
	},
	SessionManager: { inMemory: () => ({}) },
	createAgentSession: async () => ({ session: mocks.session }),
	getAgentDir: () => "/tmp/pi-task-delegation-test-agent-dir",
}));

import { executeChildTask, type TranscriptBlock } from "../src/executor.js";

/** A fake session that replays `events` to its subscribers during prompt(). */
function makeFakeSession(events: any[], messages: any[] = []): any {
	const listeners: Array<(e: any) => void> = [];
	// Mirrors the real session: built-ins plus the `delegate` tool (registered
	// by this extension) are active at creation time.
	const toolState = { active: ["read", "bash", "edit", "write", "delegate"] as string[] };
	return {
		messages,
		getActiveToolNames: () => [...toolState.active],
		setActiveToolsByName: (names: string[]) => {
			toolState.active = [...names];
		},
		subscribe(cb: (e: any) => void) {
			listeners.push(cb);
			return () => {
				const i = listeners.indexOf(cb);
				if (i >= 0) listeners.splice(i, 1);
			};
		},
		async prompt(_task: string) {
			for (const e of events) listeners.slice().forEach((cb) => cb(e));
		},
		abort: async () => {},
		dispose: () => {},
		extensionRunner: undefined,
	};
}

const finalAssistant = {
	role: "assistant",
	content: [{ type: "text", text: "done" }],
	stopReason: "stop",
};

/** message_update wrapper for assistant-message streaming events. */
const mu = (assistantMessageEvent: any) => ({ type: "message_update", assistantMessageEvent });

let logDir: string;
afterEach(() => {
	if (logDir) fs.rmSync(logDir, { recursive: true, force: true });
});

describe("executeChildTask event wiring", () => {
	it("shows the tool line as it streams and fills in the path from the deltas", async () => {
		logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-stream-"));
		mocks.session = makeFakeSession(
			[
				mu({
					type: "toolcall_start",
					contentIndex: 0,
					partial: { content: [{ type: "toolCall", id: "call1", name: "edit", arguments: {} }] },
				}),
				// Arguments parse incrementally as the stream arrives.
				mu({
					type: "toolcall_delta",
					contentIndex: 0,
					delta: '{"path":"src/a.ts",',
					partial: { content: [{ type: "toolCall", id: "call1", name: "edit", arguments: { path: "src/a.ts" } }] },
				}),
				mu({
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: { type: "toolCall", id: "call1", name: "edit", arguments: { path: "src/a.ts", edits: [] } },
					partial: { content: [] },
				}),
				{ type: "tool_execution_start", toolCallId: "call1", toolName: "edit", args: { path: "src/a.ts" } },
				{
					type: "tool_execution_update",
					toolCallId: "call1",
					toolName: "edit",
					args: {},
					partialResult: { content: [{ type: "text", text: "edited" }] },
				},
				{ type: "tool_execution_end", toolCallId: "call1", toolName: "edit", result: {}, isError: false },
			],
			[finalAssistant],
		);

		const snapshots: TranscriptBlock[][] = [];
		const result = await executeChildTask("task", {
			taskId: "t-stream-1",
			cwd: "/tmp",
			scope: "project",
			transcriptLogDir: logDir,
			onTranscript: (b) => snapshots.push(b),
		});

		expect(result.ok).toBe(true);
		const last = snapshots[snapshots.length - 1];
		// One line only (no duplicate at tool_execution_start), detail filled in.
		expect(last).toEqual([
			{ kind: "toolStart", text: "→ [edit] src/a.ts" },
			{ kind: "toolOutput", text: "edited" },
		]);
	});

	it("fills the detail from toolcall_end when no delta revealed it", async () => {
		logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-stream-"));
		mocks.session = makeFakeSession(
			[
				mu({
					type: "toolcall_start",
					contentIndex: 0,
					partial: { content: [{ type: "toolCall", id: "call1", name: "read", arguments: {} }] },
				}),
				// A delta with no usable args yet (e.g. arguments arrive whole).
				mu({
					type: "toolcall_delta",
					contentIndex: 0,
					delta: '{"path"',
					partial: { content: [{ type: "toolCall", id: "call1", name: "read", arguments: {} }] },
				}),
				mu({
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: { type: "toolCall", id: "call1", name: "read", arguments: { path: "src/b.ts" } },
					partial: { content: [] },
				}),
				{ type: "tool_execution_start", toolCallId: "call1", toolName: "read", args: { path: "src/b.ts" } },
				{ type: "tool_execution_end", toolCallId: "call1", toolName: "read", result: {}, isError: false },
			],
			[finalAssistant],
		);

		const snapshots: TranscriptBlock[][] = [];
		const result = await executeChildTask("task", {
			taskId: "t-stream-2",
			cwd: "/tmp",
			scope: "project",
			transcriptLogDir: logDir,
			onTranscript: (b) => snapshots.push(b),
		});

		expect(result.ok).toBe(true);
		expect(snapshots[snapshots.length - 1]).toEqual([{ kind: "toolStart", text: "→ [read] src/b.ts" }]);
	});

	it("emits the full line at tool_execution_start for calls never seen streaming", async () => {
		logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-stream-"));
		mocks.session = makeFakeSession(
			[
				{ type: "tool_execution_start", toolCallId: "call9", toolName: "bash", args: { command: "ls" } },
				{ type: "tool_execution_end", toolCallId: "call9", toolName: "bash", result: {}, isError: false },
			],
			[finalAssistant],
		);

		const snapshots: TranscriptBlock[][] = [];
		const result = await executeChildTask("task", {
			taskId: "t-stream-3",
			cwd: "/tmp",
			scope: "project",
			transcriptLogDir: logDir,
			onTranscript: (b) => snapshots.push(b),
		});

		expect(result.ok).toBe(true);
		expect(snapshots[snapshots.length - 1]).toEqual([{ kind: "toolStart", text: "→ [bash] $ ls" }]);
	});

	it("recovers when toolcall_start carries no name: full line at toolcall_end", async () => {
		logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-stream-"));
		mocks.session = makeFakeSession(
			[
				mu({
					type: "toolcall_start",
					contentIndex: 0,
					partial: { content: [{ type: "toolCall", id: "call1", name: "", arguments: {} }] },
				}),
				mu({
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: { type: "toolCall", id: "call1", name: "read", arguments: { path: "src/c.ts" } },
					partial: { content: [] },
				}),
				{ type: "tool_execution_start", toolCallId: "call1", toolName: "read", args: { path: "src/c.ts" } },
				{ type: "tool_execution_end", toolCallId: "call1", toolName: "read", result: {}, isError: false },
			],
			[finalAssistant],
		);

		const snapshots: TranscriptBlock[][] = [];
		const result = await executeChildTask("task", {
			taskId: "t-stream-5",
			cwd: "/tmp",
			scope: "project",
			transcriptLogDir: logDir,
			onTranscript: (b) => snapshots.push(b),
		});

		expect(result.ok).toBe(true);
		// One line, emitted at toolcall_end; tool_execution_start did not
		// duplicate it (the id was registered at toolcall_end).
		expect(snapshots[snapshots.length - 1]).toEqual([{ kind: "toolStart", text: "→ [read] src/c.ts" }]);
	});

	it("keeps consecutive streamed calls on their own lines", async () => {
		logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-stream-"));
		mocks.session = makeFakeSession(
			[
				mu({
					type: "toolcall_start",
					contentIndex: 0,
					partial: { content: [{ type: "toolCall", id: "call1", name: "read", arguments: {} }] },
				}),
				mu({
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: { type: "toolCall", id: "call1", name: "read", arguments: { path: "a.ts" } },
					partial: { content: [] },
				}),
				mu({
					type: "toolcall_start",
					contentIndex: 1,
					partial: {
						content: [
							{ type: "toolCall", id: "call1", name: "read", arguments: { path: "a.ts" } },
							{ type: "toolCall", id: "call2", name: "write", arguments: {} },
						],
					},
				}),
				mu({
					type: "toolcall_end",
					contentIndex: 1,
					toolCall: { type: "toolCall", id: "call2", name: "write", arguments: { path: "b.ts" } },
					partial: {
						content: [
							{ type: "toolCall", id: "call1", name: "read", arguments: { path: "a.ts" } },
							{ type: "toolCall", id: "call2", name: "write", arguments: { path: "b.ts" } },
						],
					},
				}),
				{ type: "tool_execution_start", toolCallId: "call1", toolName: "read", args: { path: "a.ts" } },
				{ type: "tool_execution_end", toolCallId: "call1", toolName: "read", result: {}, isError: false },
				{ type: "tool_execution_start", toolCallId: "call2", toolName: "write", args: { path: "b.ts" } },
				{ type: "tool_execution_end", toolCallId: "call2", toolName: "write", result: {}, isError: false },
			],
			[finalAssistant],
		);

		const snapshots: TranscriptBlock[][] = [];
		const result = await executeChildTask("task", {
			taskId: "t-stream-4",
			cwd: "/tmp",
			scope: "project",
			transcriptLogDir: logDir,
			onTranscript: (b) => snapshots.push(b),
		});

		expect(result.ok).toBe(true);
		expect(snapshots[snapshots.length - 1]).toEqual([
			{ kind: "toolStart", text: "→ [read] a.ts" },
			{ kind: "toolStart", text: "→ [write] b.ts" },
		]);
	});
});