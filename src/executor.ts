/**
 * Child agent session executor.
 *
 * Runs a delegated task in a fresh, in-process child AgentSession with a
 * clean context (no parent history). The child receives the explicit task
 * text and the session's full toolset — the built-in tools (read, bash,
 * edit, write) plus every tool the loaded extensions register (e.g. the
 * MCP tools from pi-mcp) — but never the `delegate` tool (no recursive
 * delegation). The child uses the default model (no model selection).
 *
 * Two execution scopes:
 *   - "project" (default): child works in the project cwd, no scratch dir.
 *   - "isolated": child works in a fresh scratch directory (scratch = cwd),
 *     no access to project files.
 *
 * The Pi SDK is imported lazily inside executeChildTask so this module (and
 * its pure helpers) load in tests without the Pi runtime.
 */
import {
	cleanupScratch,
	createScratch,
	retainScratch,
	type ScratchConfig,
} from "./scratch.js";
import { createTranscriptLog } from "./transcript-log.js";
import type { DelegateHandle } from "./registry.js";

/**
 * Structural mirror of the Pi SDK message shapes, so the pure helpers stay
 * testable without the Pi runtime installed. Structurally compatible with
 * the SDK's `AgentMessage[]`.
 */
export interface AgentMessageLike {
	role: string;
	content: unknown;
	stopReason?: string;
	errorMessage?: string;
}

function toMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

/**
 * Build the delegate framing appended to the child's default system prompt.
 * Keeps the full default prompt (tools, guidelines, project context) and
 * appends the delegate instructions plus, for isolated scope, a note that
 * the child is working in an isolated directory with no project access.
 */
export function buildDelegateFraming(scope: "project" | "isolated"): string {
	const lines = [
		"You are a delegate. You have a fresh, isolated context: you do NOT share the parent agent's conversation history.",
		"The task given to you is authoritative. Do the work needed to complete it using your tools.",
		"Keep your final answer concise: state the result, not a transcript of your steps.",
	];
	if (scope === "isolated") {
		lines.push(
			"You are working in an isolated directory with no access to the project files. Use your working directory for any intermediate files.",
		);
	}
	return lines.join("\n");
}

/**
 * Return the text of the final assistant message, or "" when there is none.
 * Joins the text parts of the last assistant message.
 */
export function extractFinalAssistantText(messages: AgentMessageLike[]): string {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg.role !== "assistant") continue;
		if (!Array.isArray(msg.content)) return "";
		const content = msg.content as Array<{ type: string; text?: string }>;
		return content
			.filter((p) => p.type === "text" && typeof p.text === "string")
			.map((p) => p.text)
			.join("");
	}
	return "";
}

export interface ClassifyInput {
	/** Error message when session.prompt() rejected. */
	promptError?: string;
	/** The last assistant message, or null when there is none. */
	lastAssistant?: AgentMessageLike | null;
}

/**
 * Append the tail of the live transcript to an error message, so a failed
 * delegate (e.g. context exhaustion) still tells the parent what the child
 * was doing. Pure: no I/O.
 */
export function appendPartialTranscript(error: string, live: string, maxLines = 30): string {
	const trimmed = live.trim();
	if (!trimmed) return error;
	const lines = trimmed.split("\n");
	const tail = lines.length > maxLines ? lines.slice(-maxLines) : lines;
	const hidden = lines.length - tail.length;
	const prefix = hidden > 0 ? `(${hidden} earlier lines omitted)\n` : "";
	return `${error}\n\nPartial delegate transcript (tail):\n${prefix}${tail.join("\n")}`;
}

export interface FinalizeInput {
	classified: ClassifyResult;
	/** Final assistant text extracted from the conversation (may be ""). */
	output: string;
	/** Accumulated live transcript, attached to failures for diagnostics. */
	liveTranscript?: string;
}

export interface FinalizeResult {
	ok: boolean;
	output?: string;
	error?: string;
	/** True when the run completed but produced no final text answer. */
	noFinalAnswer?: boolean;
}

/**
 * Turn a classified outcome + final text into the result reported to the
 * parent. Guards against silent "(no output)" successes:
 * - failure → error, with the live transcript tail appended for context;
 * - stopReason "length" with no final text (context exhausted before an
 *   answer) → failure, never success;
 * - stopReason "length" with partial text → success, but flagged as
 *   incomplete;
 * - any other success with empty/whitespace-only final text → a flagged
 *   completion (noFinalAnswer): the child's last assistant message carried
 *   no answer text (e.g. a local thinking model that streamed its whole
 *   final response as reasoning content, or a stream that ended before the
 *   answer). The work may still be complete, so the result plainly reports
 *   that no final answer was produced and points at the transcript, instead
 *   of silently passing empty output or crying failure.
 * - otherwise → the final text as-is.
 * Pure: no I/O.
 */
