/**
 * T-032 regression: edit calls in the delegate preview must not flash a
 * red "old text not found" error.
 *
 * Before the fix, the stock edit renderer's async disk-based diff preview
 * was kicked off on the first flush that saw argsComplete — which in a
 * delegate lands AFTER the child's edit has written the file (flushes
 * coalesce at 100ms and end events don't schedule one). The preview read
 * post-edit content, failed to match oldText, and overwrote the real diff
 * with a red error until the next flush restored it. The fix withholds
 * argsComplete from renderCall once the result is known, so the real diff
 * comes straight from renderResult (result.details.diff).
 */
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createEditToolDefinition, initTheme } from "@mariozechner/pi-coding-agent";
import type { ExtensionContext } from "@mariozechner/pi-coding-agent";
import type { ToolCallRenderData } from "../src/executor.js";
import { renderToolCallLines, type ToolCallHolder, type ToolPreviewDeps } from "../src/tool-preview.js";

const ARGS = { path: "sample.txt", edits: [{ oldText: "beta", newText: "BETA" }] };
const NOT_FOUND = "Could not find the exact text";

function makeDeps(cwd: string): ToolPreviewDeps {
	initTheme();
	const theme = (globalThis as any)[Symbol.for("@mariozechner/pi-coding-agent:theme")];
	return {
		createDef: (_toolName, cwd) => createEditToolDefinition(cwd),
		styleDeps: { fg: (_c, t) => t, highlight: (c) => [c] },
		theme,
	};
}

describe("edit preview not-found flash (T-032)", () => {
	it("settled edit (result known at first flush) shows the diff, never the error", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edit-race-"));
		try {
			fs.writeFileSync(path.join(dir, "sample.txt"), "alpha\nbeta\ngamma\n");
			const deps = makeDeps(dir);
			const holders = new Map<string, ToolCallHolder>();

			// Run the real edit execute — this is what the child does between
			// toolcall_end and the next scheduled flush.
			const execResult = (await createEditToolDefinition(dir).execute(
				"c1",
				ARGS,
				undefined,
				() => {},
				// The edit tool ignores the context (execute(_…, _ctx)); the
				// stub only needs to satisfy the ToolDefinition signature.
				{} as ExtensionContext,
			)) as any;

			const data: ToolCallRenderData = {
				toolName: "edit",
				args: ARGS,
				cwd: dir,
				executionStarted: true,
				argsComplete: true,
				isPartial: false,
				isError: false,
				result: execResult,
			};

			// Flush 1: result already known — renderCall must not kick off the
			// disk preview; renderResult sets the real diff.
			const flush1 = renderToolCallLines(holders, "c1", data, deps, 80, false).join("\n");
			expect(flush1).not.toContain(NOT_FOUND);

			// Any stale preview computation would land during this wait.
			await new Promise((r) => setTimeout(r, 50));

			// Flush 2: the diff is shown directly — no red-error frame.
			const flush2 = renderToolCallLines(holders, "c1", data, deps, 80, false).join("\n");
			expect(flush2).not.toContain(NOT_FOUND);
			expect(flush2).toContain("BETA");

			// Flush 3: stable.
			const flush3 = renderToolCallLines(holders, "c1", data, deps, 80, false).join("\n");
			expect(flush3).not.toContain(NOT_FOUND);
			expect(flush3).toContain("BETA");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}, 10_000);

	it("pre-execution diff preview still shows while the result is unknown", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edit-preexec-"));
		try {
			fs.writeFileSync(path.join(dir, "sample.txt"), "alpha\nbeta\ngamma\n");
			const deps = makeDeps(dir);
			const holders = new Map<string, ToolCallHolder>();
			// File NOT yet edited — the mid-run case where the first
			// argsComplete flush happens before execution_end.
			const data: ToolCallRenderData = {
				toolName: "edit",
				args: ARGS,
				cwd: dir,
				executionStarted: true,
				argsComplete: true,
				isPartial: false,
				isError: false,
			};

			// Flush 1 kicks off the disk-based preview (result unknown).
			renderToolCallLines(holders, "c1", data, deps, 80, false);
			await new Promise((r) => setTimeout(r, 50));

			const flush2 = renderToolCallLines(holders, "c1", data, deps, 80, false).join("\n");
			expect(flush2).toContain("BETA");
			expect(flush2).not.toContain(NOT_FOUND);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}, 10_000);

	it("a failed edit still renders its error result", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edit-failed-"));
		try {
			fs.writeFileSync(path.join(dir, "sample.txt"), "alpha\nbeta\ngamma\n");
			const deps = makeDeps(dir);
			const data: ToolCallRenderData = {
				toolName: "edit",
				args: ARGS,
				cwd: dir,
				executionStarted: true,
				argsComplete: true,
				isPartial: false,
				isError: true,
				result: {
					content: [{ type: "text", text: `${NOT_FOUND} in sample.txt. The old text must match exactly including all whitespace and newlines.` }],
					details: undefined,
				},
			};
			const out = renderToolCallLines(new Map(), "c1", data, deps, 80, false).join("\n");
			expect(out).toContain(NOT_FOUND);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});