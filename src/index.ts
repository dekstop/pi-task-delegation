/**
 * pi-task-delegation — Pi extension entry point.
 *
 * Registers a single `delegate` tool that delegates a task to a fresh,
 * isolated in-process child AgentSession (see executor.ts). The child gets a
 * clean context (no parent history), the project working directory, and the
 * session's full toolset (built-ins plus extension tools such as MCP tools)
 * — but never the `delegate` tool (no recursive delegation).
 *
 * The pure logic lives in tool.ts (SDK-free at load time) so it is testable
 * without the Pi runtime; this file only wires the tool to the extension API.
 */
import type { ExtensionAPI, ThemeColor } from "@mariozechner/pi-coding-agent";
import {
	createBashToolDefinition,
	createEditToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	getMarkdownTheme,
	highlightCode,
	keyHint,
	SettingsManager,
} from "@mariozechner/pi-coding-agent";
import { StringEnum } from "@mariozechner/pi-ai";
import { Markdown, Text } from "@mariozechner/pi-tui";
import { Type } from "typebox";
import { resolveDelegateSettings } from "./config.js";
import { PreviewText } from "./preview.js";
import { buildStyledSegments, type SegmentCache } from "./render.js";
import { collapsePreview, PREVIEW_LIMIT_LINES, runDelegateTask, routeDelegateInput, shortIdFor, splitResultMeta, TASK_PREVIEW_LINES } from "./tool.js";
import type { DelegateToolParams } from "./tool.js";
import type { RenderModelSnapshot, TranscriptBlock } from "./executor.js";
import { buildLiveSegments, clearCompletedToolTimers, disposeToolCallHolders, type ToolCallHolder, type ToolPreviewDeps } from "./tool-preview.js";
import { getDelegate, runningIds } from "./registry.js";

const SEPARATOR_LINE = "────────────────────";
const SEPARATOR = SEPARATOR_LINE + "\n";

/**
 * Resolved `delegate.previewLines` — refreshed at the start of every
 * delegate run, so edits to the settings files are picked up on the next
 * run without per-render file I/O (and stay stable within a run).
 * Falls back to the default when unset or unreadable (e.g. rendering a
 * historical result in a fresh process).
 */
let currentPreviewLines = PREVIEW_LIMIT_LINES;

/**
 * Resolved `delegate.taskLines` — the instruction-line cap in the delegate
 * call header (top N lines when collapsed). Same refresh lifecycle as
 * currentPreviewLines.
 */
let currentTaskLines = TASK_PREVIEW_LINES;

/**
 * Per-delegate live-render state, keyed by tool call id (parallel delegates
 * each have their own stream). `blocks` is the latest snapshot pushed by
 * the executor; `cache` holds the blocks/segments as of the last styled
 * render, so unchanged prefix blocks are not re-styled on every flush.
 * `model` is the latest render-model snapshot (tool rendering); `renderCache`
 * caches renderer output by (model version, width) so the stock renderers
 * run only when the model or width changed, not per frame; `holders` holds
 * per-toolCallId renderer state (see tool-preview.ts). Deleted when the run
 * ends.
 */
interface LiveRenderState {
	blocks: TranscriptBlock[];
	cache: SegmentCache;
	model: RenderModelSnapshot | null;
	renderCache: { version: number; width: number; expanded: boolean; segments: string[] } | null;
	holders: Map<string, ToolCallHolder>;
}
const liveBlocks = new Map<string, LiveRenderState>();

function liveStateFor(toolCallId: string): LiveRenderState {
	let state = liveBlocks.get(toolCallId);
	if (!state) {
		state = {
			blocks: [],
			cache: { blocks: [], segments: [] },
			model: null,
			renderCache: null,
			holders: new Map(),
		};
		liveBlocks.set(toolCallId, state);
	}
	return state;
}

/**
 * Map a child tool name to the stock tool definition that renders it (the
 * Pi root factories; bound to the child's cwd because edit resolves its
 * disk-based diff preview against it). Undefined for tools without a stock
 * renderer — the preview then falls back to the plain "→ [tool]" line.
 */
function createStockToolDefinition(toolName: string, cwd: string): any {
	switch (toolName) {
		case "bash":
			return createBashToolDefinition(cwd);
		case "read":
			return createReadToolDefinition(cwd);
		case "edit":
			return createEditToolDefinition(cwd);
		case "write":
			return createWriteToolDefinition(cwd);
		default:
			return undefined;
	}
}