export function finalizeChildOutcome(input: FinalizeInput): FinalizeResult {
	const { classified, output } = input;
	const live = input.liveTranscript ?? "";
	if (!classified.ok) {
		return {
			ok: false,
			error: appendPartialTranscript(classified.error ?? "unknown error", live),
		};
	}
	if (classified.stopReason === "length") {
		if (!output.trim()) {
			return {
				ok: false,
				error: appendPartialTranscript(
					"delegate reached its context/length limit before producing a final answer",
					live,
				),
			};
		}
		return {
			ok: true,
			output: `[Warning: delegate hit its length limit; output may be incomplete]\n${output}`,
		};
	}
	if (!output.trim()) {
		return {
			ok: true,
			noFinalAnswer: true,
			output: "[delegate completed without producing a final text answer — the work may still be complete; check the transcript tail before retrying]",
		};
	}
	return { ok: true, output };
}

export interface ClassifyResult {
	ok: boolean;
	stopReason?: string;
	error?: string;
}

/**
 * Classify the child outcome from the prompt error and the final assistant
 * message. Pure: no I/O.
 */
export function classifyOutcome(input: ClassifyInput): ClassifyResult {
	if (input.promptError) {
		return { ok: false, error: input.promptError };
	}
	const last = input.lastAssistant;
	if (!last) {
		return { ok: false, error: "child produced no assistant message" };
	}
	switch (last.stopReason) {
		case "error":
			return {
				ok: false,
				stopReason: "error",
				error: last.errorMessage || "child reported an error",
			};
		case "aborted":
			return { ok: false, stopReason: "aborted", error: "aborted" };
		case "length":
			return { ok: true, stopReason: "length" };
		case "stop":
		case "toolUse":
			return { ok: true, stopReason: last.stopReason };
		default:
			return {
				ok: false,
				stopReason: last.stopReason,
				error: `unexpected stopReason: ${last.stopReason}`,
			};
	}
}

/**
 * Detail suffix for a tool call line: " $ <command>" for bash, " <path>"
 * for file tools. Returns null while neither is known yet (e.g. a call
 * still streaming its arguments). Pure: no I/O.
 */
export function toolDetailFor(toolName: string, args: unknown): string | null {
	if (!args || typeof args !== "object") return null;
	const a = args as { command?: unknown; path?: unknown };
	if (toolName === "bash") {
		if (typeof a.command === "string" && a.command !== "") return " $ " + a.command;
		if (typeof a.path === "string" && a.path !== "") return " " + a.path;
		return null;
	}
	if (typeof a.path === "string" && a.path !== "") return " " + a.path;
	return null;
}

/**
 * Kinds of live-transcript block. The builder tracks which kind the cursor
 * is in, so block transitions can insert section breaks (\n\n) — reasoning
 * and output used to run into each other — and so the renderer can style
 * each kind (see render.ts). Kinds are also what the styled live preview
 * colours by.
 */
export type TranscriptBlockKind = "thinking" | "text" | "toolStart" | "toolOutput";

export interface TranscriptBlock {
	kind: TranscriptBlockKind;
	text: string;
}

/**
 * Build the live transcript as a flat string (log + fallback rendering) and
 * a parallel list of typed blocks (styled rendering). Pure — no I/O.
 *
 * Consecutive chunks of the same kind merge into one block; a change of
 * kind starts a new block and separates it from the previous one with a
 * blank line, so sections never run together. The flat string and the
 * blocks always stay consistent (both append the same chunks).
 */
export class TranscriptBuilder {
	private blocks: TranscriptBlock[] = [];
	private live = "";
	private currentKind: TranscriptBlockKind | null = null;

	/** The flat transcript string (what the log file and tail consumers see). */
	get text(): string {
		return this.live;
	}

	/** A copy of the blocks so callers can hold on to a stable snapshot. */
	snapshot(): TranscriptBlock[] {
		return this.blocks.map((b) => ({ kind: b.kind, text: b.text }));
	}

	private append(kind: TranscriptBlockKind, chunk: string): void {
		if (chunk === "") return;
		if (this.currentKind !== kind) {
			// Section break between blocks of different kinds: exactly one
			// blank line, regardless of how the previous block ended (tool
			// output often ends with newlines).
			if (this.live) {
				this.live = this.live.replace(/\n+$/, "") + "\n\n";
			}
			this.blocks.push({ kind, text: "" });
			this.currentKind = kind;
			this.toolLineOpen = false;
		}
		this.blocks[this.blocks.length - 1].text += chunk;
		this.live += chunk;
	}

