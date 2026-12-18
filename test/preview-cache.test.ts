/**
 * Wrap-cache behaviour: completed segments must not be re-wrapped between
 * renders — only the growing last segment. Counts wrapTextWithAnsi calls
 * via a module mock (the header adds one call per render; accounted for).
 */
import { describe, expect, it, vi } from "vitest";

let wrapCalls = 0;
vi.mock("@mariozechner/pi-tui", async (importOriginal) => {
	const mod = await importOriginal<typeof import("@mariozechner/pi-tui")>();
	const original = mod.wrapTextWithAnsi;
	return {
		...mod,
		wrapTextWithAnsi: ((...args: Parameters<typeof original>) => {
			wrapCalls++;
			return original(...args);
		}) as typeof original,
	};
});

import { PreviewText } from "../src/preview.js";

const WIDTH = 40;

describe("PreviewText segment wrap cache", () => {
	it("repeated renders of unchanged segments do not re-wrap", () => {
		const comp = new PreviewText();
		comp.setSegments(["alpha", "beta", "gamma"]);
		comp.render(WIDTH);
		const first = wrapCalls;
		wrapCalls = 0;
		comp.render(WIDTH);
		comp.render(WIDTH);
		// Only the header (empty → no calls here) or nothing at all: 0 re-wraps.
		expect(wrapCalls).toBe(0);
		expect(first).toBeGreaterThanOrEqual(3);
	});

	it("growing the last segment re-wraps only that segment", () => {
		const comp = new PreviewText();
		comp.setSegments(["alpha", "beta", "gamma"]);
		comp.render(WIDTH);
		wrapCalls = 0;
		comp.setSegments(["alpha", "beta", "gamma more"]);
		comp.render(WIDTH);
		expect(wrapCalls).toBe(1);
	});

	it("replaces the whole cache on a width change", () => {
		const comp = new PreviewText();
		comp.setSegments(["alpha", "beta"]);
		comp.render(WIDTH);
		wrapCalls = 0;
		comp.render(WIDTH + 10);
		expect(wrapCalls).toBe(2);
	});

	it("shrinking the segment list drops stale cache entries", () => {
		const comp = new PreviewText();
		comp.setSegments(["a", "b", "c"]);
		comp.render(WIDTH);
		comp.setSegments(["a"]);
		const lines = comp.render(WIDTH);
		expect(lines.join("")).toBe("a");
	});
});