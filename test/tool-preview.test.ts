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
		const lines = renderToolCallLines(holders, "c1", data, deps, 73);
		expect(lines).toEqual(["call({\"command\":\"ls\"})@w73", "result(p=false)@w73"]);
		expect(calls.map((c) => c.fn)).toEqual(["renderCall", "renderResult"]);
		const [callCtx, resultCtx] = [calls[0].ctx, calls[1].ctx];
		expect(callCtx).toMatchObject({
			toolCallId: "c1",
			cwd: "/cwd",
			args: { command: "ls" },
			executionStarted: true,
			argsComplete: true,
			isPartial: false,
			isError: false,
			expanded: false,
			showImages: false,
			lastComponent: undefined,
		});
		expect(resultCtx).toMatchObject({ toolCallId: "c1", isPartial: false, isError: false });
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
		);
		expect(calls[1].options).toEqual({ expanded: false, isPartial: true });
		expect(calls[1].ctx.isError).toBe(true);
		expect(calls[1].ctx.isPartial).toBe(true);
	});

	it("skips renderResult when no result is known yet", () => {
		const { deps, calls } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		renderToolCallLines(holders, "c1", toolData(), deps, 40);
		expect(calls.map((c) => c.fn)).toEqual(["renderCall"]);
	});

	it("reuses the holder across flushes: same state, lastComponent threaded, fresh state per call", () => {
		const { deps, calls } = makeFakeDeps();
		const holders = new Map<string, ToolCallHolder>();
		const data = toolData();
		renderToolCallLines(holders, "c1", data, deps, 40);
		renderToolCallLines(holders, "c1", data, deps, 40);
		renderToolCallLines(holders, "c2", data, deps, 40);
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
		const lines = renderToolCallLines(new Map(), "c1", toolData(), deps, 40);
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
		);
		expect(lines).toEqual(["call"]);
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
		expect(buildLiveSegments(model, holders, deps, 40)).toEqual([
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
		expect(buildLiveSegments(model, new Map(), deps, 40)).toEqual(["<toolTitle>→ [read]</toolTitle>"]);
	});

	it("falls back to the plain tool line when there is no stock definition", () => {
		const { deps } = makeFakeDeps({ createDef: () => undefined });
		const model = makeModel([{ kind: "tool", toolCallId: "c1" }], [["c1", toolData({ toolName: "grep" })]]);
		expect(buildLiveSegments(model, new Map(), deps, 40)).toEqual(["<toolTitle>→ [grep]</toolTitle>"]);
	});

	it("skips tool items whose data is missing and trims trailing newlines on text", () => {
		const { deps } = makeFakeDeps();
		const model = makeModel([
			{ kind: "tool", toolCallId: "missing" },
			{ kind: "text", text: "answer\n\n\n" },
		]);
		expect(buildLiveSegments(model, new Map(), deps, 40)).toEqual(["answer"]);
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
			);
			const out = lines.join("\n");
			expect(out).toContain("sample.txt");
			expect(out).toContain("first line");
			expect(out).toContain("second line");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});