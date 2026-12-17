import { describe, expect, it } from "vitest";
import { mapChildResultToText, runDelegateTask, splitResultMeta } from "../src/tool.js";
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
});
