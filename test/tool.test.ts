import { describe, expect, it } from "vitest";
import { mapChildResultToText, formatDuration, runDelegateTask, splitResultMeta, truncateForHeader } from "../src/tool.js";
import type { ChildResult } from "../src/executor.js";

describe("mapChildResultToText", () => {
	it("returns the child's final text on success", () => {
		const result: ChildResult = { ok: true, scope: "project", output: "All done." };
		expect(mapChildResultToText(result)).toBe("All done.");
	});

	it("mentions a retained scratch path on success", () => {
		const result: ChildResult = { ok: true, scope: "isolated", output: "Done.", scratchPath: "/tmp/scratch/t1" };
		expect(mapChildResultToText(result)).toContain("Scratch retained at: /tmp/scratch/t1");
	});

	it("appends a scratch cleanup failure without obscuring the outcome", () => {
		const result: ChildResult = { ok: true, scope: "isolated", output: "Done.", scratchError: "rm failed" };
		const text = mapChildResultToText(result);
		expect(text).toContain("Done.");
		expect(text).toContain("scratch cleanup failed: rm failed");
	});

	it("falls back to a note when a successful child produced no text", () => {
		expect(mapChildResultToText({ ok: true, scope: "project", output: "" })).toBe(
			"(delegate completed without a final text response)",
		);
	});

	it("returns a useful error on failure", () => {
		const result: ChildResult = { ok: false, scope: "project", output: "", error: "model exploded" };
		expect(mapChildResultToText(result)).toBe("Delegate failed: model exploded");
	});

	it("appends a scratch error on failure without replacing the main error", () => {
		const result: ChildResult = { ok: false, scope: "isolated", output: "", error: "boom", scratchError: "mkdir failed" };
		const text = mapChildResultToText(result);
		expect(text).toContain("Delegate failed: boom");
		expect(text).toContain("Scratch error: mkdir failed");
	});

	it("mentions the transcript log path on success", () => {
		const result: ChildResult = { ok: true, scope: "project", output: "Done.", transcriptPath: "/tmp/pi-delegate-abc12.log" };
		const text = mapChildResultToText(result);
		expect(text.startsWith("Done.")).toBe(true);
		expect(text).toContain("[Delegate transcript: /tmp/pi-delegate-abc12.log]");
	});

	it("mentions the transcript log path on failure", () => {
		const result: ChildResult = { ok: false, scope: "project", output: "", error: "boom", transcriptPath: "/tmp/pi-delegate-abc12.log" };
		const text = mapChildResultToText(result);
		expect(text).toContain("Delegate failed: boom");
		expect(text).toContain("[Delegate transcript: /tmp/pi-delegate-abc12.log]");
	});

	it("keeps the no-text fallback alongside a transcript log path", () => {
		const result: ChildResult = { ok: true, scope: "project", output: "", transcriptPath: "/tmp/pi-delegate-abc12.log" };
		const text = mapChildResultToText(result);
		expect(text).toContain("(delegate completed without a final text response)");
		expect(text).toContain("[Delegate transcript: /tmp/pi-delegate-abc12.log]");
	});

	it("reports the run's wall time on success as a trailing Took line", () => {
		const result: ChildResult = { ok: true, scope: "project", output: "All done.", durationMs: 3210 };
		const text = mapChildResultToText(result);
		expect(text).toBe("All done.\nTook 3.2s");
	});

	it("reports the run's wall time on failure too", () => {
		const result: ChildResult = { ok: false, scope: "project", output: "", error: "boom", durationMs: 1000 };
		const text = mapChildResultToText(result);
		expect(text).toBe("Delegate failed: boom\nTook 1.0s");
	});

	it("omits the Took line when the child never ran (no duration)", () => {
		const result: ChildResult = { ok: false, scope: "project", output: "", error: "aborted" };
		expect(mapChildResultToText(result)).not.toContain("Took");
	});

	it("formats durations like pi's bash-tool footer for short runs, coarser units for long ones", () => {
		expect(formatDuration(0)).toBe("0.0s");
		expect(formatDuration(999)).toBe("1.0s");
		expect(formatDuration(12345)).toBe("12.3s");
		expect(formatDuration(59_000)).toBe("59.0s");
		expect(formatDuration(60_000)).toBe("1m 0s");
		expect(formatDuration(263_000)).toBe("4m 23s");
		expect(formatDuration(3_599_000)).toBe("59m 59s");
		expect(formatDuration(3_600_000)).toBe("1h 0m");
		expect(formatDuration(65_100_000)).toBe("18h 5m");
	});
});

