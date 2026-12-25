/**
 * Tests for the child session's tool access:
 * - no `tools` allow-list is passed to createAgentSession — an allow-list
 *   filters the whole tool registry and would block extension tools
 *   (e.g. pi-mcp's MCP tools);
 * - the `delegate` tool is deactivated in the child (no recursive
 *   delegation), while every other tool stays active.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const mocks = vi.hoisted(() => ({
	session: null as any,
	createOptions: null as any,
}));

vi.mock("@mariozechner/pi-coding-agent", () => ({
	DefaultResourceLoader: class {
		// eslint-disable-next-line @typescript-eslint/no-unused-vars
		constructor(_opts: unknown) {}
		async reload() {}
	},
	SessionManager: { inMemory: () => ({}) },
	createAgentSession: async (options: any) => {
		mocks.createOptions = options;
		return { session: mocks.session };
	},
	getAgentDir: () => "/tmp/pi-task-delegation-test-agent-dir",
}));

import { executeChildTask } from "../src/executor.js";

let logDir: string;
afterEach(() => {
	if (logDir) fs.rmSync(logDir, { recursive: true, force: true });
});

/** Fake session that records the active-tool set the executor leaves behind. */
function makeFakeSession(initialActive: string[]) {
	const listeners: Array<(e: any) => void> = [];
	let active = [...initialActive];
	return {
		messages: [
			{
				role: "assistant",
				content: [{ type: "text", text: "done" }],
				stopReason: "stop",
			},
		],
		subscribe(cb: (e: any) => void) {
			listeners.push(cb);
			return () => {
				const i = listeners.indexOf(cb);
				if (i >= 0) listeners.splice(i, 1);
			};
		},
		async prompt(_task: string) {},
		abort: async () => {},
		dispose: () => {},
		extensionRunner: undefined,
		getActiveToolNames: () => [...active],
		setActiveToolsByName: (names: string[]) => {
			active = [...names];
		},
		get finalActiveToolNames() {
			return [...active];
		},
	};
}

function run(taskId: string, initialActive: string[]) {
	logDir = fs.mkdtempSync(path.join(os.tmpdir(), "tool-access-"));
	mocks.createOptions = null;
	mocks.session = makeFakeSession(initialActive);
	return executeChildTask("do the thing", {
		taskId,
		cwd: logDir,
		scope: "project",
		transcriptLogDir: logDir,
	});
}

describe("child session tool access", () => {
	it("passes no tools allow-list to createAgentSession", async () => {
		await run("no-allowlist", ["read", "delegate"]);
		expect(mocks.createOptions.tools).toBeUndefined();
	});

	it("deactivates delegate but keeps built-ins and MCP tools active", async () => {
		const result = await run("strip-delegate", [
			"read",
			"bash",
			"edit",
			"write",
			"delegate",
			"mcp__rea__search",
			"mcp__rea__call",
		]);
		expect(result.ok).toBe(true);
		const active = (mocks.session as any).finalActiveToolNames as string[];
		expect(active).not.toContain("delegate");
		expect(active).toEqual(
			expect.arrayContaining(["read", "bash", "edit", "write", "mcp__rea__search", "mcp__rea__call"]),
		);
	});

	it("leaves the tool set untouched when delegate is not active", async () => {
		const result = await run("no-delegate", ["read", "bash"]);
		expect(result.ok).toBe(true);
		expect((mocks.session as any).finalActiveToolNames).toEqual(["read", "bash"]);
	});
});