/**
 * Repro: red "old text not found" flash on edit calls in the delegate preview.
 *
 * Mirrors the delegate's real event sequence for a streamed edit call:
 *  - toolcall_end sets argsComplete (no flush scheduled by the executor)
 *  - the child's edit executes and writes the file within ms; execution_end
 *    sets result (no flush scheduled on success either)
 *  - the first flush that sees argsComplete=true therefore happens AFTER the
 *    write — the stock renderCall kicks off its async disk-based diff preview
 *    (computeEditsDiff), which now reads the POST-EDIT file → oldText missing
 *    → error preview. The next flush re-renders it red; the flush after that
 *    renderResult has overwritten it with the real diff.
 */
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createEditToolDefinition, initTheme } from "@mariozechner/pi-coding-agent";
import type { ToolCallRenderData } from "../src/executor.js";
import { renderToolCallLines, type ToolCallHolder, type ToolPreviewDeps } from "../src/tool-preview.js";

describe("edit preview race (repro)", () => {
	it("flashes a red not-found error, then recovers to the diff", async () => {
		initTheme();
		const theme = (globalThis as any)[Symbol.for("@mariozechner/pi-coding-agent:theme")];
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edit-race-"));
		try {
			const file = path.join(dir, "sample.txt");
			fs.writeFileSync(file, "alpha\nbeta\ngamma\n");

			const deps: ToolPreviewDeps = {
				createDef: (_toolName, cwd) => createEditToolDefinition(cwd),
				styleDeps: { fg: (_c, t) => t, highlight: (c) => [c] },
				theme,
			};
			const holders = new Map<string, ToolCallHolder>();

			// Run the real edit execute first — this is what the child does
			// between toolcall_end and the next text delta.
			const def = createEditToolDefinition(dir);
			const execResult = await def.execute(
				"c1",
				{ path: "sample.txt", edits: [{ oldText: "beta", newText: "BETA" }] },
				undefined,
				() => {},
				{},
			);

			// First flush that sees argsComplete — result already known
			// (execution_end fired before the next scheduled flush).
			const data: ToolCallRenderData = {
				toolName: "edit",
				args: { path: "sample.txt", edits: [{ oldText: "beta", newText: "BETA" }] },
				cwd: dir,
				executionStarted: true,
				argsComplete: true,
				isPartial: false,
				isError: false,
				result: execResult as any,
			};

			// Flush 1: renderCall kicks off the async disk diff preview;
			// renderResult sets the real diff. No red yet.
			const flush1 = renderToolCallLines(holders, "c1", data, deps, 80, false).join("\n");

			// The async preview compute lands — it reads the post-edit file.
			await new Promise((r) => setTimeout(r, 50));

			// Flush 2: the stale preview error overwrote the real diff.
			const flush2 = renderToolCallLines(holders, "c1", data, deps, 80, false).join("\n");

			// Flush 3: renderResult re-set the real diff on flush 2; now shown.
			const flush3 = renderToolCallLines(holders, "c1", data, deps, 80, false).join("\n");

			console.log("--- flush1 ---\n" + flush1);
			console.log("--- flush2 ---\n" + flush2);
			console.log("--- flush3 ---\n" + flush3);

			expect(flush2).toContain("Could not find the exact text");
			expect(flush3).not.toContain("Could not find");
			expect(flush3).toContain("BETA");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}, 10_000);
});