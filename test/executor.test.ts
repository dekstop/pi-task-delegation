import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	appendPartialTranscript,
	buildDelegateFraming,
	classifyOutcome,
	executeChildTask,
	extractFinalAssistantText,
	finalizeChildOutcome,
	type AgentMessageLike,
} from "../src/executor.js";

describe("buildDelegateFraming", () => {
	it("frames the child as a delegate with an authoritative task", () => {
		const framing = buildDelegateFraming("project");
		expect(framing).toMatch(/delegate/i);
		expect(framing).toMatch(/fresh/i);
		expect(framing).toMatch(/authoritative/i);
		expect(framing).toMatch(/concise/i);
	});

	it("omits isolated-scope instructions for project scope", () => {
		const framing = buildDelegateFraming("project");
		expect(framing).not.toMatch(/isolated directory/i);
		expect(framing).not.toMatch(/no access to the project/i);
	});

	it("includes isolated-scope instructions for isolated scope", () => {
		const framing = buildDelegateFraming("isolated");
		expect(framing).toMatch(/isolated directory/i);
		expect(framing).toMatch(/no access to the project/i);
	});
});

describe("extractFinalAssistantText", () => {
	it("returns '' for an empty conversation", () => {
		expect(extractFinalAssistantText([])).toBe("");
	});

	it("returns '' when there is no assistant message", () => {
		const messages: AgentMessageLike[] = [{ role: "user", content: "hello" }];
		expect(extractFinalAssistantText(messages)).toBe("");
	});

	it("joins the text parts of the final assistant message", () => {
		const messages: AgentMessageLike[] = [
			{ role: "user", content: "task" },
			{
				role: "assistant",
				content: [
					{ type: "text", text: "Done. " },
					{ type: "thinking", thinking: "..." },
					{ type: "toolCall", name: "bash" },
					{ type: "text", text: "All tests pass." },
				],
				stopReason: "stop",
			},
		];
		expect(extractFinalAssistantText(messages)).toBe("Done. All tests pass.");
	});

	it("uses the last assistant message when there are several", () => {
		const messages: AgentMessageLike[] = [
			{ role: "assistant", content: [{ type: "text", text: "first" }], stopReason: "stop" },
			{ role: "toolResult", content: [] },
			{ role: "assistant", content: [{ type: "text", text: "second" }], stopReason: "stop" },
		];
		expect(extractFinalAssistantText(messages)).toBe("second");
	});

	it("returns '' when the final assistant message has no text parts", () => {
		const messages: AgentMessageLike[] = [
			{
				role: "assistant",
				content: [{ type: "toolCall", name: "bash" }],
				stopReason: "toolUse",
			},
		];
		expect(extractFinalAssistantText(messages)).toBe("");
	});

	it("returns '' when the assistant content is not an array", () => {
		const messages: AgentMessageLike[] = [{ role: "assistant", content: "weird" }];
		expect(extractFinalAssistantText(messages)).toBe("");
	});
});

describe("classifyOutcome", () => {
	it("treats a rejected prompt as an error", () => {
		expect(classifyOutcome({ promptError: "boom" })).toEqual({ ok: false, error: "boom" });
	});

	it("treats a missing assistant message as an error", () => {
		const r = classifyOutcome({ promptError: undefined, lastAssistant: null });
		expect(r.ok).toBe(false);
		expect(r.error).toBeTruthy();
	});

	it("treats stopReason 'error' as a failure using errorMessage", () => {
		const r = classifyOutcome({
			lastAssistant: { role: "assistant", content: [], stopReason: "error", errorMessage: "model exploded" },
		});
		expect(r).toEqual({ ok: false, stopReason: "error", error: "model exploded" });
	});

	it("falls back to a generic message when errorMessage is absent", () => {
		const r = classifyOutcome({
			lastAssistant: { role: "assistant", content: [], stopReason: "error" },
		});
		expect(r.ok).toBe(false);
		expect(r.error).toBeTruthy();
	});

	it("treats stopReason 'aborted' as an abort", () => {
		const r = classifyOutcome({
			lastAssistant: { role: "assistant", content: [], stopReason: "aborted" },
		});
		expect(r).toEqual({ ok: false, stopReason: "aborted", error: "aborted" });
	});

	it("treats stopReason 'length' as success (truncated)", () => {
		const r = classifyOutcome({
			lastAssistant: { role: "assistant", content: [], stopReason: "length" },
		});
		expect(r).toEqual({ ok: true, stopReason: "length" });
	});

	it("treats stopReason 'stop' and 'toolUse' as success", () => {
		expect(
			classifyOutcome({ lastAssistant: { role: "assistant", content: [], stopReason: "stop" } }),
		).toEqual({ ok: true, stopReason: "stop" });
		expect(
			classifyOutcome({ lastAssistant: { role: "assistant", content: [], stopReason: "toolUse" } }),
		).toEqual({ ok: true, stopReason: "toolUse" });
	});

	it("treats an unknown stopReason as an error", () => {
		const r = classifyOutcome({
			lastAssistant: { role: "assistant", content: [], stopReason: "mystery" },
		});
		expect(r.ok).toBe(false);
		expect(r.error).toMatch(/mystery/);
	});
});

