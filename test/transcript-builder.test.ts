import { describe, expect, it } from "vitest";
import { toolDetailFor, TranscriptBuilder } from "../src/executor.js";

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

		it("gives consecutive tool calls their own blocks", () => {
			const b = new TranscriptBuilder();
			b.toolStart("read", { path: "a.ts" });
			b.toolStart("write", { path: "b.ts" });
			expect(b.text).toBe("→ [read] a.ts\n\n→ [write] b.ts");
			expect(b.snapshot()).toEqual([
				{ kind: "toolStart", text: "→ [read] a.ts" },
				{ kind: "toolStart", text: "→ [write] b.ts" },
			]);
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

	describe("streamed tool call lines", () => {
		it("shows the tool line immediately, without detail", () => {
			const b = new TranscriptBuilder();
			b.toolCallBegin("edit");
			expect(b.text).toBe("→ [edit]");
			expect(b.snapshot()).toEqual([{ kind: "toolStart", text: "→ [edit]" }]);
		});

		it("appends streamed detail once", () => {
			const b = new TranscriptBuilder();
			b.toolCallBegin("edit");
			b.toolCallDetail(" src/foo.ts");
			b.toolCallDetail(" src/bar.ts"); // ignored — detail already present
			expect(b.text).toBe("→ [edit] src/foo.ts");
		});

		it("is a no-op when no tool line is open", () => {
			const b = new TranscriptBuilder();
			b.toolCallDetail(" src/foo.ts");
			expect(b.text).toBe("");
			expect(b.snapshot()).toEqual([]);
		});

		it("does not append detail after another block kind started", () => {
			const b = new TranscriptBuilder();
			b.toolCallBegin("bash");
			b.toolOutputDelta("out");
			b.toolCallDetail(" $ ls");
			expect(b.text).toBe("→ [bash]\n\nout");
		});

		it("keeps detail from toolStart (non-streamed) out of later appends", () => {
			const b = new TranscriptBuilder();
			b.toolStart("read", { path: "a.ts" });
			b.toolCallDetail(" b.ts");
			expect(b.text).toBe("→ [read] a.ts");
		});

		it("marks a streamed call that errored without output", () => {
			const b = new TranscriptBuilder();
			b.toolCallBegin("bash");
			b.toolCallDetail(" $ false");
			b.toolError();
			expect(b.text).toBe("→ [bash] $ false ✗");
		});
	});

	describe("toolDetailFor", () => {
		it("formats bash commands", () => {
			expect(toolDetailFor("bash", { command: "ls -la" })).toBe(" $ ls -la");
		});

		it("falls back to path for bash without a command", () => {
			expect(toolDetailFor("bash", { command: "", path: "fallback" })).toBe(" fallback");
		});

		it("formats file tool paths", () => {
			expect(toolDetailFor("edit", { path: "src/x.ts", edits: [] })).toBe(" src/x.ts");
		});

		it("ignores command for non-bash tools", () => {
			expect(toolDetailFor("read", { command: "ignored" })).toBeNull();
		});

		it("returns null for unknown or non-object args", () => {
			expect(toolDetailFor("write", undefined)).toBeNull();
			expect(toolDetailFor("write", "nope")).toBeNull();
			expect(toolDetailFor("bash", {})).toBeNull();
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