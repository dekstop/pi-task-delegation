import { describe, expect, it } from "vitest";
import { resolveDelegateSettings } from "../src/config.js";
import { PREVIEW_LIMIT_LINES } from "../src/tool.js";

const withSection = (section: unknown) => ({ delegate: section });

describe("resolveDelegateSettings", () => {
	it("defaults when nothing is configured", () => {
		expect(resolveDelegateSettings(undefined, undefined)).toEqual({ previewLines: PREVIEW_LIMIT_LINES });
		expect(resolveDelegateSettings({}, { unrelated: true })).toEqual({ previewLines: PREVIEW_LIMIT_LINES });
	});

	it("reads the user section", () => {
		expect(resolveDelegateSettings(withSection({ previewLines: 30 }), undefined).previewLines).toBe(30);
	});

	it("project overrides user", () => {
		expect(resolveDelegateSettings(withSection({ previewLines: 30 }), withSection({ previewLines: 5 })).previewLines).toBe(5);
	});

	it("merges sections per key — a project section without the key keeps the user value", () => {
		expect(resolveDelegateSettings(withSection({ previewLines: 30 }), withSection({ other: true })).previewLines).toBe(30);
	});

	it("clamps out-of-range values", () => {
		expect(resolveDelegateSettings(withSection({ previewLines: 0 }), undefined).previewLines).toBe(1);
		expect(resolveDelegateSettings(withSection({ previewLines: 1000 }), undefined).previewLines).toBe(50);
	});

	it("falls back to the default for invalid values", () => {
		expect(resolveDelegateSettings(withSection({ previewLines: "lots" }), undefined).previewLines).toBe(PREVIEW_LIMIT_LINES);
		expect(resolveDelegateSettings(withSection({ previewLines: NaN }), undefined).previewLines).toBe(PREVIEW_LIMIT_LINES);
		expect(resolveDelegateSettings("not an object", withSection({ previewLines: 12 })).previewLines).toBe(12);
	});

	it("rounds fractional values", () => {
		expect(resolveDelegateSettings(withSection({ previewLines: 12.6 }), undefined).previewLines).toBe(13);
	});
});