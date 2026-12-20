/**
 * tool-preview tests (T-028.3): the stock-renderer glue with fakes
 * (invocation order, width, per-call state/lastComponent threading,
 * try/catch fallback, interval hygiene), plus a real-renderer pass with
 * initTheme() for bash + read.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	createBashToolDefinition,
	createReadToolDefinition,
	initTheme,
} from "@mariozechner/pi-coding-agent";
import type { RenderModelItem, RenderModelSnapshot, ToolCallRenderData } from "../src/executor.js";
import {
	buildLiveSegments,
	clearCompletedToolTimers,
	disposeToolCallHolders,
	renderToolCallLines,
	type ToolCallHolder,
	type ToolPreviewDeps,
} from "../src/tool-preview.js";

function toolData(over: Partial<ToolCallRenderData> = {}): ToolCallRenderData {
	return {
		toolName: "bash",
		args: { command: "ls" },
		cwd: "/cwd",
		executionStarted: false,
		argsComplete: false,
		isPartial: false,
		isError: false,
		...over,
	};
}

function makeModel(items: RenderModelItem[], toolCalls: [string, ToolCallRenderData][] = []): RenderModelSnapshot {
	return { version: 1, items, toolCalls: new Map(toolCalls) };
}

/**
 * Fake tool definition: records every renderer invocation (fn, args, ctx)
 * and returns components rendering a single identifiable line.
 */
function makeFakeDeps(over: { createDef?: (toolName: string, cwd: string) => any } = {}): { deps: ToolPreviewDeps; calls: any[] } {
	const calls: any[] = [];
	const deps: ToolPreviewDeps = {
		createDef:
			over.createDef ??
			((_name: string, _cwd: string) => ({
				renderCall: (args: any, _theme: any, ctx: any) => {
					calls.push({ fn: "renderCall", args, ctx });
					return { render: (width: number) => [`call(${JSON.stringify(args)})@w${width}`] };
				},
				renderResult: (result: any, options: any, _theme: any, ctx: any) => {
					calls.push({ fn: "renderResult", result, options, ctx });
					return { render: (width: number) => [`result(p=${options.isPartial})@w${width}`] };
				},
			})),
		styleDeps: { fg: (color, text) => `<${color}>${text}</${color}>`, highlight: (code) => [code] },
		theme: { fake: true },
	};
	return { deps, calls };
}

describe("renderToolCallLines (fake renderers)", () => {
	it("renders call then result at the given width, with the right context fields", () => {
		const { deps, calls } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		const data = toolData({
			executionStarted: true,
			argsComplete: true,
			result: { content: [{ type: "text", text: "out" }] },
		});
		const lines = renderToolCallLines(holders, "c1", data, deps, 73, false);
		expect(lines).toEqual(["call({\"command\":\"ls\"})@w73", "result(p=false)@w73"]);
		expect(calls.map((c) => c.fn)).toEqual(["renderCall", "renderResult"]);
		const [callCtx, resultCtx] = [calls[0].ctx, calls[1].ctx];
		expect(callCtx).toMatchObject({
			toolCallId: "c1",
			cwd: "/cwd",
			args: { command: "ls" },
			executionStarted: true,
			// Result already known → renderCall is withheld args completion so
			// the stock edit renderer skips its stale disk-based preview (T-032).
			argsComplete: false,
			isPartial: false,
			isError: false,
			expanded: false,
			showImages: false,
			lastComponent: undefined,
		});
		// renderResult keeps the truthful flag — nothing gates on it there.
		expect(resultCtx).toMatchObject({ toolCallId: "c1", isPartial: false, isError: false, argsComplete: true });
		expect(calls[0].args).toEqual({ command: "ls" });
		expect(calls[1].result).toEqual({ content: [{ type: "text", text: "out" }], details: undefined });
	});

	it("passes the partial/error flags through to renderResult", () => {
		const { deps, calls } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		renderToolCallLines(
			holders,
			"c1",
			toolData({ isPartial: true, isError: true, result: { content: [] } }),
			deps,
			40,
			false,
		);
		expect(calls[1].options).toEqual({ expanded: false, isPartial: true });
		expect(calls[1].ctx.isError).toBe(true);
		expect(calls[1].ctx.isPartial).toBe(true);
	});

	it("propagates the expanded flag to renderCall ctx and renderResult options", () => {
		const { deps, calls } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		renderToolCallLines(
			holders,
			"c1",
			toolData({ executionStarted: true, result: { content: [] } }),
			deps,
			40,
			true,
		);
		expect(calls[0].ctx.expanded).toBe(true);
		expect(calls[1].ctx.expanded).toBe(true);
		expect(calls[1].options).toEqual({ expanded: true, isPartial: false });
	});

	it("skips renderResult when no result is known yet", () => {
		const { deps, calls } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		renderToolCallLines(holders, "c1", toolData(), deps, 40, false);
		expect(calls.map((c) => c.fn)).toEqual(["renderCall"]);
	});

	it("reuses the holder across flushes: same state, lastComponent threaded, fresh state per call", () => {
		const { deps, calls } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		const data = toolData();
		renderToolCallLines(holders, "c1", data, deps, 40, false);
		renderToolCallLines(holders, "c1", data, deps, 40, false);
		renderToolCallLines(holders, "c2", data, deps, 40, false);
		// Same holder across flushes for one call: identical state object…
		expect(calls[0].ctx.state).toBe(calls[1].ctx.state);
		// …and the second call reuses the previous component as lastComponent.
		expect(calls[1].ctx.lastComponent).toBeDefined();
		// A different tool call gets a FRESH state object (bash timing lives there).
		expect(calls[2].ctx.state).not.toBe(calls[0].ctx.state);
		expect(holders.size).toBe(2);
	});

	it("degrades to no lines when the definition has no renderer (unknown tool)", () => {
		const { deps } = makeFakeDeps({ createDef: () => undefined });
		const lines = renderToolCallLines(new Map(), "c1", toolData(), deps, 40, false);
		expect(lines).toEqual([]);
	});

	it("trims trailing empty lines from an empty result render", () => {
		const deps = makeFakeDeps({
			createDef: () => ({
				renderCall: () => ({ render: () => ["call"] }),
				renderResult: () => ({ render: () => ["", ""] }),
			}),
		}).deps;
		const lines = renderToolCallLines(
			new Map(),
			"c1",
			toolData({ result: { content: [] } }),
			deps,
			40,
			false,
		);
		expect(lines).toEqual(["call"]);
	});
});

