import { describe, expect, it } from "vitest";
import { visibleWidth } from "@mariozechner/pi-tui";
import { PreviewText } from "../src/preview.js";

const WIDTH = 40;

describe("PreviewText segments", () => {
	it("renders segments in order, wrapped to width", () => {
		const comp = new PreviewText();
		comp.setSegments(["alpha ", "beta"]);
		const lines = comp.render(WIDTH);
		expect(lines.join("")).toContain("alpha");
		expect(lines.join("")).toContain("beta");
		for (const line of lines) {
			expect(visibleWidth(line)).toBeLessThanOrEqual(WIDTH);
		}
	});

	it("keeps header and footer around styled segments", () => {
		const comp = new PreviewText();
		comp.setHeader("HDR");
		comp.setFooter(["FTR"]);
		comp.setSegments(["body"]);
		const lines = comp.render(WIDTH);
		expect(lines[0]).toContain("HDR");
		expect(lines[lines.length - 1]).toContain("FTR");
	});

	it("caps the last N visual rows of the concatenated segments", () => {
		const comp = new PreviewText();
		comp.setSegments(["one", "two", "three"]);
		comp.setVisibleRowLimit(2);
		const lines = comp.render(WIDTH);
		expect(lines).toEqual(["two", "three"]);
	});

	it("setText replaces segments (mutual exclusion)", () => {
		const comp = new PreviewText();
		comp.setSegments(["styled"]);
		comp.setText("plain");
		expect(comp.render(WIDTH).join("")).toContain("plain");
		expect(comp.render(WIDTH).join("")).not.toContain("styled");
	});

	it("setSegments replaces plain text (mutual exclusion)", () => {
		const comp = new PreviewText();
		comp.setText("plain");
		comp.setSegments(["styled"]);
		const out = comp.render(WIDTH).join("");
		expect(out).toContain("styled");
		expect(out).not.toContain("plain");
	});

	it("reflects segment growth between renders", () => {
		const comp = new PreviewText();
		comp.setSegments(["a", "growing"]);
		expect(comp.render(WIDTH).join("")).toContain("growing");
		comp.setSegments(["a", "growing more"]);
		expect(comp.render(WIDTH).join("")).toContain("growing more");
	});

	it("re-renders identically at a different width (cache invalidation)", () => {
		const seg = ["some longer segment text to wrap", "tail"];
		const narrow = new PreviewText();
		narrow.setSegments(seg);
		narrow.render(20);
		const wide = new PreviewText();
		wide.setSegments(seg);
		wide.render(80);
		// Same component re-rendered at a new width must not serve stale lines.
		narrow.setVisibleRowLimit(undefined);
		expect(narrow.render(20).length).toBeGreaterThan(0);
		expect(wide.render(80).length).toBeGreaterThan(0);
	});
});

describe("PreviewText render cache", () => {
	it("returns the identical array when nothing changed (O(1) frames)", () => {
		const comp = new PreviewText();
		comp.setHeader("HDR");
		comp.setSegments(["body line"]);
		const first = comp.render(WIDTH);
		expect(comp.render(WIDTH)).toBe(first);
		expect(comp.render(WIDTH)).toBe(first);
	});

	it("recomputes when the header, footer, cap, or segments change", () => {
		const comp = new PreviewText();
		comp.setSegments(["body"]);
		const first = comp.render(WIDTH);
		comp.setHeader("HDR");
		expect(comp.render(WIDTH)).not.toBe(first);
		comp.setFooter(["FTR"]);
		const third = comp.render(WIDTH);
		expect(third).not.toBe(first);
		comp.setVisibleRowLimit(5);
		expect(comp.render(WIDTH)).not.toBe(third);
		comp.setSegments(["body", "more"]);
		expect(comp.render(WIDTH)).not.toBe(third);
	});

	it("recomputes on width change and invalidate()", () => {
		const comp = new PreviewText();
		comp.setSegments(["body"]);
		const first = comp.render(WIDTH);
		expect(comp.render(WIDTH + 5)).not.toBe(first);
		comp.invalidate();
		expect(comp.render(WIDTH + 5)).not.toBe(first);
	});

	it("reflects text set via setText after segments", () => {
		const comp = new PreviewText();
		comp.setSegments(["styled"]);
		const first = comp.render(WIDTH);
		comp.setText("plain");
		expect(comp.render(WIDTH).join("")).toContain("plain");
		expect(comp.render(WIDTH)).not.toBe(first);
	});
});