	// State for the tool call line currently open for detail appending:
	// opened by toolStart/toolCallBegin, closed by any other block kind or
	// by toolError. `toolLineHasDetail` keeps the detail from being appended
	// twice (e.g. once mid-stream, then again from the finished call).
	private toolLineOpen = false;
	private toolLineHasDetail = false;

	/**
	 * Open a new tool call line. Tool lines are always their own block: a
	 * tool line is a section of its own (blank-line separated), and
	 * consecutive calls (parallel, or streamed before any output arrives)
	 * must never merge into one line.
	 */
	private openToolLine(line: string): void {
		if (this.live) {
			this.live = this.live.replace(/\n+$/, "") + "\n\n";
		}
		this.blocks.push({ kind: "toolStart", text: line });
		this.live += line;
		this.currentKind = "toolStart";
		this.toolLineOpen = true;
		this.toolLineHasDetail = false;
	}

	/**
	 * A child tool call started and its full arguments are known:
	 * "→ [name] $ cmd" (bash) or "→ [name] path". Fallback for calls that
	 * were never seen streaming (see toolCallBegin for the streamed path).
	 */
	toolStart(toolName: string, args?: { command?: string; path?: string }): void {
		const detail = toolDetailFor(toolName, args);
		this.openToolLine(`→ [${toolName}]` + (detail ?? ""));
		this.toolLineHasDetail = detail !== null;
	}

	/**
	 * A tool call started streaming: show its line ("→ [name]") immediately,
	 * before the arguments have finished arriving — a long edit/write/bash
	 * call would otherwise look like a hang while the model generates them.
	 * The detail (command/path) is appended by toolCallDetail as soon as it
	 * is known from the stream.
	 */
	toolCallBegin(toolName: string): void {
		this.openToolLine(`→ [${toolName}]`);
	}

	/**
	 * Append detail (" $ <command>" / " <path>") to the open tool call line,
	 * once. No-op when no tool line is open or it already carries detail.
	 */
	toolCallDetail(detail: string): void {
		if (!this.toolLineOpen || this.toolLineHasDetail || detail === "") return;
		const last = this.blocks[this.blocks.length - 1];
		last.text += detail;
		this.live += detail;
		this.toolLineHasDetail = true;
	}

	/** Incremental tool output text (caller computes the delta). */
	toolOutputDelta(delta: string): void {
		this.append("toolOutput", delta);
	}

	/** Tool ended with an error: mark the current (last) block with ✗. */
	toolError(): void {
		const last = this.blocks[this.blocks.length - 1];
		if (!last) return;
		last.text += " ✗";
		this.live += " ✗";
		// The call is over: no further detail may be appended to its line.
		this.toolLineOpen = false;
	}

	/** Assistant reasoning delta. */
	thinkingDelta(delta: string): void {
		this.append("thinking", delta);
	}

	/** Assistant visible-text delta. */
	textDelta(delta: string): void {
		this.append("text", delta);
	}
}

/**
 * Everything the stock tool renderers need for one tool call, accumulated
 * from session events (see RenderModelBuilder). Rendered live in the
 * preview via index.ts/tool-preview.ts; `cwd` is the child's working
 * directory (project cwd, or the scratch dir for isolated scope) because
 * the edit renderer resolves diff previews against it.
 */
export interface ToolCallRenderData {
	toolName: string;
	/** Best-known arguments — partial while the call is still streaming. */
	args: unknown;
	cwd: string;
	executionStarted: boolean;
	argsComplete: boolean;
	isPartial: boolean;
	isError: boolean;
	/** Latest (partial or final) AgentToolResult: { content, details }. */
	result?: { content: unknown[]; details?: unknown };
}

/**
 * One renderable row of the live preview. Thinking/text merge into items
 * (like TranscriptBuilder blocks); a tool call is a single item positioned
 * where the call started, its data looked up in the snapshot's toolCalls.
 */
export type RenderModelItem =
	| { kind: "thinking" | "text"; text: string }
	| { kind: "tool"; toolCallId: string };

/**
 * Immutable-ish snapshot handed to the renderer on each coalesced flush.
 * `version` increments per snapshot so consumers can cache render output
 * by (version, width) instead of diffing the model.
 */
export interface RenderModelSnapshot {
	version: number;
	items: RenderModelItem[];
	toolCalls: Map<string, ToolCallRenderData>;
}

/**
 * Build the preview render model from the same session events that drive
 * TranscriptBuilder: an ordered item list plus per-toolCallId render data.
 * Pure — no SDK, no I/O. Deliberately separate from TranscriptBuilder:
 * the flat log stays byte-identical while this model grows independently.
 */