/**
 * Install the width-aware segment provider on the live preview: the stock
 * tool renderers run at the actual render width inside PreviewText.render,
 * with output cached by (model version, width, expanded) so renderer
 * invocation stays off the per-frame path. The component is invalidated because the provider
 * path does not swap the segments array identity the render cache keys on.
 */
function setToolSegmentProvider(
	component: PreviewText,
	state: LiveRenderState,
	model: RenderModelSnapshot,
	deps: ToolPreviewDeps,
	expanded: boolean,
): void {
	component.setSegmentProvider((width: number) => {
		const rc = state.renderCache;
		if (rc && rc.version === model.version && rc.width === width && rc.expanded === expanded) return rc.segments;
		const segments = buildLiveSegments(model, state.holders, deps, width, expanded);
		state.renderCache = { version: model.version, width, expanded, segments };
		return segments;
	});
	component.invalidate();
}

/**
 * Read the user (`~/.pi/agent/settings.json`) and project
 * (`<cwd>/.pi/settings.json`) `delegate` settings sections via Pi's
 * SettingsManager — which resolves the agent dir (incl. env overrides)
 * and preserves unknown, extension-specific keys. Never throws: a broken
 * settings file must not break the delegate tool.
 */
function refreshDelegateSettings(cwd: string): void {
	try {
		const manager = SettingsManager.create(cwd);
		const resolved = resolveDelegateSettings(manager.getGlobalSettings(), manager.getProjectSettings());
		currentPreviewLines = resolved.previewLines;
		currentTaskLines = resolved.taskLines;
	} catch (err) {
		console.warn("[pi-task-delegation] settings read failed; using default preview lines:", err);
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "delegate",
		label: "Delegate",
		description:
			"Delegate a self-contained task to a fresh, isolated delegate. " +
			"The delegate runs in a clean context (no shared conversation history) " +
			"with the project working directory and the session's tools (built-ins plus extension tools such as MCP tools), " +
			"but cannot delegate further. Returns the delegate's final answer. " +
			"Multiple delegate calls in a single response run in parallel.",
		promptSnippet: "Delegate a task to a fresh, isolated delegate (clean context, no further delegation)",
		promptGuidelines: [
			"Use delegate to delegate a self-contained task to a fresh delegate when the work is isolated and does not need the parent's conversation history.",
			"When there are multiple independent tasks, emit several delegate calls in a single response — they run in parallel. Only serialise when a task depends on the result of another.",
			"For parallel project-scoped delegates, give each a disjoint set of files to touch; concurrent bash commands (git, builds) are not serialised. Prefer isolated scope for parallel work where feasible.",
			"For long-running delegates, set `status` to a short human-readable label (e.g. \"Building project\") shown in the delegate's header while it runs; omit it otherwise. Write the label verbatim and in full — no trailing ellipsis, which would wrongly suggest the text is being trimmed.",
		],
		parameters: Type.Object({
			task: Type.String({ description: "The task to delegate, in natural language." }),
			scope: Type.Optional(
				StringEnum(["project", "isolated"] as const, {
					description:
						"Execution scope. 'project' (default): child works in the project directory. 'isolated': child works in a fresh, isolated directory with no project access.",
				}),
			),
			scratch: Type.Optional(
				StringEnum(["ephemeral", "retain"] as const, {
					description:
						"Scratch lifecycle for isolated scope. 'ephemeral' (default): scratch removed after the task. 'retain': scratch kept after the task. Ignored for project scope.",
				}),
			),
			status: Type.Optional(
				Type.String({
					description:
						"Short human-readable label displayed on the delegate's title row while it runs, verbatim and in full (e.g. 'Building project') — no trailing ellipsis, which would wrongly suggest the text is being trimmed. The task instruction is shown below the title row. Display-only.",
				}),
			),
		}),
		renderCall(args, theme, context) {
			const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
			const task = typeof args?.task === "string" ? args.task : "";
			const scope = args?.scope ?? "project";
			const scratch = args?.scratch;
			// Strip a trailing ellipsis: the label is shown verbatim and in
			// full, and an ellipsis would wrongly suggest it is being trimmed
			// for display (the model sometimes adds one, mimicking examples).
			const rawStatus = (typeof args?.status === "string" ? args.status : "").trim().replace(/(?:…|\.\.\.)\s*$/, "");
			const id = shortIdFor(context.toolCallId);
			let label: string;
			if (scope === "isolated") {
				label = scratch === "retain" ? "Isolated delegate (scratch retained)" : "Isolated delegate";
			} else {
				label = "Delegate";
			}
			// Title row: the label (bold toolTitle — the most prominent part)
			// plus the optional status label, shown in full. The task
			// instruction follows as body text in the default text colour
			// (readable; the bold title row carries the hierarchy): capped
			// to the top `taskLines` lines when collapsed; ctrl+o expands
			// the row and shows the full instruction.
			let content = SEPARATOR + theme.fg("toolTitle", theme.bold(`${label} [${id}]`));
			if (rawStatus) content += ": " + rawStatus;
			if (task) {
				const preview = collapsePreview(task, {
					expanded: context.expanded ?? false,
					mode: "head",
					hint: keyHint("app.tools.expand", "to expand"),
					limitLines: currentTaskLines,
				});
				content += "\n" + preview.text;
			}
			text.setText(content);
			return text;
		},
		renderResult(result, options, theme, context) {
			const first = result.content[0];
			const content = first?.type === "text" ? first.text : "";
			// options carries the render state; fall back to context for safety.
			const isPartial = options?.isPartial ?? context.isPartial;
			const expanded = options?.expanded ?? context.expanded;
			const hint = keyHint("app.tools.expand", "to expand");
			// Final result, expanded: render as Markdown so fenced code is
			// syntax highlighted (highlightCode comes via getMarkdownTheme).
			if (!isPartial && expanded && content) {
				return new Markdown(SEPARATOR + content, 0, 0, getMarkdownTheme());
			}
			// Reuse the live preview component instance across the run; start
			// fresh for the final result, which renders at its natural height —
			// once the result lands the session continues and the vertical space
			// fills back in. lastComponent may be a Markdown from an expanded
			// final render, so only reuse a PreviewText emitted during the
			// partial phase.
			const last = context.lastComponent;
			const previewComponent = isPartial && last instanceof PreviewText ? last : new PreviewText();
			if (isPartial) {
				// Live preview. Preferred path: the render model renders tool
				// calls through Pi's ACTUAL stock tool renderers at the render
				// width (they bake width into their output) — a width-aware
				// segment provider, cached by (model version, width). Fallbacks:
				// the pre-coloured block segments, else the raw status string
				// ("starting…"/"done"). Wrap at the render width and keep the
				// last `currentPreviewLines` *visual* rows under the header, so
				// the panel height is monotonic (see preview.ts). Expanded shows
				// the whole transcript, uncapped.
				const state = liveBlocks.get(context.toolCallId);
				const model = state?.model ?? null;
				const useRenderers = !!(state && model && model.items.length > 0);
				const segments =
					!useRenderers && state && state.blocks.length > 0
						? buildStyledSegments(state.blocks, { fg: (color, text) => theme.fg(color as ThemeColor, text), highlight: highlightCode }, state.cache)
						: null;
				const deps: ToolPreviewDeps | null = useRenderers && state && model
					? {
							createDef: createStockToolDefinition,
							styleDeps: { fg: (color, text) => theme.fg(color as ThemeColor, text), highlight: highlightCode },
							// The real TUI theme — read/edit/write renderers
							// throw on an undefined theme.
							theme,
						}
					: null;
				if (expanded) {
					previewComponent.setHeader(SEPARATOR_LINE);
					if (useRenderers && state && model && deps) {
						setToolSegmentProvider(previewComponent, state, model, deps, true);
					} else if (segments) previewComponent.setSegments(segments);
					else previewComponent.setText(content);
					previewComponent.setVisibleRowLimit(undefined);
				} else {
					const lineCount = content.split("\n").length;
					const hiddenLines = Math.max(0, lineCount - currentPreviewLines);
					const hintLine = hiddenLines > 0 ? `... (${hiddenLines} earlier lines${hint ? ", " + hint : ""})` : "";
					previewComponent.setHeader(hintLine ? `${SEPARATOR_LINE}\n${hintLine}` : SEPARATOR_LINE);
					if (useRenderers && state && model && deps) {
						setToolSegmentProvider(previewComponent, state, model, deps, false);
					} else if (segments) previewComponent.setSegments(segments);
					else previewComponent.setText(content);
					previewComponent.setVisibleRowLimit(currentPreviewLines);
				}
			} else {
				// Collapsed final result: the first lines of the final text.
				// The trailing metadata lines (transcript log path, scratch
				// retention/cleanup) render as a dim footer below the
				// preview, so a long result can't hide them; the LLM-facing
				// text still carries them (see mapChildResultToText).
				const { body, metaLines } = splitResultMeta(content);
				const preview = collapsePreview(body, { expanded, mode: "head", hint, limitLines: currentPreviewLines });
				previewComponent.setHeader("");
				previewComponent.setText(SEPARATOR + preview.text);
				previewComponent.setVisibleRowLimit(undefined);
				previewComponent.setFooter(metaLines.map((line) => theme.fg("muted", line)));
			}
			return previewComponent;
		},
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			// Pick up any settings.json edits before the run renders (the
			// cap stays stable for the duration of the run).
			refreshDelegateSettings(ctx.cwd);
			const toolParams: DelegateToolParams = {
				task: params.task,
				scope: params.scope,
				scratch: params.scratch,
				status: params.status,
			};
			try {
				const outcome = await runDelegateTask(
					toolCallId,
					toolParams,
					{ cwd: ctx.cwd },
					{
						signal,
						onStatus: (status) => {
							onUpdate?.({ content: [{ type: "text", text: status }], details: undefined });
						},
						onTranscript: (blocks) => {
							liveStateFor(toolCallId).blocks = blocks;
						},
						onRenderModel: (model) => {
							const state = liveStateFor(toolCallId);
							state.model = model;
							// Completed tool calls no longer need bash's 1s
							// elapsed-time timer (backstop for the final
							// non-partial render, which clears it itself when
							// it renders). Holders survive; they are dropped
							// (intervals cleared) when the run ends.
							clearCompletedToolTimers(model, state.holders);
						},
					},
				);
				// The SDK sets isError only when execute throws; a returned value
				// never sets the flag. Throwing is caught by the SDK and reported
				// to the LLM, so the parent stays usable.
				if (!outcome.ok) {
					throw new Error(outcome.text);
				}
				// `details` is required by AgentToolResult; we have no structured
				// payload to render, so undefined (same as the built-in write tool).
				return { content: [{ type: "text", text: outcome.text }], details: undefined };
			} finally {
				// The run is over: no further partial renders will style from
				// these blocks (the final result renders from the result text).
				// Drop the renderer holders, clearing any bash elapsed-time
				// interval — a partial result that never got finalised would
				// otherwise hold the event loop forever.
				const state = liveBlocks.get(toolCallId);
				if (state) disposeToolCallHolders(state.holders);
				liveBlocks.delete(toolCallId);
			}
		},
	});

	pi.registerCommand("delegate", {
		description:
			"Send a steering message to a running delegate: '/delegate <message>' (single running) or '/delegate <id> <message>'.",
		getArgumentCompletions: (prefix) => {
			const matches = runningIds().filter((id) => id.startsWith(prefix));
			return matches.length > 0 ? matches.map((id) => ({ value: id, label: id })) : null;
		},
		async handler(args, ctx) {
			const routing = routeDelegateInput(args, runningIds());
			if (routing.kind === "error") {
				ctx.ui.notify(routing.message, "error");
				return;
			}
			const handle = getDelegate(routing.id);
			if (!handle) {
				ctx.ui.notify("Delegate finished before the message was delivered.", "error");
				return;
			}
			try {
				await handle.steer(routing.message);
				// Removable confirmation: a notify() line is a permanent chat
				// entry, so use a widget instead — cleared once the delegate
				// actually picks the message up, which can take a while
				// (steering is delivered after the current turn's tool calls).
				const widgetKey = `delegate-steer-${routing.id}`;
				ctx.ui.setWidget(widgetKey, [`Sent to delegate ${routing.id}…`]);
				handle.onSteerSettled(() => ctx.ui.setWidget(widgetKey, undefined));
			} catch {
				ctx.ui.notify("Delegate finished before the message was delivered.", "error");
			}
		},
	});
}
