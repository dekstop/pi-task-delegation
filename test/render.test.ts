import { describe, expect, it } from "vitest";
import { buildStyledSegments, splitCodeFences, styleBlock, type SegmentCache } from "../src/render.js";
import type { StyleDeps } from "../src/render.js";
import type { TranscriptBlock } from "../src/executor.js";

/** Stubs: fg wraps in visible markers; highlight marks code with its lang. */
const deps: StyleDeps = {
	fg: (color, text) => `<${color}>${text}</${color}>`,
	highlight: (code, lang) => [`<code:${lang ?? "none"}>${code}</code>`],
};

const block = (kind: TranscriptBlock["kind"], text: string): TranscriptBlock => ({ kind, text });

describe("splitCodeFences", () => {
	it("returns plain text as a single part when there are no fences", () => {
		expect(splitCodeFences("just prose")).toEqual([{ text: "just prose" }]);
	});

	it("splits complete fenced blocks with their language", () => {
		const parts = splitCodeFences("before\n```ts\nconst x = 1;\n```\nafter");
		expect(parts).toEqual([
			{ text: "before\n" },
			{ text: "", code: { lang: "ts", code: "const x = 1;\n" } },
			{ text: "\nafter" },
		]);
	});

	it("handles a fence with no language", () => {
		const parts = splitCodeFences("```\ncode\n```");
		expect(parts[0]).toEqual({ text: "", code: { lang: undefined, code: "code\n" } });
	});

	it("treats a trailing unterminated fence as code (streaming)", () => {
		const parts = splitCodeFences("prose\n```python\nprint(1)\n");
		expect(parts).toEqual([
			{ text: "prose\n" },
			{ text: "", code: { lang: "python", code: "print(1)\n" } },
		]);
	});

	it("splits multiple fences", () => {
		const parts = splitCodeFences("```js\na\n```\nmiddle\n```js\nb\n```");
		expect(parts).toEqual([
			{ text: "", code: { lang: "js", code: "a\n" } },
			{ text: "\nmiddle\n" },
			{ text: "", code: { lang: "js", code: "b\n" } },
		]);
	});
});

describe("styleBlock", () => {
	it("colours thinking with the stock thinkingText", () => {
		expect(styleBlock(block("thinking", "hmm"), deps)).toBe("<thinkingText>hmm</thinkingText>");
	});

	it("colours the tool tag but not the command", () => {
		expect(styleBlock(block("toolStart", "→ [bash] $ ls"), deps)).toBe("<toolTitle>→ [bash]</toolTitle> $ ls");
	});

	it("leaves malformed toolStart lines untouched", () => {
		expect(styleBlock(block("toolStart", "weird line"), deps)).toBe("weird line");
	});

	it("leaves tool output unhighlighted", () => {
		expect(styleBlock(block("toolOutput", "out"), deps)).toBe("out");
	});

	it("colours only the trailing ✗ of an errored output as an error", () => {
		expect(styleBlock(block("toolOutput", "boom ✗"), deps)).toBe("boom <error>✗</error>");
	});

	it("passes text blocks through unchanged when there is no code", () => {
		expect(styleBlock(block("text", "plain answer"), deps)).toBe("plain answer");
	});

	it("highlights fenced code and keeps prose", () => {
		const styled = styleBlock(block("text", "see:\n```ts\nconst x = 1;\n```\ndone"), deps);
		expect(styled).toBe("see:\n<code:ts>const x = 1;\n</code>\ndone");
	});

	it("degrades to plain code when the highlighter throws", () => {
		const throwing: StyleDeps = { fg: deps.fg, highlight: () => { throw new Error("no theme"); } };
		expect(styleBlock(block("text", "```ts\nx\n```"), throwing)).toBe("x\n");
	});
});

describe("buildStyledSegments", () => {
	it("styles one segment per block, in order, with blank-line separators", () => {
		const segments = buildStyledSegments(
			[block("thinking", "t"), block("text", "a"), block("toolStart", "→ [read] f")],
			deps,
		);
		expect(segments).toEqual(["<thinkingText>t</thinkingText>", "\na", "\n<toolTitle>→ [read]</toolTitle> f"]);
	});

	it("keeps tool output unhighlighted in segments", () => {
		const segments = buildStyledSegments([block("toolStart", "→ [bash] $ ls"), block("toolOutput", "a\nb")], deps);
		expect(segments).toEqual(["<toolTitle>→ [bash]</toolTitle> $ ls", "\na\nb"]);
	});

	it("trims trailing newlines so spacing stays at one blank line", () => {
		const segments = buildStyledSegments(
			[block("toolOutput", "out\n\n\n"), block("text", "next")],
			deps,
		);
		expect(segments).toEqual(["out", "\nnext"]);
	});

	it("returns an empty list for an empty transcript", () => {
		expect(buildStyledSegments([], deps)).toEqual([]);
	});

	describe("SegmentCache", () => {
		it("reuses cached segments for an unchanged prefix and updates the cache", () => {
			const blocks = [block("thinking", "t"), block("text", "a")];
			const cache: SegmentCache = { blocks: [], segments: [] };
			buildStyledSegments(blocks, deps, cache);
			const first = cache.segments.slice();

			// Grow the last block — prefix must be reused, cache updated.
			const grown = [block("thinking", "t"), block("text", "ab")];
			const second = buildStyledSegments(grown, deps, cache);
			expect(second[0]).toBe(first[0]);
			expect(second[1]).toBe("\nab");
			expect(cache.blocks).toEqual(grown);
			expect(cache.segments).toEqual(second);
		});

		it("re-styles from the first changed block", () => {
			const cache: SegmentCache = { blocks: [], segments: [] };
			buildStyledSegments([block("text", "a"), block("text", "b")], deps, cache);
			const changed = buildStyledSegments([block("text", "a"), block("text", "B")], deps, cache);
			expect(changed).toEqual(["a", "\nB"]);
		});

		it("produces the same result with and without a cache", () => {
			const blocks = [block("thinking", "t"), block("text", "```ts\nx\n```"), block("toolOutput", "o")];
			const plain = buildStyledSegments(blocks, deps);
			const cache: SegmentCache = { blocks: [], segments: [] };
			const cached1 = buildStyledSegments(blocks, deps, cache);
			const cached2 = buildStyledSegments([...blocks], deps, cache);
			expect(cached1).toEqual(plain);
			expect(cached2).toEqual(plain);
		});
	});
});