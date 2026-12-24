import { describe, expect, it } from "vitest";
import { resolveDelegateSettings } from "../src/config.js";
import { PREVIEW_LIMIT_LINES, TASK_PREVIEW_LINES } from "../src/tool.js";

const withSection = (section: unknown) => ({ delegate: section });

describe("resolveDelegateSettings", () => {
	it("defaults when nothing is configured", () => {
		expect(resolveDelegateSettings(undefined, undefined)).toEqual({
			previewLines: PREVIEW_LIMIT_LINES,
			taskLines: TASK_PREVIEW_LINES,
		});
		expect(resolveDelegateSettings({}, { unrelated: true })).toEqual({
			previewLines: PREVIEW_LIMIT_LINES,
			taskLines: TASK_PREVIEW_LINES,
		});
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

	describe("taskLines", () => {
		it("defaults to TASK_PREVIEW_LINES", () => {
			expect(resolveDelegateSettings(undefined, undefined).taskLines).toBe(TASK_PREVIEW_LINES);
		});

		it("reads the user section; project overrides per key", () => {
			expect(resolveDelegateSettings(withSection({ taskLines: 8 }), undefined).taskLines).toBe(8);
			expect(resolveDelegateSettings(withSection({ taskLines: 8 }), withSection({ taskLines: 3 })).taskLines).toBe(3);
			expect(resolveDelegateSettings(withSection({ taskLines: 8 }), withSection({ previewLines: 20 })).taskLines).toBe(8);
		});

		it("clamps and falls back like previewLines", () => {
			expect(resolveDelegateSettings(withSection({ taskLines: 0 }), undefined).taskLines).toBe(1);
			expect(resolveDelegateSettings(withSection({ taskLines: 999 }), undefined).taskLines).toBe(50);
			expect(resolveDelegateSettings(withSection({ taskLines: "many" }), undefined).taskLines).toBe(TASK_PREVIEW_LINES);
			expect(resolveDelegateSettings(withSection({ taskLines: 4.4 }), undefined).taskLines).toBe(4);
		});
	});
});