export class RenderModelBuilder {
	private items: RenderModelItem[] = [];
	private toolCalls = new Map<string, ToolCallRenderData>();
	private version = 0;

	constructor(private cwd: string) {}

	/**
	 * Get (or create) the render data + item for a tool call. The item is
	 * pushed where the call FIRST becomes visible (streamed toolcall_start,
	 * or the tool_execution_* fallback), so call order in the preview
	 * matches the flat transcript.
	 */
	private ensureToolCall(toolCallId: string): ToolCallRenderData {
		let data = this.toolCalls.get(toolCallId);
		if (!data) {
			data = {
				toolName: "",
				args: undefined,
				cwd: this.cwd,
				executionStarted: false,
				argsComplete: false,
				isPartial: false,
				isError: false,
			};
			this.toolCalls.set(toolCallId, data);
			this.items.push({ kind: "tool", toolCallId });
		}
		return data;
	}

	/** Reasoning or visible-text delta; consecutive same-kind deltas merge. */
	appendText(kind: "thinking" | "text", delta: string): void {
		if (!delta) return;
		const last = this.items[this.items.length - 1];
		if (last && last.kind === kind) last.text += delta;
		else this.items.push({ kind, text: delta });
	}

	/** toolcall_start/delta: the call began streaming; args may be partial. */
	toolCallBegin(toolCallId: string, toolName: string | undefined, args: unknown): void {
		const data = this.ensureToolCall(toolCallId);
		if (toolName) data.toolName = toolName;
		if (args !== undefined) data.args = args;
	}

	/** toolcall_end: the streamed arguments are complete. */
	toolCallEnd(toolCallId: string, toolName: string | undefined, args: unknown): void {
		const data = this.ensureToolCall(toolCallId);
		if (toolName) data.toolName = toolName;
		data.args = args;
		data.argsComplete = true;
	}

	/** tool_execution_start: the call is executing (bash timing hooks in). */
	executionStart(toolCallId: string, toolName: string, args: unknown): void {
		const data = this.ensureToolCall(toolCallId);
		if (toolName) data.toolName = toolName;
		if (args !== undefined) data.args = args;
		data.executionStarted = true;
	}

	/** tool_execution_update: streaming tool output. */
	executionUpdate(toolCallId: string, args: unknown, partialResult: unknown): void {
		const data = this.ensureToolCall(toolCallId);
		if (args !== undefined) data.args = args;
		if (partialResult !== undefined) data.result = partialResult as ToolCallRenderData["result"];
		data.isPartial = true;
	}

	/** tool_execution_end: the result is final. */
	executionEnd(toolCallId: string, toolName: string, result: unknown, isError: boolean): void {
		const data = this.ensureToolCall(toolCallId);
		if (toolName) data.toolName = toolName;
		if (result !== undefined) data.result = result as ToolCallRenderData["result"];
		data.isPartial = false;
		data.isError = isError;
		data.argsComplete = true;
	}

	/**
	 * Snapshot for consumers: copies of the item list and render data so a
	 * held snapshot never sees later mutations (the renderers run
	 * asynchronously against it).
	 */
	snapshot(): RenderModelSnapshot {
		this.version++;
		const toolCalls = new Map<string, ToolCallRenderData>();
		for (const [id, data] of this.toolCalls) toolCalls.set(id, { ...data });
		return { version: this.version, items: this.items.map((item) => ({ ...item })), toolCalls };
	}
}

/**
 * The toolCall content part carried by a streaming tool-call event
 * (toolcall_start/delta/end), or null. Providers (openai-completions,
 * anthropic) keep the block's `arguments` re-parsed as far as the stream
 * allows on every delta, so command/path can be read off the partial.
 */
function streamingToolCallPart(ae: any): { id?: string; name?: string; arguments?: unknown } | null {
	const part = ae?.partial?.content?.[ae.contentIndex];
	return part && typeof part === "object" && part.type === "toolCall" ? part : null;
}