describe("splitResultMeta", () => {
	it("strips the trailing metadata run and keeps the body", () => {
		const result: ChildResult = {
			ok: true,
			scope: "isolated",
			output: "All done.",
			scratchPath: "/tmp/s/t1",
			transcriptPath: "/tmp/pi-delegate-abc.log",
			scratchError: "rm failed",
		};
		const { body, metaLines } = splitResultMeta(mapChildResultToText(result));
		expect(body).toBe("All done.");
		expect(metaLines).toEqual([
			"Scratch retained at: /tmp/s/t1",
			"[Delegate transcript: /tmp/pi-delegate-abc.log]",
			"Warning: scratch cleanup failed: rm failed",
		]);
	});

	it("leaves text without metadata untouched", () => {
		const { body, metaLines } = splitResultMeta("Just output.\nSecond line.");
		expect(body).toBe("Just output.\nSecond line.");
		expect(metaLines).toEqual([]);
	});

	it("only strips the trailing run — meta-looking lines mid-body stay", () => {
		const text = "[Delegate transcript: fake]\nreal body";
		const { body, metaLines } = splitResultMeta(text);
		expect(body).toBe(text);
		expect(metaLines).toEqual([]);
	});

	it("strips the trailing Took line as metadata", () => {
		const result: ChildResult = {
			ok: true,
			scope: "project",
			output: "All done.",
			transcriptPath: "/tmp/pi-delegate-abc.log",
			durationMs: 65_400,
		};
		const { body, metaLines } = splitResultMeta(mapChildResultToText(result));
		expect(body).toBe("All done.");
		expect(metaLines).toEqual([
			"[Delegate transcript: /tmp/pi-delegate-abc.log]",
			"Took 1m 5s",
		]);
	});

	it("handles failure text with metadata", () => {
		const result: ChildResult = { ok: false, scope: "project", output: "", error: "boom", transcriptPath: "/tmp/pi-delegate-abc.log" };
		const { body, metaLines } = splitResultMeta(mapChildResultToText(result));
		expect(body).toBe("Delegate failed: boom");
		expect(metaLines).toEqual(["[Delegate transcript: /tmp/pi-delegate-abc.log]"]);
	});

	it("returns an empty body when the text is only metadata", () => {
		const { body, metaLines } = splitResultMeta("[Delegate transcript: /tmp/x.log]");
		expect(body).toBe("");
		expect(metaLines).toEqual(["[Delegate transcript: /tmp/x.log]"]);
	});
});

describe("runDelegateTask (SDK-free paths)", () => {
	it("surfaces an aborted run as a failure outcome", async () => {
		const controller = new AbortController();
		controller.abort();
		const outcome = await runDelegateTask(
			"call-1",
			{ task: "do a thing" },
			{ cwd: "/tmp" },
			{ signal: controller.signal },
		);
		expect(outcome.ok).toBe(false);
		expect(outcome.text).toMatch(/aborted/);
	});

	it("reports progress via onStatus", async () => {
		const statuses: string[] = [];
		const controller = new AbortController();
		controller.abort();
		await runDelegateTask(
			"call-1",
			{ task: "do a thing" },
			{ cwd: "/tmp" },
			{ signal: controller.signal, onStatus: (s) => statuses.push(s) },
		);
		expect(statuses).toContain("done");
	});

	it("defaults to project scope", async () => {
		const controller = new AbortController();
		controller.abort();
		const outcome = await runDelegateTask(
			"call-1",
			{ task: "do a thing" },
			{ cwd: "/tmp" },
			{ signal: controller.signal },
		);
		expect(outcome.ok).toBe(false);
		expect(outcome.text).toMatch(/aborted/);
	});

	it("passes isolated scope through", async () => {
		const controller = new AbortController();
		controller.abort();
		const outcome = await runDelegateTask(
			"call-1",
			{ task: "do a thing", scope: "isolated" },
			{ cwd: "/tmp" },
			{ signal: controller.signal },
		);
		expect(outcome.ok).toBe(false);
		expect(outcome.text).toMatch(/aborted/);
	});

	it("accepts a display-only status parameter without affecting the run", async () => {
		const controller = new AbortController();
		controller.abort();
		const outcome = await runDelegateTask(
			"call-1",
			{ task: "do a thing", status: "Doing a thing…" },
			{ cwd: "/tmp" },
			{ signal: controller.signal },
		);
		expect(outcome.ok).toBe(false);
		expect(outcome.text).toMatch(/aborted/);
	});
});

describe("truncateForHeader", () => {
	it("returns short, trimmed text unchanged", () => {
		expect(truncateForHeader("  Building project…  ")).toBe("Building project…");
	});

	it("truncates long text with an ellipsis", () => {
		const out = truncateForHeader("a".repeat(100));
		expect(out.length).toBe(60);
		expect(out.endsWith("…")).toBe(true);
	});

	it("respects a custom max length", () => {
		expect(truncateForHeader("hello world", 6)).toBe("hello…");
	});
});
