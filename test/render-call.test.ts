/**
 * T-035: the delegate call header — a title row (bold label + id, plus the
 * optional status label shown in full) with the task instruction as a
 * dimmed body preview capped to the top `taskLines` lines (default 5),
 * expanded by ctrl+o (`context.expanded`).
 */
import { describe, expect, it } from "vitest";
import { initTheme } from "@mariozechner/pi-coding-agent";
import registerExtension from "../src/index.js";

interface Renderable {
	render(width: number): string[];
}

type RenderCall = (args: any, theme: any, context: any) => Renderable;

/** Load the extension and capture the registered delegate tool definition. */
function registerDelegateTool(): { renderCall: RenderCall } {
	let tool: any;
	(registerExtension as any)({
		registerTool: (def: any) => {
			tool = def;
		},
		registerCommand: () => {},
	});
	return tool;
}

function realTheme(): any {
	initTheme();
	return (globalThis as any)[Symbol.for("@mariozechner/pi-coding-agent:theme")];
}

/** Render the call header and return its lines. */
function headerLines(def: { renderCall: RenderCall }, args: any, opts: { expanded?: boolean; width?: number } = {}): string[] {
	const component = def.renderCall(args, realTheme(), {
		toolCallId: "render-call-test",
		expanded: opts.expanded ?? false,
		lastComponent: undefined,
	});
	return component.render(opts.width ?? 100);
}

const LONG_TASK = Array.from({ length: 7 }, (_, i) => `task line ${i + 1}`).join("\n");

describe("delegate renderCall (T-035)", () => {
	const def = registerDelegateTool();

	it("title row carries the label and id; status follows after a colon, untruncated", () => {
		const lines = headerLines(def, { task: "Summarise the setup steps.", status: "Building the project, slowly and carefully" });
		expect(lines[0].trim()).toMatch(/^─+$/);
		expect(lines[1]).toContain("Delegate [");
		expect(lines[1]).toContain("Building the project, slowly and carefully");
		expect(lines[2]).toContain("Summarise the setup steps.");
	});

	it("shows a long status in full — no truncation ellipsis", () => {
		const status = "s".repeat(120);
		// Wide render so the full status fits on its own line uncut.
		const out = headerLines(def, { task: "x", status }, { width: 250 }).join("\n");
		expect(out).toContain(status);
		expect(out).not.toContain("…");
	});

	it("strips a trailing ellipsis from the status — the label is shown in full", () => {
		const lines = headerLines(def, { task: "x", status: "T-092 stage 1: disasm adjudication…" });
		expect(lines[1]).toContain("T-092 stage 1: disasm adjudication");
		expect(lines[1]).not.toContain("…");
		const dotLines = headerLines(def, { task: "x", status: "Building project..." });
		expect(dotLines[1]).toContain("Building project");
		expect(dotLines[1]).not.toContain("...");
	});

	it("omits the colon when no status is set", () => {
		const lines = headerLines(def, { task: "Summarise the setup steps." });
		expect(lines[1]).toContain("Delegate [");
		expect(lines[1]).not.toContain(":");
	});

	it("caps the instruction to the top 5 lines collapsed, with an expand hint", () => {
		const out = headerLines(def, { task: LONG_TASK }).join("\n");
		expect(out).toContain("task line 1");
		expect(out).toContain("task line 5");
		expect(out).not.toContain("task line 6");
		expect(out).toContain("2 more lines");
		expect(out).toContain("to expand");
	});

	it("shows the full instruction when expanded, without the hint", () => {
		const out = headerLines(def, { task: LONG_TASK }, { expanded: true }).join("\n");
		expect(out).toContain("task line 7");
		expect(out).not.toContain("more lines");
	});

	it("renders no body for an empty task", () => {
		// Separator line + title line only.
		expect(headerLines(def, { task: "" })).toHaveLength(2);
	});

	it("uses the isolated labels", () => {
		expect(headerLines(def, { task: "x", scope: "isolated" }).join("\n")).toContain("Isolated delegate [");
		expect(
			headerLines(def, { task: "x", scope: "isolated", scratch: "retain" }).join("\n"),
		).toContain("Isolated delegate (scratch retained) [");
	});
});