describe("hint neutralisation", () => {
	// The stock renderers emit `... (N more lines,` + key hint + unstyled `)`
	// (read/write/grep/ls) or `... N more lines (ctrl+o to expand)` (bash).
	// Nested in the preview the keybinding is a dead end — collapsed renders
	// get a neutral muted note; expanded bash loses its "to collapse" offer.
	function fakeHintDeps(resultLines: string[]) {
		return makeFakeDeps({
			createDef: () => ({
				renderCall: () => ({ render: () => ["call"] }),
				renderResult: () => ({ render: () => resultLines }),
			}),
		}).deps;
	}

	it("rewrites the read/write own-line hint to a neutral muted note", () => {
		const hint = "\u001b[38;2;128;128;128m... (12 more lines,\u001b[39m \u001b[38;2;102;102;102mctrl+o\u001b[39m\u001b[38;2;128;128;128m to expand\u001b[39m)";
		const deps = fakeHintDeps([hint]);
		const lines = renderToolCallLines(
			new Map(),
			"c1",
			toolData({ toolName: "read", result: { content: [] } }),
			deps,
			80,
			false,
		);
		expect(lines[1]).toBe("<muted>... (12 more lines — preview only)</muted>");
	});

	it("rewrites the write hint that includes the total line count", () => {
		const hint = "\u001b[38;2;128;128;128m... (5 more lines, 12 total,\u001b[39m \u001b[38;2;102;102;102mctrl+o\u001b[39m\u001b[38;2;128;128;128m to expand\u001b[39m)";
		const deps = fakeHintDeps([hint]);
		const lines = renderToolCallLines(
			new Map(),
			"c1",
			toolData({ toolName: "write", result: { content: [] } }),
			deps,
			80,
			false,
		);
		expect(lines[1]).toBe("<muted>... (5 more lines — preview only)</muted>");
	});

	it("rewrites the bash status-line fragment but keeps other status parts", () => {
		const frag = "\u001b[38;2;128;128;128m... 9 more lines\u001b[39m (\u001b[38;2;102;102;102mctrl+o\u001b[39m\u001b[38;2;128;128;128m to expand\u001b[39m)";
		const deps = fakeHintDeps([`\u001b[32mexit 0\u001b[39m ${frag} \u001b[33mtruncated\u001b[39m`]);
		const lines = renderToolCallLines(
			new Map(),
			"c1",
			toolData({ result: { content: [] } }),
			deps,
			80,
			false,
		);
		expect(lines[1]).toContain("<muted>... (9 more lines — preview only)</muted>");
		expect(lines[1]).toContain("\u001b[32mexit 0\u001b[39m");
		expect(lines[1]).toContain("\u001b[33mtruncated\u001b[39m");
		expect(lines[1]).not.toContain("to expand");
	});

	it("leaves content lines alone and drops the expanded bash collapse hint", () => {
		// Expanded bash emits only "(ctrl+o to collapse)" — no "more lines" part.
		const deps = fakeHintDeps(["first line", "second line", "\u001b[32mexit 0\u001b[39m (\u001b[38;2;102;102;102mctrl+o\u001b[39m\u001b[38;2;128;128;128m to collapse\u001b[39m)"]);
		const lines = renderToolCallLines(
			new Map(),
			"c1",
			toolData({ result: { content: [] } }),
			deps,
			80,
			true,
		);
		expect(lines.slice(1)).toEqual(["first line", "second line", "\u001b[32mexit 0\u001b[39m"]);
	});

	it("does not rewrite hints in the call lines of non-write tools", () => {
		// Guard: the neutraliser is pattern-gated; a read call line carrying
		// no hint passes through untouched.
		const deps = makeFakeDeps().deps;
		const lines = renderToolCallLines(
			new Map(),
			"c1",
			toolData({ toolName: "read", result: { content: [] } }),
			deps,
			80,
			false,
		);
		expect(lines).toEqual(['call({"command":"ls"})@w80', 'result(p=false)@w80']);
	});
});