export interface ExecuteOptions {
	/** Single path segment; the scratch directory key. */
	taskId: string;
	/** Parent working directory. */
	cwd: string;
	/** Global config directory. Default: getAgentDir(). */
	agentDir?: string;
	/**
	 * Execution scope. "project" (default): child works in the project cwd,
	 * no scratch dir. "isolated": child works in a fresh scratch directory
	 * (scratch = cwd), no project access.
	 */
	scope: "project" | "isolated";
	/**
	 * Scratch lifecycle for isolated scope. "ephemeral" (default): dir
	 * removed after the task. "retain": dir kept. Ignored for project scope.
	 */
	scratchLifecycle?: "ephemeral" | "retain";
	scratchConfig?: ScratchConfig;
	/**
	 * Directory for the live-transcript log file
	 * (`pi-delegate-<taskId>.log`). Default: os.tmpdir(). Tests pass an
	 * override.
	 */
	transcriptLogDir?: string;
	/** Parent abort signal; propagated to the child session. */
	signal?: AbortSignal;
	/**
	 * Progress hook: "starting…", then the live transcript (child tool calls
	 * + assistant text) while the child runs, then "done". Single display
	 * channel — the parent forwards it verbatim to its TUI.
	 */
	onStatus?: (status: string) => void;
	/**
	 * Styled-render channel: called on every coalesced flush with a snapshot
	 * of the typed transcript blocks (see TranscriptBuilder). The parent
	 * stores it (keyed by tool call id) so the TUI can colour sections;
	 * `onStatus` still carries the flat string.
	 */
	onTranscript?: (blocks: TranscriptBlock[]) => void;
	/**
	 * Render-model channel: called on the same coalesced flush as
	 * onTranscript with a snapshot (see RenderModelBuilder) the TUI uses
	 * to render tool calls via the stock tool renderers. `onStatus` and
	 * onTranscript remain the display path; this is additive.
	 */
	onRenderModel?: (model: RenderModelSnapshot) => void;
	/**
	 * Called once the child session is created (before the task prompt runs),
	 * with a handle exposing the session's steer() plus steer-delivery
	 * tracking (see DelegateHandle in registry.ts), so the caller can send
	 * steering messages to the running delegate and learn when they are
	 * picked up. A throwing hook must not kill the child run.
	 */
	onSessionReady?: (handle: DelegateHandle) => void;
}

export interface ChildResult {
	ok: boolean;
	/** The scope that was used. */
	scope: "project" | "isolated";
	/** Final assistant text ("" on failure). */
	output: string;
	/** Useful message on failure. */
	error?: string;
	/** Child's final stopReason (diagnostics). */
	stopReason?: string;
	/**
	 * Wall time of the child run in milliseconds: from the moment the task
	 * prompt is issued (instructions/framing already prepared) until the
	 * prompt settles — excludes parent-side setup and post-run cleanup.
	 * Undefined when the child never started running.
	 */
	durationMs?: number;
	/** Retained scratch path (isolated + retain only). */
	scratchPath?: string;
	/** Scratch cleanup failure message. */
	scratchError?: string;
	/** Persisted live-transcript log path, when the run produced a transcript. */
	transcriptPath?: string;
}

/**
 * Run a delegated task in a fresh in-process child session and return its
 * final assistant text. Never throws: all failures are returned in the
 * ChildResult so the parent stays usable.
 */
