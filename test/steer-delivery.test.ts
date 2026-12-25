/**
 * Tests for steering-message delivery tracking (DelegateHandle.onSteerSettled):
 * the callback must fire once the child's steering queue drains (the delegate
 * picked the message up), or once the run ends with messages still queued —
 * not before. Uses a mocked Pi SDK and a fake session the test can drive
 * event-by-event (queue_update events mirror what AgentSession emits when the
 * steering queue changes).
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

import { executeChildTask } from "../src/executor.js";
import type { DelegateHandle } from "../src/registry.js";

/** A fake session the test drives: manual steer recording, event emission, and a prompt the test releases. */
function makeFakeSession(): any {
	const listeners: Array<(e: any) => void> = [];
	let release: (() => void) | null = null;
	// Mirrors the real session: built-ins plus the `delegate` tool (registered
	// by this extension) are active at creation time.
	const toolState = { active: ["read", "bash", "edit", "write", "delegate"] as string[] };
	const session: any = {
		steerCalls: [] as string[],
		messages: [],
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
		emit(event: unknown) {
			for (const cb of listeners.slice()) cb(event);
		},
		async steer(text: string) {
			session.steerCalls.push(text);
		},
		prompt() {
			return new Promise<void>((resolve) => {
				release = resolve;
			});
		},
		releasePrompt() {
			release?.();
		},
		abort: async () => {},
		dispose: () => {},
		extensionRunner: undefined,
	};
	return session;
}

let logDir: string;
afterEach(() => {
	if (logDir) fs.rmSync(logDir, { recursive: true, force: true });
});

/** Start a run and wait until the steer handle is exposed. */
async function startRun(): Promise<{ handle: DelegateHandle; done: Promise<any> }> {
	logDir = fs.mkdtempSync(path.join(os.tmpdir(), "steer-delivery-"));
	mocks.session = makeFakeSession();
	let handle: DelegateHandle | undefined;
	const done = executeChildTask("task", {
		taskId: "t-steer-delivery",
		cwd: "/tmp",
		scope: "project",
		transcriptLogDir: logDir,
		onSessionReady: (h) => {
			handle = h;
		},
	});
	await vi.waitFor(() => {
		if (!handle) throw new Error("session not ready yet");
	});
	return { handle: handle!, done };
}

const queueUpdate = (steering: string[]) => ({ type: "queue_update", steering, followUp: [] });

describe("steer delivery tracking", () => {
	it("fires the settled callback when the steering queue drains", async () => {
		const { handle, done } = await startRun();
		await handle.steer("hello");
		let settled = 0;
		handle.onSteerSettled(() => settled++);

		// Queued but not yet picked up.
		mocks.session.emit(queueUpdate(["hello"]));
		expect(settled).toBe(0);

		// Picked up by the agent: the queue drains.
		mocks.session.emit(queueUpdate([]));
		expect(settled).toBe(1);

		mocks.session.releasePrompt();
		await done;
		// The run-end cleanup must not fire it twice.
		expect(settled).toBe(1);
	});

	it("waits for all queued messages to drain before firing", async () => {
		const { handle, done } = await startRun();
		await handle.steer("one");
		await handle.steer("two");
		let settled = 0;
		handle.onSteerSettled(() => settled++);

		mocks.session.emit(queueUpdate(["one", "two"]));
		expect(settled).toBe(0);
		mocks.session.emit(queueUpdate(["two"]));
		expect(settled).toBe(0);
		mocks.session.emit(queueUpdate([]));
		expect(settled).toBe(1);

		mocks.session.releasePrompt();
		await done;
		expect(settled).toBe(1);
	});

	it("fires on run end when messages were never delivered", async () => {
		const { handle, done } = await startRun();
		await handle.steer("hello");
		let settled = 0;
		handle.onSteerSettled(() => settled++);

		// The run finishes with the message still queued (e.g. aborted).
		mocks.session.releasePrompt();
		await done;
		expect(settled).toBe(1);
	});

	it("fires immediately when registered after delivery already drained the queue", async () => {
		const { handle, done } = await startRun();
		await handle.steer("hello");
		// Delivery races ahead of the registration.
		mocks.session.emit(queueUpdate([]));
		let settled = 0;
		handle.onSteerSettled(() => settled++);
		expect(settled).toBe(1);

		mocks.session.releasePrompt();
		await done;
		expect(settled).toBe(1);
	});

	it("does not fire for steers that were rejected before queueing", async () => {
		const { handle, done } = await startRun();
		// Simulate a rejected steer (e.g. extension command): nothing queued.
		mocks.session.steer = async () => {
			throw new Error("extension commands cannot be queued");
		};
		await expect(handle.steer("/oops")).rejects.toThrow("extension commands cannot be queued");
		let settled = 0;
		handle.onSteerSettled(() => settled++);
		// Nothing pending → immediate fire, no hang waiting for a drain.
		expect(settled).toBe(1);

		mocks.session.releasePrompt();
		await done;
		expect(settled).toBe(1);
	});
});