describe("buildLiveSegments", () => {
	it("orders thinking/text/tool items with blank-line separators", () => {
		const { deps } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		const model = makeModel(
			[
				{ kind: "thinking", text: "hmm" },
				{ kind: "tool", toolCallId: "c1" },
				{ kind: "text", text: "done" },
			],
			[["c1", toolData()]],
		);
		expect(buildLiveSegments(model, holders, deps, 40, false)).toEqual([
			"<thinkingText>hmm</thinkingText>",
			'\ncall({"command":"ls"})@w40',
			"\ndone",
		]);
	});

	it("falls back to the plain tool line when the renderer throws", () => {
		const { deps } = makeFakeDeps({
			createDef: () => ({
				renderCall: () => {
					throw new Error("boom");
				},
			}),
		});
		const model = makeModel([{ kind: "tool", toolCallId: "c1" }], [["c1", toolData({ toolName: "read" })]]);
		expect(buildLiveSegments(model, new Map(), deps, 40, false)).toEqual(["<toolTitle>→ [read]</toolTitle>"]);
	});

	it("falls back to the plain tool line when there is no stock definition", () => {
		const { deps } = makeFakeDeps({ createDef: () => undefined });
		const model = makeModel([{ kind: "tool", toolCallId: "c1" }], [["c1", toolData({ toolName: "grep" })]]);
		expect(buildLiveSegments(model, new Map(), deps, 40, false)).toEqual(["<toolTitle>→ [grep]</toolTitle>"]);
	});

	it("skips tool items whose data is missing and trims trailing newlines on text", () => {
		const { deps } = makeFakeDeps();
		const model = makeModel([
			{ kind: "tool", toolCallId: "missing" },
			{ kind: "text", text: "answer\n\n\n" },
		]);
		expect(buildLiveSegments(model, new Map(), deps, 40, false)).toEqual(["answer"]);
	});
});

describe("interval hygiene", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("clears the elapsed-time interval of completed calls only", () => {
		const clearSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(() => {});
		const holders = new Map<string, ToolCallHolder>();
		holders.set("done", { def: {}, state: { interval: 111 }, callComponent: null, resultComponent: null });
		holders.set("running", { def: {}, state: { interval: 222 }, callComponent: null, resultComponent: null });
		const model = makeModel(
			[
				{ kind: "tool", toolCallId: "done" },
				{ kind: "tool", toolCallId: "running" },
			],
			[
				["done", toolData({ result: { content: [] } })],
				["running", toolData({ isPartial: true, result: { content: [] } })],
			],
		);
		clearCompletedToolTimers(model, holders);
		const cleared = clearSpy.mock.calls.map((c) => c[0]);
		expect(cleared).toContain(111);
		expect(cleared).not.toContain(222);
	});

	it("disposeToolCallHolders clears every interval and empties the map", () => {
		const clearSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(() => {});
		const holders = new Map<string, ToolCallHolder>();
		holders.set("a", { def: {}, state: { interval: 333 }, callComponent: null, resultComponent: null });
		holders.set("b", { def: {}, state: {}, callComponent: null, resultComponent: null });
		disposeToolCallHolders(holders);
		expect(clearSpy.mock.calls.map((c) => c[0])).toEqual([333, undefined]);
		expect(holders.size).toBe(0);
	});
});