export async function executeChildTask(
	task: string,
	options: ExecuteOptions,
): Promise<ChildResult> {
	const {
		taskId,
		cwd,
		agentDir,
		scope = "project",
		scratchLifecycle = "ephemeral",
		scratchConfig,
		signal,
		onStatus,
		onTranscript,
		onRenderModel,
		onSessionReady,
	} = options;

	const emit = (status: string) => {
		onStatus?.(status);
	};

	// 1. Already aborted — don't start.
	if (signal?.aborted) {
		emit("done");
		return { ok: false, scope, output: "", error: "aborted", stopReason: "aborted" };
	}

	// 2. Scratch directory (isolated scope only).
	let scratchPath: string | null = null;
	let childCwd = cwd;
	if (scope === "isolated") {
		try {
			scratchPath = await createScratch(taskId, scratchConfig);
			childCwd = scratchPath;
		} catch (err) {
			emit("done");
			return { ok: false, scope, output: "", error: toMessage(err) };
		}
	}

	// 3. Delegate framing appended to the default system prompt.
	const framing = buildDelegateFraming(scope);

	emit("starting…");

	// Live-transcript log: the only persistent record of the child's work
	// (the session itself is in-memory). Created lazily on first content —
	// runs that produce no transcript leave nothing on disk.
	const transcriptLog = createTranscriptLog(taskId, { logDir: options.transcriptLogDir });

	// 4–11.
	let session: any = null;
	let abortHandler: (() => void) | null = null;
	let unsubscribe: (() => void) | null = null;
	let flushTimer: ReturnType<typeof setTimeout> | null = null;
	const builder = new TranscriptBuilder();
	// Parallel render model for the styled tool rendering (see above); the
	// flat builder.text log above stays the source of truth for onStatus.
	const renderModel = new RenderModelBuilder(childCwd);
	let promptError: string | undefined;
	// Wall-clock timing of the child run: promptStartedAt is set when the
	// task prompt is issued; runDurationMs is captured as soon as the prompt
	// settles (before scratch cleanup / session dispose).
	let promptStartedAt: number | undefined;
	let runDurationMs: number | undefined;
	let messages: AgentMessageLike[] = [];
	let toolOutputTracker: Record<string, string> = {};
	// Tool call ids seen streaming (toolcall_end): their lines are already
	// in the transcript, so tool_execution_start must not emit them again.
	const streamedToolCallIds = new Set<string>();
	// State for the currently streaming tool call: whether its line was
	// opened at toolcall_start, and whether its detail (command/path) has
	// been shown yet.
	let streamCallOpen = false;
	let streamCallDetailShown = false;

	// Steering-message delivery tracking (DelegateHandle.onSteerSettled):
	// counts messages queued via steer() that the child has not picked up
	// yet, and holds the callbacks to fire once the queue drains (or the
	// run ends with messages still queued).
	let pendingSteerCount = 0;
	const steerSettledCallbacks: Array<() => void> = [];
	const invokeSteerCallback = (callback: () => void) => {
		try {
			callback();
		} catch (err) {
			console.error("[pi-task-delegation] steer-settled callback failed:", err);
		}
	};
	const fireSteerSettled = () => {
		for (const callback of steerSettledCallbacks.splice(0)) invokeSteerCallback(callback);
	};

	// Coalesce transcript updates (~10/s cap) so the TUI isn't flooded per delta.
	// Emit the full accumulated text each flush so the TUI always shows the
	// complete live transcript rather than partial chunks.
	const scheduleFlush = () => {
		if (flushTimer !== null) return;
		flushTimer = setTimeout(() => {
			flushTimer = null;
			emit(builder.text);
			transcriptLog.flush(builder.text);
			onTranscript?.(builder.snapshot());
			onRenderModel?.(renderModel.snapshot());
		}, 100);
	};
	const clearFlushTimer = () => {
		if (flushTimer !== null) {
			clearTimeout(flushTimer);
			flushTimer = null;
		}
	};

	try {
		// Deferred so this module loads without the Pi runtime.
		const sdk = await import("@mariozechner/pi-coding-agent");
		const { DefaultResourceLoader, SessionManager, createAgentSession, getAgentDir } = sdk;

		// 4. Resource loader with the appended delegate framing.
		const loader = new DefaultResourceLoader({
			cwd: childCwd,
			agentDir: agentDir ?? getAgentDir(),
			appendSystemPromptOverride: (base: string[]) => [...base, framing],
		});
		await loader.reload();

		// 5. Fresh in-process child session: clean context, child cwd.
		//    No `tools` allow-list: it would filter out every extension
		//    tool (e.g. pi-mcp's MCP tools) from the registry. Without it,
		//    the SDK enables the default built-ins plus all extension
		//    tools (registered during loader.reload() above, or later —
		//    those auto-activate as they register).
		const created = await createAgentSession({
			resourceLoader: loader,
			sessionManager: SessionManager.inMemory(),
			cwd: childCwd,
		});
		session = created.session;

		// 5b. Never hand the child the `delegate` tool (no recursive
		//    delegation): deactivate it from the active tool set. The
		//    child session loads this extension too (global packages), so
		//    `delegate` is registered and active by default here.
		//    Deactivation sticks: later registry refreshes only add
		//    names not previously registered, and `delegate` is already
		//    registered. setActiveToolsByName also rebuilds the system
		//    prompt, so `delegate` stays out of the child's tool list.
		const activeToolNames: string[] = session.getActiveToolNames();
		const childToolNames = activeToolNames.filter((name: string) => name !== "delegate");
		if (childToolNames.length !== activeToolNames.length) {
			session.setActiveToolsByName(childToolNames);
		}

		// Expose the child's steer() (plus steer-delivery tracking) to the
		// caller (registry) as soon as the session exists. Guarded: a hook
		// failure must not kill the run.
		if (onSessionReady) {
			try {
				onSessionReady({
					steer: async (text: string) => {
						pendingSteerCount += 1;
						try {
							await session.steer(text);
						} catch (err) {
							// Nothing was queued (e.g. extension-command
							// rejection) — undo the count.
							pendingSteerCount -= 1;
							throw err;
						}
					},
					onSteerSettled: (callback: () => void) => {
						if (pendingSteerCount === 0) {
							// Nothing pending — e.g. the message was already
							// delivered between steer() and this registration.
							invokeSteerCallback(callback);
							return;
						}
						steerSettledCallbacks.push(callback);
					},
				});
			} catch (err) {
				console.error("[pi-task-delegation] onSessionReady failed:", err);
			}
		}

		// 6. Propagate parent abort to the child.
		if (signal) {
			abortHandler = () => {
				void session.abort();
			};
			if (signal.aborted) abortHandler();
			else signal.addEventListener("abort", abortHandler);
		}

		// 7a. Live transcript: stream the child's tool calls, tool output,
		//     assistant text, and reasoning through the onStatus channel.
		//     Guarded: a transcript failure must never kill the child run.
		unsubscribe = session.subscribe((event: any) => {
			try {
				if (event.type === "tool_execution_start") {
					// The line was already shown when the call started streaming
					// (toolcall_start); only emit one for calls we never saw
					// stream (non-streaming providers/paths).
					if (!streamedToolCallIds.has(event.toolCallId)) {
						builder.toolStart(event.toolName, event.args);
						scheduleFlush();
					}
					renderModel.executionStart(event.toolCallId, event.toolName, event.args);
				} else if (event.type === "tool_execution_update") {
					renderModel.executionUpdate(event.toolCallId, event.args, event.partialResult);
					// partialResult.content contains accumulated output (not deltas).
					// Track per toolCallId so we only append new text.
					const content = event.partialResult?.content;
					if (Array.isArray(content) && event.toolCallId) {
						const text = content
							.filter((p: any) => p.type === "text" && typeof p.text === "string")
							.map((p: any) => p.text)
							.join("");
						if (text) {
							const last = toolOutputTracker[event.toolCallId] ?? "";
							const delta = text.slice(last.length);
							if (delta) {
								builder.toolOutputDelta(delta);
								toolOutputTracker[event.toolCallId] = text;
								scheduleFlush();
							}
						}
					}
				} else if (event.type === "tool_execution_end") {
					if (event.isError) {
						builder.toolError();
						scheduleFlush();
					}
					renderModel.executionEnd(event.toolCallId, event.toolName, event.result, !!event.isError);
				} else if (event.type === "message_update") {
					const ae = event.assistantMessageEvent;
					if (ae?.type === "text_delta") {
						builder.textDelta(ae.delta);
						renderModel.appendText("text", ae.delta);
						scheduleFlush();
					} else if (ae?.type === "thinking_delta") {
						builder.thinkingDelta(ae.delta);
						renderModel.appendText("thinking", ae.delta);
						scheduleFlush();
					} else if (ae?.type === "toolcall_start") {
						// Show the tool line as soon as the call starts
						// streaming — a long edit/write/bash call would
						// otherwise look like a hang while its arguments are
						// generated.
						const part = streamingToolCallPart(ae);
						// Key the render item on the streamed id even when the
						// name is still empty — toolcall_end fills it in.
						if (part?.id) renderModel.toolCallBegin(part.id, part.name, part.arguments);
						if (part?.name) {
							builder.toolCallBegin(part.name);
							streamCallOpen = true;
							streamCallDetailShown = false;
							scheduleFlush();
						}
					} else if (ae?.type === "toolcall_delta") {
						// Arguments arrive incrementally — the SDK re-parses
						// them as far as possible on every delta — so surface
						// command/path as soon as it is complete, and keep the
						// render model's args as fresh as the stream allows
						// (the renderers tolerate partial args).
						{
							const part = streamingToolCallPart(ae);
							if (part?.id) renderModel.toolCallBegin(part.id, part.name, part.arguments);
						}
						if (!streamCallDetailShown) {
							const part = streamingToolCallPart(ae);
							const detail = part && toolDetailFor(part.name ?? "", part.arguments);
							if (detail) {
								builder.toolCallDetail(detail);
								streamCallDetailShown = true;
								scheduleFlush();
							}
						}
					} else if (ae?.type === "toolcall_end") {
						const tc = ae.toolCall;
						if (tc?.id) {
							streamedToolCallIds.add(tc.id);
							renderModel.toolCallEnd(tc.id, tc.name, tc.arguments);
						}
						if (tc) {
							if (!streamCallOpen) {
								// The line was never opened (e.g. no name at
								// toolcall_start): emit the full line now,
								// from the finished call.
								builder.toolStart(tc.name, tc.arguments);
								scheduleFlush();
							} else if (!streamCallDetailShown) {
								// Safety net: the detail may never have been
								// visible mid-stream (e.g. arguments arriving
								// whole); take it from the finished call.
								const detail = toolDetailFor(tc.name, tc.arguments);
								if (detail) {
									builder.toolCallDetail(detail);
									scheduleFlush();
								}
							}
						}
						streamCallOpen = false;
						streamCallDetailShown = false;
					}
				} else if (event.type === "queue_update") {
					// The AgentSession re-emits this whenever the steering queue
					// changes; an empty array means every message queued via
					// steer() has been picked up by the agent (delivered as a
					// user message_start) — or the queue was cleared (abort),
					// in which case settling is right too.
					if (pendingSteerCount > 0 && (event.steering ?? []).length === 0) {
						pendingSteerCount = 0;
						fireSteerSettled();
					}
				}
			} catch {
				// Transcript bookkeeping must never abort the child run.
			}
		});

		// 7b. Run the task to completion. The clock starts here — the child's
		// instructions/framing are already prepared — and stops when the
		// prompt settles, so the reported duration is the child's execution
		// wall time, not setup or cleanup.
		promptStartedAt = Date.now();
		try {
			await session.prompt(task);
		} catch (err) {
			promptError = toMessage(err);
		}
		runDurationMs = Date.now() - promptStartedAt;

		// 7c. Final flush so the last chunk isn't lost.
		clearFlushTimer();
		if (builder.text) {
			emit(builder.text);
			transcriptLog.flush(builder.text);
			onTranscript?.(builder.snapshot());
			onRenderModel?.(renderModel.snapshot());
		}

		// 8. Snapshot the conversation (for final-message extraction).
		messages = (session.messages ?? []).slice();
	} catch (err) {
		transcriptLog.finalize(`failed: ${toMessage(err)}`);
		emit("done");
		return {
			ok: false,
			scope,
			output: "",
			error: `failed to start child session: ${toMessage(err)}`,
			transcriptPath: transcriptLog.hasContent() ? transcriptLog.path : undefined,
			durationMs: promptStartedAt !== undefined ? Date.now() - promptStartedAt : undefined,
		};
	} finally {
		// The run is over: any steering messages still queued will never be
		// delivered (the delegate finished or was aborted) — settle so
		// pending callbacks (e.g. the /delegate confirmation widget) clear.
		pendingSteerCount = 0;
		fireSteerSettled();
		// 11. Always clean up.
		unsubscribe?.();
		clearFlushTimer();
		if (abortHandler && signal) signal.removeEventListener("abort", abortHandler);
		if (session) {
			// AgentSession.dispose() does not emit session_shutdown (only
			// AgentSessionRuntime.dispose() does), so extensions that spawn
			// subprocesses on session events — e.g. pi-mcp's MCP servers —
			// would leak one process per configured server per delegate.
			// Mirror AgentSessionRuntime.dispose(): emit session_shutdown
			// (reason "quit") before dispose(), which invalidates the
			// extension ctx. Best-effort and logged: a lifecycle failure
			// must not corrupt the delegate result, but should stay
			// diagnosable. See earendil-works/pi#12797.
			try {
				const runner = session.extensionRunner;
				if (
					runner &&
					typeof runner.hasHandlers === "function" &&
					runner.hasHandlers("session_shutdown")
				) {
					await runner.emit({ type: "session_shutdown", reason: "quit" });
				}
			} catch (err) {
				console.error("[pi-task-delegation] child session_shutdown emit failed:", err);
			}
			try {
				session.dispose();
			} catch (err) {
				console.error("[pi-task-delegation] child session dispose failed:", err);
			}
		}
	}

	// 9. Classify the outcome and finalise (never a silent empty success).
	let lastAssistant: AgentMessageLike | null = null;
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i].role === "assistant") {
			lastAssistant = messages[i];
			break;
		}
	}
	const classified = classifyOutcome({ promptError, lastAssistant });
	const output = extractFinalAssistantText(messages);
	const finalized = finalizeChildOutcome({ classified, output, liveTranscript: builder.text });
	if (!finalized.ok) {
		transcriptLog.finalize(`failed: ${finalized.error}`);
		emit("done");
		return {
			ok: false,
			scope,
			output: "",
			error: finalized.error,
			stopReason: classified.stopReason,
			transcriptPath: transcriptLog.hasContent() ? transcriptLog.path : undefined,
			durationMs: runDurationMs,
		};
	}

	// 10. Scratch lifecycle (isolated scope only).
	let scratchResultPath: string | undefined;
	let scratchError: string | undefined;
	if (scope === "isolated") {
		if (scratchLifecycle === "ephemeral") {
			const cleanup = await cleanupScratch(taskId, scratchConfig);
			if (!cleanup.ok) scratchError = cleanup.error;
		} else if (scratchLifecycle === "retain") {
			const retained = await retainScratch(taskId, scratchConfig);
			scratchResultPath = retained ?? scratchPath ?? undefined;
		}
	}

	transcriptLog.finalize(finalized.noFinalAnswer ? "finished without a final text answer" : "finished");
	emit("done");
	return {
		ok: true,
		scope,
		output: finalized.output ?? "",
		scratchPath: scratchResultPath,
		scratchError,
		transcriptPath: transcriptLog.hasContent() ? transcriptLog.path : undefined,
		durationMs: runDurationMs,
	};
}
