import { describe, expect, it } from "vitest";
import { TranscriptBuilder } from "../src/executor.js";

describe("TranscriptBuilder", () => {
	it("starts empty with no leading separator", () => {
		const b = new TranscriptBuilder();
		b.textDelta("hello");
		expect(b.text).toBe("hello");
		expect(b.snapshot()).toEqual([{ kind: "text", text: "hello" }]);
	});

	it("merges consecutive chunks of the same kind into one block", () => {
		const b = new TranscriptBuilder();
		b.textDelta("Hello, ");
		b.textDelta("world!");
		expect(b.text).toBe("Hello, world!");
		expect(b.snapshot()).toEqual([{ kind: "text", text: "Hello, world!" }]);
	});

	it("separates thinking and text blocks with a blank line (no run-together)", () => {
		const b = new TranscriptBuilder();
		b.thinkingDelta("reasoning…");
		b.textDelta("answer.");
		expect(b.text).toBe("reasoning…\n\nanswer.");
		expect(b.snapshot()).toEqual([
			{ kind: "thinking", text: "reasoning…" },
			{ kind: "text", text: "answer." },
		]);
	});

	it("returns thinking to text with a separator when interleaved", () => {
		const b = new TranscriptBuilder();
		b.textDelta("part one");
		b.thinkingDelta("hmm");
		b.textDelta("part two");
		expect(b.text).toBe("part one\n\nhmm\n\npart two");
		expect(b.snapshot().map((s) => s.kind)).toEqual(["text", "thinking", "text"]);
	});

	it("ignores empty chunks", () => {
		const b = new TranscriptBuilder();
		b.textDelta("");
		expect(b.text).toBe("");
		expect(b.snapshot()).toEqual([]);
	});

	describe("toolStart", () => {
		it("formats bash calls with the command", () => {
			const b = new TranscriptBuilder();
			b.toolStart("bash", { command: "ls -la" });
			expect(b.text).toBe("→ [bash] $ ls -la");
			expect(b.snapshot()[0]).toEqual({ kind: "toolStart", text: "→ [bash] $ ls -la" });
		});

		it("formats file tools with the path", () => {
			const b = new TranscriptBuilder();
			b.toolStart("read", { path: "src/x.ts" });
			expect(b.text).toBe("→ [read] src/x.ts");
		});

		it("formats calls without recognised args", () => {
			const b = new TranscriptBuilder();
			b.toolStart("write");
			expect(b.text).toBe("→ [write]");
		});

		it("does not use the command for non-bash tools", () => {
			const b = new TranscriptBuilder();
			b.toolStart("bash", { command: "", path: "fallback" });
			expect(b.text).toBe("→ [bash] fallback");
		});

		it("separates the tool line from surrounding text", () => {
			const b = new TranscriptBuilder();
			b.textDelta("working…");
			b.toolStart("read", { path: "a.ts" });
			b.toolOutputDelta("file contents");
			b.textDelta("done.");
			expect(b.text).toBe("working…\n\n→ [read] a.ts\n\nfile contents\n\ndone.");
			expect(b.snapshot().map((s) => s.kind)).toEqual(["text", "toolStart", "toolOutput", "text"]);
		});
	});

	describe("toolError", () => {
		it("marks the current block with ✗ without a separator", () => {
			const b = new TranscriptBuilder();
			b.toolStart("bash", { command: "false" });
			b.toolError();
			expect(b.text).toBe("→ [bash] $ false ✗");
			expect(b.snapshot()).toEqual([{ kind: "toolStart", text: "→ [bash] $ false ✗" }]);
		});

		it("marks tool output with ✗", () => {
			const b = new TranscriptBuilder();
			b.toolOutputDelta("boom");
			b.toolError();
			expect(b.snapshot()[0].text).toBe("boom ✗");
		});

		it("is a no-op with no blocks", () => {
			const b = new TranscriptBuilder();
			b.toolError();
			expect(b.text).toBe("");
			expect(b.snapshot()).toEqual([]);
		});
	});

	it("keeps exactly one blank line between blocks when the previous one ends with newlines", () => {
		const b = new TranscriptBuilder();
		b.toolStart("bash", { command: "true" });
		b.toolOutputDelta("ok\n");
		b.textDelta("done.");
		expect(b.text).toBe("→ [bash] $ true\n\nok\n\ndone.");
	});

	it("snapshot is a copy — mutating it does not affect the builder", () => {
		const b = new TranscriptBuilder();
		b.textDelta("x");
		const snap = b.snapshot();
		snap[0].text = "mutated";
		expect(b.snapshot()[0].text).toBe("x");
	});
});