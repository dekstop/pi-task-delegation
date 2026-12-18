/**
 * Live-preview tool rendering — invokes Pi's ACTUAL stock tool renderers
 * (createBashToolDefinition etc. → renderCall/renderResult) so the delegate
 * preview's tool calls and tool output look like the main agent's. See
 * .pi/specs/T-028-renderer-reuse.md.
 *
 * Deliberately SDK-free: the stock definitions come in through an injected
 * factory (index.ts wires the real root factories + the real theme), so this
 * module is unit-testable with fakes — and the real renderers can be
 * exercised from tests.
 *
 * The renderers bake the render width into their output (bash pads, read
 * truncates/collapses, edit sizes its box), so segments are built at the
 * actual render width — the width-aware provider in PreviewText.
 */
import type { RenderModelSnapshot, ToolCallRenderData } from "./executor.js";
import { styleBlock, type StyleDeps } from "./render.js";

/**
 * Renderer state for one tool call, created lazily on first render and
 * reused across flushes so component reuse (bash's setText, edit's
 * cached diff preview) and elapsed timings survive. `state` must be a
 * FRESH object per tool call — the renderers keep timing/intervals
 * (bash) and the call component (edit) in it.
 */
export interface ToolCallHolder {
	def: any;
	state: Record<string, any>;
	callComponent: any;
	resultComponent: any;
}

export interface ToolPreviewDeps {
	/**
	 * Create the stock tool definition for a tool name, bound to the
	 * child's cwd (edit resolves its disk-based diff preview against it).
	 * Undefined for tools without a stock renderer.
	 */
	createDef: (toolName: string, cwd: string) => any;
	/** Styling for thinking/text items (theme.fg + highlightCode). */
	styleDeps: StyleDeps;
	/** The real theme (read/edit/write renderers throw on undefined). */
	theme: any;
}

/** Pop trailing empty lines so an empty renderResult adds no blank row. */
function trimTrailingEmpty(lines: string[]): string[] {
	const out = lines.slice();
	while (out.length > 0 && out[out.length - 1] === "") out.pop();
	return out;
}

/**
 * Render one tool call (+ its result, when known) through the stock
 * renderers at `width`, returning the rendered lines. Mirrors
 * ToolExecutionComponent's flow minus its chrome (no background box,
 * spacer or hide-when-empty): renderCall first, then renderResult —
 * order matters for bash, whose renderCall records state.startedAt
 * before a partial renderResult starts its elapsed-time timer.
 */
export function renderToolCallLines(
	holders: Map<string, ToolCallHolder>,
	toolCallId: string,
	data: ToolCallRenderData,
	deps: ToolPreviewDeps,
	width: number,
): string[] {
	let holder = holders.get(toolCallId);
	const def = holder?.def ?? deps.createDef(data.toolName, data.cwd);
	if (!def || typeof def.renderCall !== "function") return [];
	if (!holder) {
		holder = { def, state: {}, callComponent: undefined, resultComponent: undefined };
		holders.set(toolCallId, holder);
	}
	const ctxBase = {
		toolCallId,
		cwd: data.cwd,
		// Push-driven redraws: the executor flushes at ~10/s and each flush
		// re-invokes the renderers, so the renderers' invalidate hook only
		// has to exist (edit's async diff preview lands and is picked up
		// when renderCall is next re-invoked — it caches per args, no
		// re-I/O for identical args).
		invalidate: () => {},
		state: holder.state,
		expanded: false,
		showImages: false,
	};
	holder.callComponent = def.renderCall(data.args, deps.theme, {
		...ctxBase,
		args: data.args,
		executionStarted: data.executionStarted,
		argsComplete: data.argsComplete,
		isPartial: false,
		isError: false,
		lastComponent: holder.callComponent,
	});
	const lines: string[] = holder.callComponent?.render(width) ?? [];
	if (data.result !== undefined && typeof def.renderResult === "function") {
		holder.resultComponent = def.renderResult(
			{ content: data.result.content, details: data.result.details },
			{ expanded: false, isPartial: data.isPartial },
			deps.theme,
			{
				...ctxBase,
				args: data.args,
				executionStarted: data.executionStarted,
				argsComplete: data.argsComplete,
				isPartial: data.isPartial,
				isError: data.isError,
				lastComponent: holder.resultComponent,
			},
		);
		const resultLines = holder.resultComponent?.render(width);
		if (resultLines) lines.push(...resultLines);
	}
	return trimTrailingEmpty(lines);
}

/**
 * Build the whole live-preview body as segments at `width`: thinking/text
 * items styled as before (width-independent), tool items rendered through
 * the stock renderers. Renderer failures degrade to the plain "→ [tool]"
 * line rather than breaking the preview.
 */
export function buildLiveSegments(
	model: RenderModelSnapshot,
	holders: Map<string, ToolCallHolder>,
	deps: ToolPreviewDeps,
	width: number,
): string[] {
	const segments: string[] = [];
	let started = false;
	const push = (segment: string) => {
		segments.push(started ? "\n" + segment : segment);
		started = true;
	};
	for (const item of model.items) {
		if (item.kind === "tool") {
			const data = model.toolCalls.get(item.toolCallId);
			if (!data) continue;
			let segment: string | null = null;
			try {
				const lines = renderToolCallLines(holders, item.toolCallId, data, deps, width);
				if (lines.length > 0) segment = lines.join("\n");
			} catch {
				// Renderer threw (unexpected args shape, theme hiccup): fall
				// back to the plain line rather than lose the whole preview.
				segment = null;
			}
			if (!segment) {
				segment = styleBlock({ kind: "toolStart", text: `→ [${data.toolName}]` }, deps.styleDeps);
			}
			push(segment);
		} else {
			const styled = styleBlock({ kind: item.kind, text: item.text.replace(/\n+$/, "") }, deps.styleDeps);
			if (styled) push(styled);
		}
	}
	return segments;
}

/**
 * A completed tool call no longer needs bash's 1s elapsed-time timer.
 * The final (non-partial) renderResult clears the timer itself when it
 * renders; this is the backstop for completed calls whose final render
 * never happened before the next flush. Holders are kept — the timing
 * state (startedAt) must survive so "Took Ns" stays correct — and
 * disposeToolCallHolders() drops them at the end of the run.
 */
export function clearCompletedToolTimers(
	model: RenderModelSnapshot,
	holders: Map<string, ToolCallHolder>,
): void {
	for (const [toolCallId, data] of model.toolCalls) {
		if (data.isPartial) continue;
		const holder = holders.get(toolCallId);
		if (holder) clearInterval(holder.state?.interval);
	}
}

/**
 * Drop all renderer holders, clearing any bash elapsed-time interval.
 * A partial renderResult that never gets finalised leaves its 1s interval
 * running forever, holding the event loop — so this runs when the delegate
 * finishes (and defensively wherever holders are discarded).
 */
export function disposeToolCallHolders(holders: Map<string, ToolCallHolder>): void {
	for (const holder of holders.values()) {
		clearInterval(holder.state?.interval);
	}
	holders.clear();
}