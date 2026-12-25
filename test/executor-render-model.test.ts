/**
 * Render-model tests (T-028.2): the pure RenderModelBuilder (merging,
 * ordering, per-call data updates from the event sequence) plus the
 * executeChildTask wiring with a mocked Pi SDK — a fake session replays
 * scripted events during prompt() and the emitted snapshots are checked.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { RenderModelBuilder } from "../src/executor.js";
import type { RenderModelSnapshot } from "../src/executor.js";

describe("RenderModelBuilder (pure)", () => {
	it("merges consecutive thinking/text deltas and splits on kind changes", () => {
		const b = new RenderModelBuilder("/cwd");
		b.appendText("thinking", "ab");
		b.appendText("thinking", "cd");
		b.appendText("text", "hi");
		b.appendText("thinking", "back");
		expect(b.snapshot().items).toEqual([
			{ kind: "thinking", text: "abcd" },
			{ kind: "text", text: "hi" },
			{ kind: "thinking", text: "back" },
		]);
	});

	it("ignores empty deltas", () => {
		const b = new RenderModelBuilder("/cwd");
		b.appendText("text", "");
		expect(b.snapshot().items).toEqual([]);
	});

	it("records per-call render data through a full event sequence", () => {
		const b = new RenderModelBuilder("/scratch-1");
		b.toolCallBegin("c1", "bash", { command: "ls" });
		b.toolCallBegin("c1", "bash", { command: "ls -la" });
		b.toolCallEnd("c1", "bash", { command: "ls -la" });
		b.executionStart("c1", "bash", { command: "ls -la" });
		b.executionUpdate("c1", { command: "ls -la" }, { content: [{ type: "text", text: "a\n" }] });
		b.executionEnd("c1", "bash", { content: [{ type: "text", text: "a\nb\n" }] }, false);

		const snap = b.snapshot();
		expect(snap.items).toEqual([{ kind: "tool", toolCallId: "c1" }]);
		expect(snap.toolCalls.get("c1")).toEqual({
			toolName: "bash",
			args: { command: "ls -la" },
			cwd: "/scratch-1",
			executionStarted: true,
			argsComplete: true,
			isPartial: false,
			isError: false,
			result: { content: [{ type: "text", text: "a\nb\n" }] },
		});
	});

	it("marks partial state during streaming updates", () => {
		const b = new RenderModelBuilder("/cwd");
		b.executionUpdate("c1", {}, { content: [] });
		let data = b.snapshot().toolCalls.get("c1")!;
		expect(data).toMatchObject({ isPartial: true, argsComplete: false, executionStarted: false });
		b.executionEnd("c1", "read", { content: [] }, true);
		data = b.snapshot().toolCalls.get("c1")!;
		expect(data).toMatchObject({ isPartial: false, argsComplete: true, isError: true });
	});

	it("positions a tool item where the call first became visible", () => {
		const b = new RenderModelBuilder("/cwd");
		b.appendText("text", "before ");
		b.toolCallBegin("c1", "read", { path: "a" });
		b.appendText("text", "after");
		b.toolCallEnd("c2", "write", { path: "b" });
		expect(b.snapshot().items).toEqual([
			{ kind: "text", text: "before " },
			{ kind: "tool", toolCallId: "c1" },
			{ kind: "text", text: "after" },
			{ kind: "tool", toolCallId: "c2" },
		]);
	});

	it("snapshots are independent copies and versions increment", () => {
		const b = new RenderModelBuilder("/cwd");
		b.toolCallBegin("c1", "read", { path: "a" });
		const first = b.snapshot();
		b.toolCallEnd("c1", "read", { path: "a" });
		const second = b.snapshot();
		expect(second.version).toBe(first.version + 1);
		// The earlier snapshot must not see the later mutation.
		expect(first.toolCalls.get("c1")!.argsComplete).toBe(false);
		expect(second.toolCalls.get("c1")!.argsComplete).toBe(true);
		// Item list copies too.
		first.items.push({ kind: "text", text: "x" });
		expect(b.snapshot().items).toHaveLength(1);
	});
});

const mocks = vi.hoisted(() => ({
	session: null as any,
}));

vi.mock("@mariozechner/pi-coding-agent", () => ({
	DefaultResourceLoader: class {
		constructor(_opts: unknown) {}
		async reload() {}
	},
	SessionManager: { inMemory: () => ({}) },
	createAgentSession: async () => ({ session: mocks.session }),
	getAgentDir: () => "/tmp/pi-task-delegation-test-agent-dir",
}));

import { executeChildTask } from "../src/executor.js";

function makeFakeSession(events: any[], messages: any[] = [], delayMs = 0): any {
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
			for (const e of events) {
				listeners.slice().forEach((cb) => cb(e));
				// Pace events so the executor's coalesced flush (~10/s) has a
				// chance to emit intermediate snapshots.
				if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
			}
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

const mu = (assistantMessageEvent: any) => ({ type: "message_update", assistantMessageEvent });

let logDir: string;
afterEach(() => {
	if (logDir) fs.rmSync(logDir, { recursive: true, force: true });
});

describe("executeChildTask render-model emission (mocked SDK)", () => {
	it("emits tool call+result data and thinking/text items, versions increment", async () => {
		logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-rm-"));
		mocks.session = makeFakeSession(
			[
				mu({ type: "thinking_delta", delta: "hmm " }),
				mu({ type: "thinking_delta", delta: "yes" }),
				mu({
					type: "toolcall_start",
					contentIndex: 0,
					partial: { content: [{ type: "toolCall", id: "call1", name: "bash", arguments: {} }] },
				}),
				mu({
					type: "toolcall_delta",
					contentIndex: 0,
					delta: '{"command":"ls -la",',
					partial: { content: [{ type: "toolCall", id: "call1", name: "bash", arguments: { command: "ls -la" } }] },
				}),
				mu({
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: { type: "toolCall", id: "call1", name: "bash", arguments: { command: "ls -la" } },
					partial: { content: [] },
				}),
				{ type: "tool_execution_start", toolCallId: "call1", toolName: "bash", args: { command: "ls -la" } },
				{
					type: "tool_execution_update",
					toolCallId: "call1",
					toolName: "bash",
					args: { command: "ls -la" },
					partialResult: { content: [{ type: "text", text: "file.txt\n" }] },
				},
				{
					type: "tool_execution_end",
					toolCallId: "call1",
					toolName: "bash",
					result: { content: [{ type: "text", text: "file.txt\ndone\n" }] },
					isError: true,
				},
				mu({ type: "text_delta", delta: "all done" }),
			],
			[finalAssistant],
			120,
		);

		const models: RenderModelSnapshot[] = [];
		const result = await executeChildTask("task", {
			taskId: "t-rm-1",
			cwd: "/tmp",
			scope: "project",
			transcriptLogDir: logDir,
			onRenderModel: (m) => models.push(m),
		});

		expect(result.ok).toBe(true);
		expect(models.length).toBeGreaterThan(1);
		// Versions strictly increment across flushes.
		for (let i = 1; i < models.length; i++) {
			expect(models[i].version).toBeGreaterThan(models[i - 1].version);
		}
		const last = models[models.length - 1];
		expect(last.items).toEqual([
			{ kind: "thinking", text: "hmm yes" },
			{ kind: "tool", toolCallId: "call1" },
			{ kind: "text", text: "all done" },
		]);
		expect(last.toolCalls.get("call1")).toEqual({
			toolName: "bash",
			args: { command: "ls -la" },
			cwd: "/tmp",
			executionStarted: true,
			argsComplete: true,
			isPartial: false,
			isError: true,
			result: { content: [{ type: "text", text: "file.txt\ndone\n" }] },
		});
		// An intermediate snapshot showed the partial state.
		const partial = models.find((m) => m.toolCalls.get("call1")?.isPartial);
		expect(partial).toBeDefined();
		expect(partial!.toolCalls.get("call1")!.isError).toBe(false);
	});

	it("creates a render item at tool_execution_start for calls never seen streaming, and passes the scratch cwd for isolated scope", async () => {
		logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-rm-"));
		mocks.session = makeFakeSession(
			[
				{ type: "tool_execution_start", toolCallId: "call9", toolName: "read", args: { path: "x.ts" } },
				{ type: "tool_execution_end", toolCallId: "call9", toolName: "read", result: { content: [] }, isError: false },
			],
			[finalAssistant],
		);

		const models: RenderModelSnapshot[] = [];
		const result = await executeChildTask("task", {
			taskId: "t-rm-2",
			cwd: "/tmp",
			scope: "project",
			transcriptLogDir: logDir,
			onRenderModel: (m) => models.push(m),
		});

		expect(result.ok).toBe(true);
		const last = models[models.length - 1];
		expect(last.items).toEqual([{ kind: "tool", toolCallId: "call9" }]);
		expect(last.toolCalls.get("call9")).toMatchObject({
			toolName: "read",
			cwd: "/tmp",
			executionStarted: true,
			isPartial: false,
		});
	});
});