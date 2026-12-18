import { describe, expect, it } from "vitest";
import { visibleWidth } from "@mariozechner/pi-tui";
import { PreviewText } from "../src/preview.js";
import { PREVIEW_LIMIT_LINES, tailLines } from "../src/tool.js";

const WIDTH = 40;
const SEPARATOR_LINE = "─".repeat(20);

/**
 * Mirror of the live-preview wiring in index.ts renderResult: tail the
 * logical lines, put the separator + hint in the header, cap the wrapped
 * body at PREVIEW_LIMIT_LINES visual rows. Returns the rendered height.
 */
function renderLivePreview(comp: PreviewText, live: string, hint = "ctrl+o to expand"): number {
	const { tail, hiddenLines } = tailLines(live, PREVIEW_LIMIT_LINES);
	const hintLine = hiddenLines > 0 ? `... (${hiddenLines} earlier lines, ${hint})` : "";
	comp.setHeader(hintLine ? `${SEPARATOR_LINE}\n${hintLine}` : SEPARATOR_LINE);
	comp.setText(tail);
	comp.setVisibleRowLimit(PREVIEW_LIMIT_LINES);
	return comp.render(WIDTH).length;
}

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

	it("renders at least one line for an empty body", () => {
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

	it("renders the body at its natural height when uncapped (final result)", () => {
		const comp = new PreviewText();
		comp.setText(Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n"));
		const lines = comp.render(WIDTH);
		expect(lines).toHaveLength(25);
		expect(lines[0]).toBe("line 0");
	});

	it("caps the body to the last N visual rows, tail-anchored", () => {
		const comp = new PreviewText();
		comp.setText(Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n"));
		comp.setVisibleRowLimit(10);
		const lines = comp.render(WIDTH);
		expect(lines).toHaveLength(10);
		expect(lines[0]).toBe("line 15");
		expect(lines[9]).toBe("line 24");
	});

	it("caps visual rows, not logical lines (long lines wrap past the cap)", () => {
		// 4 logical lines wrapping to 3 rows each at WIDTH=40 → 12 rows.
		const comp = new PreviewText();
		comp.setText(Array.from({ length: 4 }, () => "q".repeat(90)).join("\n"));
		comp.setVisibleRowLimit(10);
		const lines = comp.render(WIDTH);
		expect(lines).toHaveLength(10);
		for (const line of lines) {
			expect(line).toMatch(/^q+$/);
		}
	});

	it("renders the header above the body, uncapped", () => {
		const comp = new PreviewText();
		comp.setHeader(`${SEPARATOR_LINE}\n... (15 earlier lines)`);
		comp.setText(Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n"));
		comp.setVisibleRowLimit(10);
		const lines = comp.render(WIDTH);
		expect(lines).toHaveLength(12);
		expect(lines[0]).toBe(SEPARATOR_LINE);
		expect(lines[1]).toBe("... (15 earlier lines)");
		expect(lines[11]).toBe("line 24");
	});

	it("wraps a long header at narrow widths", () => {
		const comp = new PreviewText();
		comp.setHeader("w".repeat(90)); // wraps to 3 rows at WIDTH=40
		comp.setText("body");
		const lines = comp.render(WIDTH);
		expect(lines).toHaveLength(4);
		expect(lines[3]).toBe("body");
	});

	it("never emits a line wider than the requested width (ANSI-safe)", () => {
		const comp = new PreviewText();
		comp.setHeader(`[31m${"h".repeat(90)}[0m`);
		comp.setText(`[31mred [0m${"y".repeat(120)}[1m[32mgreen[0m`);
		comp.setVisibleRowLimit(10);
		for (const line of comp.render(WIDTH)) {
			expect(visibleWidth(line)).toBeLessThanOrEqual(WIDTH);
		}
	});

	it("renders at the natural height for the new width after a width change", () => {
		// Width changes trigger a full re-render in the TUI; the component
		// keeps no cross-width state, so each width renders naturally.
		const text = Array.from({ length: 20 }, () => "q".repeat(80)).join("\n");
		const comp = new PreviewText();
		comp.setText(text);
		expect(comp.render(WIDTH)).toHaveLength(40); // 80 chars → 2 rows at 40
		expect(comp.render(200)).toHaveLength(20); // fits on one row
	});
});

describe("PreviewText live-render stability", () => {
	it("height never decreases at a fixed width across a simulated live stream", () => {
		// Simulate the delegate live preview: cumulative transcript flushed
		// repeatedly, tailed to 10 logical lines, wrapped, and capped to the
		// last 10 visual rows under the header. Because the cap is
		// tail-anchored and every logical line wraps to at least one row,
		// the body height climbs to the cap and then pins — no shrink
		// events reach the TUI mid-run (unlike the old logical-line tail,
		// whose wrapped height oscillated with the window contents).
		const comp = new PreviewText();
		let live = "";
		let prevHeight = 0;
		let growthEvents = 0;
		for (let i = 0; i < 60; i++) {
			live += (i % 3 === 0 ? `tool output chunk ${i} ` + "z".repeat(120) : `step ${i}`) + "\n";
			const height = renderLivePreview(comp, live);
			expect(height).toBeGreaterThanOrEqual(prevHeight);
			if (height > prevHeight) growthEvents++;
			prevHeight = height;
		}
		// Sanity: the stream really did grow the panel (not trivially stable),
		// and the cap pinned the body rather than running away.
		expect(growthEvents).toBeGreaterThan(0);
		expect(prevHeight).toBeGreaterThan(1);
		expect(prevHeight).toBeLessThanOrEqual(1 + 2 + PREVIEW_LIMIT_LINES); // sep + hint (≤2 rows) + body cap
		expect(comp.render(WIDTH).join("\n")).toContain("step 59");
	});

	it("the cap actually bites versus an uncapped render of the same window", () => {
		const live = Array.from({ length: 40 }, (_, i) => `output ${i} ` + "w".repeat(60)).join("\n");
		const capped = new PreviewText();
		renderLivePreview(capped, live);
		const cappedHeight = capped.render(WIDTH).length;

		const uncapped = new PreviewText();
		const { tail } = tailLines(live, PREVIEW_LIMIT_LINES);
		uncapped.setText(tail); // same window, no cap
		const uncappedHeight = uncapped.render(WIDTH).length;
		expect(uncappedHeight).toBeGreaterThan(10); // window wraps well past the cap
		expect(cappedHeight).toBeLessThan(uncappedHeight);
	});

	it("renders the final result at its natural height (completion shrink is fine)", () => {
		// The wiring in index.ts starts a fresh component on completion, so
		// the final result is never padded or capped. The resulting shrink is
		// acceptable: the session continues and the vertical space fills back
		// in.
		const live = new PreviewText();
		let transcript = "";
		for (let i = 0; i < 30; i++) {
			transcript += `output ${i} ` + "w".repeat(100) + "\n";
			renderLivePreview(live, transcript);
		}
		const liveHeight = live.render(WIDTH).length;

		const finalComponent = new PreviewText();
		finalComponent.setHeader("");
		finalComponent.setText(`${SEPARATOR_LINE}\nshort final answer`);
		finalComponent.setVisibleRowLimit(undefined);
		const finalLines = finalComponent.render(WIDTH);
		expect(finalLines).toHaveLength(2);
		expect(finalLines[0]).toContain("─");
		expect(finalLines[1]).toBe("short final answer");
		expect(liveHeight).toBeGreaterThan(finalLines.length);
	});
});

describe("PreviewText segment provider", () => {
	/**
	 * Provider that mimics index.ts: caches segments by (version, width) and
	 * returns the same array on cache hits, so PreviewText's render cache
	 * stays hot between flushes.
	 */
	function makeProvider(segmentsByVersion: string[][]) {
		const seenWidths: number[] = [];
		let cache: { version: number; width: number; segments: string[] } | null = null;
		let version = 0;
		const fn = (width: number) => {
			seenWidths.push(width);
			if (cache && cache.version === version && cache.width === width) return cache.segments;
			const segments = segmentsByVersion[version];
			cache = { version, width, segments };
			return segments;
		};
		return { fn, seenWidths, bump: () => version++ };
	}

	it("provider output is wrapped and tail-capped exactly like static segments", () => {
		const segments = Array.from({ length: 25 }, (_, i) => `seg ${i}`);
		const withProvider = new PreviewText();
		withProvider.setSegmentProvider(() => segments);
		withProvider.setVisibleRowLimit(10);
		const withStatic = new PreviewText();
		withStatic.setSegments(segments);
		withStatic.setVisibleRowLimit(10);
		expect(withProvider.render(WIDTH)).toEqual(withStatic.render(WIDTH));
		const lines = withProvider.render(WIDTH);
		expect(lines).toHaveLength(10);
		expect(lines[9]).toBe("seg 24");
	});

	it("provider is invoked at the render width and cached per width", () => {
		const provider = makeProvider([["a"], ["b"]]);
		const comp = new PreviewText();
		comp.setSegmentProvider(provider.fn);
		comp.render(40);
		comp.render(40); // cache hit in PreviewText AND the provider
		comp.render(80);
		expect(provider.seenWidths).toEqual([40, 40, 80]);
	});

	it("provider takes precedence over setText/setSegments", () => {
		const comp = new PreviewText();
		comp.setText("static body");
		comp.setSegmentProvider(() => ["provider body"]);
		expect(comp.render(WIDTH)).toEqual(["provider body"]);
	});

	it("height stays monotonic across a growing provider stream", () => {
		let segments: string[] = [];
		const comp = new PreviewText();
		comp.setSegmentProvider(() => segments);
		comp.setVisibleRowLimit(10);
		let prev = 0;
		for (let i = 0; i < 30; i++) {
			segments = Array.from({ length: i + 1 }, (_, j) => `line ${j} ` + "z".repeat(60));
			const height = comp.render(WIDTH).length;
			expect(height).toBeGreaterThanOrEqual(prev);
			prev = height;
		}
		expect(prev).toBeLessThanOrEqual(10);
		expect(comp.render(WIDTH).join("\n")).toContain("line 29");
	});

	it("render cache hits when the provider returns the same array (no recompute)", () => {
		let calls = 0;
		const segments = ["one", "two"];
		const comp = new PreviewText();
		comp.setSegmentProvider(() => {
			calls++;
			return segments;
		});
		const first = comp.render(WIDTH);
		const second = comp.render(WIDTH);
		// The provider runs once per render, but the second render must be
		// served from PreviewText's render cache (same array identity).
		expect(second).toBe(first);
		expect(calls).toBe(2);
	});
});

describe("PreviewText footer", () => {
	it("renders footer lines below the body, past the row cap", () => {
		// The collapsed final result: metadata (transcript log path etc.)
		// must stay visible below the previewed text however long the body.
		const comp = new PreviewText();
		comp.setText(Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n"));
		comp.setFooter(["[Delegate transcript: /tmp/x.log]", "Scratch retained at: /tmp/s"]);
		comp.setVisibleRowLimit(10);
		const lines = comp.render(WIDTH);
		expect(lines).toHaveLength(12); // 10 capped rows + 2 footer lines
		expect(lines[9]).toBe("line 24");
		expect(lines[10]).toBe("[Delegate transcript: /tmp/x.log]");
		expect(lines[11]).toBe("Scratch retained at: /tmp/s");
	});

	it("wraps long footer lines at the render width", () => {
		const comp = new PreviewText();
		comp.setText("body");
		comp.setFooter(["t".repeat(90)]); // wraps to 3 rows at WIDTH=40
		const lines = comp.render(WIDTH);
		expect(lines).toHaveLength(4); // body + 3 wrapped footer rows
		for (const line of lines) {
			expect(visibleWidth(line)).toBeLessThanOrEqual(WIDTH);
		}
	});

	it("an empty footer renders no extra rows", () => {
		const comp = new PreviewText();
		comp.setText("body");
		comp.setFooter([]);
		expect(comp.render(WIDTH)).toEqual(["body"]);
	});
});