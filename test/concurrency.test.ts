/**
 * Concurrency tests for parallel delegate execution.
 *
 * The Pi agent loop runs multiple tool calls from one assistant message in
 * parallel by default; these tests prove the delegate tool has no hidden
 * serialisation (shared state, locks, singletons). A mocked SDK plus a
 * two-party barrier forces both children to be in flight before either may
 * complete: if execution were serialised, the first child would block on the
 * barrier forever and the test would time out.
 *
 * Test-harness caveat: vitest's `vi.mock` factory is invoked behind a shared
 * callstack guard that explicitly does not support concurrent dynamic imports
 * of the same mocked module ("this will not work if user does
 * Promise.all(import(), import())" — vitest executor source). The executor
 * lazily `await import("@mariozechner/pi-coding-agent")`, so the second
 * delegate is started only after the first has created its session
 * (`vi.waitFor` below), keeping the two imports from racing. This serialises
 * the SDK import only — not delegate execution — and does not reflect
 * production behaviour, where the real SDK is a plain cached Node import and
 * concurrent imports are safe.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { executeChildTask } from "../src/executor.js";

/** Shared state, hoisted so the vi.mock factory can reference it. */
const h = vi.hoisted(() => {
	const state = {
		sessions: [] as Array<{ cwd: string; tasks: string[]; disposed: number }>,
		arrived: 0,
		release: (() => {}) as () => void,
		gate: Promise.resolve(),
		reset() {
			this.sessions = [];
			this.arrived = 0;
			this.gate = new Promise<void>((resolve) => {
				this.release = resolve;
			});
		},
		/** Two-party barrier: blocks until a second caller arrives. */
		async arrive() {
			this.arrived += 1;
			if (this.arrived >= 2) this.release();
			await this.gate;
		},
	};
	return state;
});

vi.mock("@mariozechner/pi-coding-agent", () => {
	class FakeSession {
		cwd: string;
		tasks: string[] = [];
		messages: any[] = [];
		disposed = 0;
		// Mirrors the real session: built-ins plus the `delegate` tool
		// (registered by this extension) are active at creation time.
		activeToolNames = ["read", "bash", "edit", "write", "delegate"];
		private subscribers = new Set<(event: any) => void>();
		constructor(cwd: string) {
			this.cwd = cwd;
		}
		subscribe(cb: (event: any) => void) {
			this.subscribers.add(cb);
			return () => {
				this.subscribers.delete(cb);
			};
		}
		async prompt(task: string) {
			this.tasks.push(task);
			// Both delegates must overlap in time before either completes.
			await h.arrive();
			this.messages = [
				{
					role: "assistant",
					content: [{ type: "text", text: `done: ${task}` }],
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
		}
	}
	return {
		DefaultResourceLoader: class {
			constructor(_opts: any) {}
			async reload() {}
		},
		SessionManager: { inMemory: () => ({}) },
		getAgentDir: () => path.join(os.tmpdir(), "pi-delegate-test-agent-dir"),
		createAgentSession: async (opts: any) => {
			const session = new FakeSession(opts.cwd);
			h.sessions.push(session);
			return { session };
		},
	};
});

describe("parallel delegate execution", () => {
	beforeEach(() => {
		h.reset();
	});

	it("runs two isolated delegates concurrently with independent scratch dirs", async () => {
		const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-delegate-conc-"));
		try {
			const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-delegate-proj-"));
			const common = {
				cwd: projectDir,
				scope: "isolated" as const,
				scratchLifecycle: "retain" as const,
				scratchConfig: { scratchBaseDir: baseDir },
			};
			const first = executeChildTask("task one", { ...common, taskId: "conc-alpha" });
			// Serialise the mocked SDK import (see file-header caveat); the
			// barrier below still forces genuine execution overlap.
			await vi.waitFor(() => expect(h.sessions.length).toBe(1));
			const [r1, r2] = await Promise.all([
				first,
				executeChildTask("task two", { ...common, taskId: "conc-beta" }),
			]);

			// Both completed successfully with their own answers.
			expect(r1.ok).toBe(true);
			expect(r2.ok).toBe(true);
			expect(r1.output).toContain("task one");
			expect(r2.output).toContain("task two");

			// Independent scratch directories, both retained.
			expect(r1.scratchPath).not.toBe(r2.scratchPath);
			expect(r1.scratchPath).toBe(path.join(baseDir, "conc-alpha"));
			expect(r2.scratchPath).toBe(path.join(baseDir, "conc-beta"));
			for (const p of [r1.scratchPath!, r2.scratchPath!]) {
				expect(fs.existsSync(p!)).toBe(true);
			}

			// Each child saw exactly its own task and its own session.
			expect(h.sessions.length).toBe(2);
			const allTasks = h.sessions.flatMap((s) => s.tasks);
			expect([...allTasks].sort()).toEqual(["task one", "task two"]);
			expect(h.sessions.every((s) => s.cwd.startsWith(baseDir))).toBe(true);
			expect(h.sessions.every((s) => s.disposed === 1)).toBe(true);
		} finally {
			fs.rmSync(baseDir, { recursive: true, force: true });
		}
	});

	it("runs two project-scope delegates concurrently against the shared cwd", async () => {
		const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-delegate-proj2-"));
		try {
			const common = { cwd: projectDir, scope: "project" as const };
			const first = executeChildTask("research A", { ...common, taskId: "proj-alpha" });
			// Serialise the mocked SDK import (see file-header caveat); the
			// barrier below still forces genuine execution overlap.
			await vi.waitFor(() => expect(h.sessions.length).toBe(1));
			const [r1, r2] = await Promise.all([
				first,
				executeChildTask("research B", { ...common, taskId: "proj-beta" }),
			]);

			expect(r1.ok).toBe(true);
			expect(r2.ok).toBe(true);
			expect(r1.output).toContain("research A");
			expect(r2.output).toContain("research B");

			// Two independent sessions, both on the project cwd, no scratch.
			expect(h.sessions.length).toBe(2);
			expect(h.sessions.every((s) => s.cwd === projectDir)).toBe(true);
			expect(r1.scratchPath).toBeUndefined();
			expect(r2.scratchPath).toBeUndefined();
		} finally {
			fs.rmSync(projectDir, { recursive: true, force: true });
		}
	});
});