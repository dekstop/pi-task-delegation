import { describe, expect, it } from "vitest";
import { collapsePreview } from "../src/tool.js";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

describe("collapsePreview", () => {
	it("passes content through unchanged when it fits within the limit", () => {
		const text = lines(10);
		const result = collapsePreview(text, { expanded: false, mode: "head", hint: "ctrl+o to expand" });
		expect(result.text).toBe(text);
		expect(result.hiddenLines).toBe(0);
	});

	it("passes an empty string through unchanged", () => {
		const result = collapsePreview("", { expanded: false, mode: "head", hint: "ctrl+o to expand" });
		expect(result.text).toBe("");
		expect(result.hiddenLines).toBe(0);
	});

	it("passes content through unchanged when expanded", () => {
		const text = lines(25);
		const result = collapsePreview(text, { expanded: true, mode: "head", hint: "ctrl+o to expand" });
		expect(result.text).toBe(text);
		expect(result.hiddenLines).toBe(0);
	});

	it("head mode keeps the first N lines and appends a 'more lines' hint", () => {
		const result = collapsePreview(lines(15), { expanded: false, mode: "head", hint: "ctrl+o to expand" });
		expect(result.text.split("\n")).toEqual([
			...Array.from({ length: 10 }, (_, i) => `line ${i + 1}`),
			"... (5 more lines, ctrl+o to expand)",
		]);
		expect(result.hiddenLines).toBe(5);
	});

	it("tail mode keeps the last N lines and prepends an 'earlier lines' hint", () => {
		const result = collapsePreview(lines(15), { expanded: false, mode: "tail", hint: "ctrl+o to expand" });
		expect(result.text.split("\n")).toEqual([
			"... (5 earlier lines, ctrl+o to expand)",
			...Array.from({ length: 10 }, (_, i) => `line ${i + 6}`),
		]);
		expect(result.hiddenLines).toBe(5);
	});

	it("honours a custom limitLines", () => {
		const result = collapsePreview(lines(8), { expanded: false, mode: "head", limitLines: 3 });
		expect(result.text).toBe("line 1\nline 2\nline 3\n... (5 more lines)");
		expect(result.hiddenLines).toBe(5);
	});

	it("omits the hint segment when no hint is given", () => {
		const result = collapsePreview(lines(12), { expanded: false, mode: "tail" });
		expect(result.text.startsWith("... (2 earlier lines)\n")).toBe(true);
		expect(result.text).not.toContain(", )");
		expect(result.hiddenLines).toBe(2);
	});
});