describe("real stock renderers (initTheme)", () => {
	it("bash renders a bold $ cmd line and its output; partial renders leave a clearable interval", () => {
		initTheme();
		const theme = (globalThis as any)[Symbol.for("@mariozechner/pi-coding-agent:theme")];
		expect(theme).toBeDefined();
		const deps: ToolPreviewDeps = {
			createDef: (toolName, cwd) => createBashToolDefinition(cwd),
			styleDeps: { fg: (c, t) => t, highlight: (c) => [c] },
			theme,
		};
		const holders = new Map<string, ToolCallHolder>();
		const lines = renderToolCallLines(
			holders,
			"real-bash",
			toolData({
				toolName: "bash",
				args: { command: "echo hello" },
				executionStarted: true,
				argsComplete: true,
				result: { content: [{ type: "text", text: "hello\n" }] },
			}),
			deps,
			80,
			false,
		);
		const out = lines.join("\n");
		expect(out).toContain("$ echo hello");
		expect(out).toContain("hello");
		expect(out).toContain("Took");
		expect(holders.size).toBe(1);

		// A partial render starts bash's 1s elapsed-time timer on the holder
		// state; disposing the holders must clear it (no event-loop leak).
		const clearSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(() => {});
		renderToolCallLines(
			holders,
			"real-bash-partial",
			toolData({
				toolName: "bash",
				args: { command: "sleep 5" },
				executionStarted: true,
				argsComplete: true,
				isPartial: true,
				result: { content: [{ type: "text", text: "" }] },
			}),
			deps,
			80,
			false,
		);
		const partialHolder = holders.get("real-bash-partial");
		expect(partialHolder?.state.interval).toBeDefined();
		disposeToolCallHolders(holders);
		expect(clearSpy).toHaveBeenCalledWith(partialHolder!.state.interval);
		expect(holders.size).toBe(0);
		vi.restoreAllMocks();
	});

	it("read renders the path and the file content", () => {
		initTheme();
		const theme = (globalThis as any)[Symbol.for("@mariozechner/pi-coding-agent:theme")];
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tp-read-"));
		try {
			fs.writeFileSync(path.join(dir, "sample.txt"), "first line\nsecond line\n");
			const deps: ToolPreviewDeps = {
				createDef: (_toolName, cwd) => createReadToolDefinition(cwd),
				styleDeps: { fg: (c, t) => t, highlight: (c) => [c] },
				theme,
			};
			const lines = renderToolCallLines(
				new Map(),
				"real-read",
				toolData({
					toolName: "read",
					args: { path: "sample.txt" },
					cwd: dir,
					argsComplete: true,
					result: { content: [{ type: "text", text: "first line\nsecond line\n" }] },
				}),
				deps,
				80,
				false,
		);
			const out = lines.join("\n");
			expect(out).toContain("sample.txt");
			expect(out).toContain("first line");
			expect(out).toContain("second line");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("read of a long file shows the neutral note collapsed and the full content expanded", () => {
		initTheme();
		const theme = (globalThis as any)[Symbol.for("@mariozechner/pi-coding-agent:theme")];
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tp-read-long-"));
		try {
			const longText = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
			fs.writeFileSync(path.join(dir, "long.txt"), longText);
			const deps: ToolPreviewDeps = {
				createDef: (_toolName, cwd) => createReadToolDefinition(cwd),
				styleDeps: { fg: (c, t) => t, highlight: (c) => [c] },
				theme,
			};
			const data = toolData({
				toolName: "read",
				args: { path: "long.txt" },
				cwd: dir,
				argsComplete: true,
				result: { content: [{ type: "text", text: longText }] },
			});
			const collapsed = renderToolCallLines(new Map(), "c-collapsed", data, deps, 80, false).join("\n");
			// The stock hint (with its dead ctrl+o offer) must be gone, replaced
			// by the neutral note; only the 10-line preview remains.
			expect(collapsed).not.toContain("to expand");
			expect(collapsed).toContain("... (20 more lines — preview only)");
			expect(collapsed).toContain("line 10");
			expect(collapsed).not.toContain("line 11\n");
			const expanded = renderToolCallLines(new Map(), "c-expanded", data, deps, 80, true).join("\n");
			expect(expanded).toContain("line 30");
			expect(expanded).not.toContain("preview only");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});