describe("executeChildTask (SDK-free paths)", () => {
	it("returns aborted immediately when the signal is already aborted", async () => {
		const controller = new AbortController();
		controller.abort();
		const result = await executeChildTask("task", {
			taskId: "t1",
			cwd: "/tmp",
			scope: "project",
			signal: controller.signal,
		});
		expect(result.ok).toBe(false);
		expect(result.error).toBe("aborted");
		expect(result.stopReason).toBe("aborted");
		expect(result.scope).toBe("project");
	});

	it("returns aborted with isolated scope", async () => {
		const controller = new AbortController();
		controller.abort();
		const result = await executeChildTask("task", {
			taskId: "t1",
			cwd: "/tmp",
			scope: "isolated",
			signal: controller.signal,
		});
		expect(result.ok).toBe(false);
		expect(result.error).toBe("aborted");
		expect(result.scope).toBe("isolated");
	});

	it("returns a useful error when scratch creation fails (isolated scope)", async () => {
		const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-scratch-"));
		try {
			const result = await executeChildTask("task", {
				taskId: "../evil",
				cwd: "/tmp",
				scope: "isolated",
				scratchConfig: { scratchBaseDir: baseDir },
			});
			expect(result.ok).toBe(false);
			expect(result.error).toBeTruthy();
			expect(result.scope).toBe("isolated");
		} finally {
			fs.rmSync(baseDir, { recursive: true, force: true });
		}
	});

	it("reports progress via onStatus", async () => {
		const statuses: string[] = [];
		const controller = new AbortController();
		controller.abort();
		await executeChildTask("task", {
			taskId: "t1",
			cwd: "/tmp",
			scope: "project",
			signal: controller.signal,
			onStatus: (s) => statuses.push(s),
		});
		expect(statuses).toContain("done");
	});

	it("produces no transcript log when the run aborts before any output", async () => {
		const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-tlog-"));
		try {
			const controller = new AbortController();
			controller.abort();
			const result = await executeChildTask("task", {
				taskId: "t1",
				cwd: "/tmp",
				scope: "project",
				signal: controller.signal,
				transcriptLogDir: logDir,
			});
			expect(result.transcriptPath).toBeUndefined();
			expect(fs.readdirSync(logDir)).toEqual([]);
		} finally {
			fs.rmSync(logDir, { recursive: true, force: true });
		}
	});
});

describe("appendPartialTranscript", () => {
	it("returns the error unchanged when there is no transcript", () => {
		expect(appendPartialTranscript("boom", "")).toBe("boom");
		expect(appendPartialTranscript("boom", "   \n  ")).toBe("boom");
	});

	it("appends the full transcript when it fits", () => {
		const r = appendPartialTranscript("boom", "line 1\nline 2", 30);
		expect(r).toBe("boom\n\nPartial delegate transcript (tail):\nline 1\nline 2");
	});

	it("keeps only the tail and notes the omitted lines when truncated", () => {
		const live = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");
		const r = appendPartialTranscript("boom", live, 30);
		expect(r).toContain("(10 earlier lines omitted)");
		expect(r).toContain("line 11");
		expect(r).toContain("line 40");
		expect(r).not.toContain("line 10\n");
	});
});

describe("finalizeChildOutcome", () => {
	it("passes a normal success through unchanged", () => {
		const r = finalizeChildOutcome({
			classified: { ok: true, stopReason: "stop" },
			output: "All done.",
			liveTranscript: "→ [bash] $ ls",
		});
		expect(r).toEqual({ ok: true, output: "All done." });
	});

	it("attaches the live transcript tail to a failure", () => {
		const r = finalizeChildOutcome({
			classified: { ok: false, error: "model exploded" },
			output: "",
			liveTranscript: "→ [read] src/x.ts\nsome tool output",
		});
		expect(r.ok).toBe(false);
		expect(r.error).toContain("model exploded");
		expect(r.error).toContain("Partial delegate transcript");
		expect(r.error).toContain("some tool output");
	});

	it("treats a length stop with empty output as a failure, not a silent success", () => {
		const r = finalizeChildOutcome({
			classified: { ok: true, stopReason: "length" },
			output: "",
			liveTranscript: "→ [bash] $ heavy command",
		});
		expect(r.ok).toBe(false);
		expect(r.error).toMatch(/context\/length limit/);
		expect(r.error).toContain("heavy command");
	});

	it("treats whitespace-only output after a length stop as a failure", () => {
		const r = finalizeChildOutcome({
			classified: { ok: true, stopReason: "length" },
			output: "   \n ",
		});
		expect(r.ok).toBe(false);
	});

	it("flags partial output after a length stop as incomplete rather than dropping it", () => {
		const r = finalizeChildOutcome({
			classified: { ok: true, stopReason: "length" },
			output: "Partial findings...",
		});
		expect(r.ok).toBe(true);
		expect(r.output).toContain("[Warning: delegate hit its length limit");
		expect(r.output).toContain("Partial findings...");
	});

	it("flags empty output after a stop as a completion without a final answer", () => {
		// Local thinking models can stream their whole final response as
		// reasoning_content, leaving the committed message without text parts
		// (stopReason "stop"). The transcript log still shows the report —
		// never report that as an empty success, but don't cry failure
		// either: the work may be complete.
		const r = finalizeChildOutcome({
			classified: { ok: true, stopReason: "stop" },
			output: "",
			liveTranscript: "→ [bash] $ git commit -m 'done'\n## Final report\nAll done.",
		});
		expect(r.ok).toBe(true);
		expect(r.noFinalAnswer).toBe(true);
		expect(r.output).toContain("without producing a final text answer");
	});

	it("flags whitespace-only output after a toolUse stop the same way", () => {
		const r = finalizeChildOutcome({
			classified: { ok: true, stopReason: "toolUse" },
			output: "   \n ",
		});
		expect(r.ok).toBe(true);
		expect(r.noFinalAnswer).toBe(true);
	});
});
