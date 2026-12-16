import { describe, expect, it } from "vitest";
import { visibleWidth } from "@mariozechner/pi-tui";
import { PreviewText } from "../src/preview.js";
import { collapsePreview } from "../src/tool.js";

const WIDTH = 40;
const SEPARATOR = "─".repeat(20) + "\n";

describe("PreviewText", () => {
	it("wraps long lines to fit the width", () => {
		const comp = new PreviewText();
		comp.setText("alpha ".repeat(12).trim());
		const lines = comp.render(WIDTH);
		expect(lines.length).toBeGreaterThan(1);
		for (const line of lines) {
			expect(visibleWidth(line)).toBeLessThanOrEqual(WIDTH);
		}
		const words = lines.join(" ").split(/\s+/);
		expect(words.filter((w) => w === "alpha")).toHaveLength(12);
	});

	it("renders at least one line for empty text", () => {
		const comp = new PreviewText();
		comp.setText("");
		expect(comp.render(WIDTH)).toEqual([""]);
	});

	it("normalises tabs like Text does", () => {
		const comp = new PreviewText();
		comp.setText("a\tb");
		const lines = comp.render(WIDTH);
		expect(lines.join("")).not.toContain("\t");
		expect(lines.join("")).toContain("a   b");
	});

	it("grows the high-water when content gets longer", () => {
		const comp = new PreviewText();
		comp.setText("one\ntwo");
		const short = comp.render(WIDTH);
		comp.setText(Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n"));
		const long = comp.render(WIDTH);
		expect(long.length).toBeGreaterThan(short.length);
		// A fresh component with the long text renders the same height.
		const fresh = new PreviewText();
		fresh.setText(Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n"));
		expect(fresh.render(WIDTH)).toEqual(long);
	});

	it("pads shorter content up to the high-water (never shrinks mid-run)", () => {
		const comp = new PreviewText();
		comp.setText(Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n"));
		const tall = comp.render(WIDTH);
		comp.setText("one\ntwo");
		const short = comp.render(WIDTH);
		expect(short.length).toBe(tall.length);
		expect(short[0]).toBe("one");
		expect(short[1]).toBe("two");
		for (const line of short.slice(2)) {
			expect(line).toBe("");
		}
	});

	it("keeps wrapped content top-aligned when padded", () => {
		const comp = new PreviewText();
		comp.setText("x".repeat(90)); // wraps to 3 lines at WIDTH=40
		comp.render(WIDTH);
		comp.setText("short");
		const lines = comp.render(WIDTH);
		expect(lines.length).toBe(3);
		expect(visibleWidth(lines[0])).toBeGreaterThan(0);
		expect(lines[1]).toBe("");
		expect(lines[2]).toBe("");
	});

	it("resets the high-water when the width changes", () => {
		const longLine = "q".repeat(80); // wraps to 2 rows at WIDTH=40, 1 row at 200
		const text = Array.from({ length: 20 }, () => longLine).join("\n");
		const comp = new PreviewText();
		comp.setText(text);
		const narrow = comp.render(WIDTH);
		comp.setText(text);
		const wide = comp.render(200);
		// At width 200 each logical line fits on one row; no stale padding.
		expect(wide.length).toBe(20);
		expect(narrow.length).toBe(40);
	});

	it("never emits a line wider than the requested width (ANSI-safe)", () => {
		const comp = new PreviewText();
		comp.setText(`[31mred [0m${"y".repeat(120)}[1m[32mgreen[0m`);
		for (const line of comp.render(WIDTH)) {
			expect(visibleWidth(line)).toBeLessThanOrEqual(WIDTH);
		}
	});
});

describe("PreviewText live-render stability", () => {
	it("height never decreases at a fixed width across a simulated live stream", () => {
		// Simulate the delegate live preview: cumulative transcript flushed
		// repeatedly, collapsed to a sliding 10-line tail window. Mixed line
		// lengths (some wrapping heavily) make the raw wrapped height
		// oscillate; with the high-water stabiliser the rendered height is
		// monotonic, so no shrink events reach the TUI mid-run.
		const comp = new PreviewText();
		let live = "";
		let prevHeight = 0;
		let growthEvents = 0;
		for (let i = 0; i < 60; i++) {
			live += (i % 3 === 0 ? `tool output chunk ${i} ` + "z".repeat(120) : `step ${i}`) + "\n";
			const preview = collapsePreview(live, { expanded: false, mode: "tail", hint: "ctrl+o to expand" });
			comp.setText(SEPARATOR + preview.text);
			const height = comp.render(WIDTH).length;
			expect(height).toBeGreaterThanOrEqual(prevHeight);
			if (height > prevHeight) growthEvents++;
			prevHeight = height;
		}
		// Sanity: the stream really did grow the panel (not trivially stable).
		expect(growthEvents).toBeGreaterThan(0);
		expect(prevHeight).toBeGreaterThan(1);
	});

	it("renders the final result at its natural height (completion shrink is fine)", () => {
		// The wiring in index.ts starts a fresh component on completion, so
		// the final result is not padded to the live phase's high-water. The
		// resulting shrink is acceptable: the session continues and the
		// vertical space fills back in.
		const live = new PreviewText();
		let transcript = "";
		for (let i = 0; i < 30; i++) {
			transcript += `output ${i} ` + "w".repeat(100) + "\n";
			const preview = collapsePreview(transcript, { expanded: false, mode: "tail", hint: "ctrl+o to expand" });
			live.setText(SEPARATOR + preview.text);
			live.render(WIDTH);
		}
		const liveHeight = live.render(WIDTH).length;

		const finalComponent = new PreviewText();
		const finalPreview = collapsePreview("short final answer", { expanded: false, mode: "head", hint: "ctrl+o to expand" });
		finalComponent.setText(SEPARATOR + finalPreview.text);
		const finalLines = finalComponent.render(WIDTH);
		// Natural height: separator + answer line, no padding.
		expect(finalLines.length).toBe(2);
		expect(finalLines[0]).toContain("─");
		expect(finalLines[1]).toBe("short final answer");
		expect(liveHeight).toBeGreaterThan(finalLines.length);
	});
});