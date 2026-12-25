/**
 * Lifecycle tests for child-session teardown.
 *
 * AgentSession.dispose() does not emit session_shutdown (only
 * AgentSessionRuntime.dispose() does), so extensions that spawn subprocesses
 * on session events (e.g. pi-mcp's MCP servers) would otherwise leak one
 * process per configured server per delegate. executeChildTask must mirror
 * the runtime: emit session_shutdown (reason "quit") on the child's
 * extensionRunner before dispose(). See earendil-works/pi#12797.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { executeChildTask } from "../src/executor.js";

/** Shared state, hoisted so the vi.mock factory can reference it. */
const h = vi.hoisted(() => ({
	events: [] as string[],
	emitShouldThrow: false,
	hasShutdownHandlers: true,
	runnerExists: true,
	reset() {
		this.events = [];
		this.emitShouldThrow = false;
		this.hasShutdownHandlers = true;
		this.runnerExists = true;
	},
}));

vi.mock("@mariozechner/pi-coding-agent", () => {
	class FakeExtensionRunner {
		hasHandlers(eventType: string) {
			return h.hasShutdownHandlers && eventType === "session_shutdown";
		}
		async emit(event: any) {
			if (h.emitShouldThrow) throw new Error("emit failed");
			h.events.push(`emit:${event.type}:${event.reason}`);
		}
	}
	class FakeSession {
		extensionRunner: any;
		messages: any[] = [];
		disposed = 0;
		// Mirrors the real session: built-ins plus the `delegate` tool
		// (registered by this extension) are active at creation time.
		activeToolNames = ["read", "bash", "edit", "write", "delegate"];
		constructor() {
			this.extensionRunner = h.runnerExists ? new FakeExtensionRunner() : undefined;
		}
		subscribe(_cb: any) {
			return () => {};
		}
		async prompt(_task: string) {
			this.messages = [
				{
					role: "assistant",
					content: [{ type: "text", text: "done" }],
					stopReason: "stop",
				},
			];
		}
		abort() {}
		getActiveToolNames() {
			return [...this.activeToolNames];
		}
		setActiveToolsByName(names: string[]) {
			this.activeToolNames = [...names];
		}
		dispose() {
			this.disposed += 1;
			h.events.push("dispose");
		}
	}
	return {
		DefaultResourceLoader: class {
			constructor(_opts: any) {}
			async reload() {}
		},
		SessionManager: { inMemory: () => ({}) },
		getAgentDir: () => path.join(os.tmpdir(), "pi-delegate-shutdown-test-agent-dir"),
		createAgentSession: async () => ({ session: new FakeSession() }),
	};
});

describe("child session shutdown lifecycle", () => {
	let projectDir: string;

	beforeEach(() => {
		h.reset();
		projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-delegate-shutdown-"));
	});

	afterEach(() => {
		vi.restoreAllMocks();
		fs.rmSync(projectDir, { recursive: true, force: true });
	});

	const runDelegate = () =>
		executeChildTask("task", { taskId: "shutdown-test", cwd: projectDir, scope: "project" });

	it("emits session_shutdown (reason quit) before disposing the child session", async () => {
		const result = await runDelegate();

		expect(result.ok).toBe(true);
		expect(h.events).toEqual(["emit:session_shutdown:quit", "dispose"]);
	});

	it("still disposes when the shutdown emit fails, and logs the failure", async () => {
		h.emitShouldThrow = true;
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		const result = await runDelegate();

		// The delegate outcome is unaffected by the lifecycle failure.
		expect(result.ok).toBe(true);
		expect(h.events).toEqual(["dispose"]);
		expect(errSpy).toHaveBeenCalledTimes(1);
		expect(String(errSpy.mock.calls[0]?.[0])).toContain("session_shutdown");
	});

	it("skips the emit when no session_shutdown handlers are registered", async () => {
		h.hasShutdownHandlers = false;

		const result = await runDelegate();

		expect(result.ok).toBe(true);
		expect(h.events).toEqual(["dispose"]);
	});

	it("tolerates sessions without an extensionRunner (older SDK)", async () => {
		h.runnerExists = false;

		const result = await runDelegate();

		expect(result.ok).toBe(true);
		expect(h.events).toEqual(["dispose"]);
	});
});