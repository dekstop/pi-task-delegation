/**
 * Delegate tool logic — pure, SDK-free at load time.
 *
 * Kept separate from index.ts so it loads in tests without the Pi runtime
 * (index.ts imports typebox / @mariozechner/pi-ai, which are provided by Pi
 * at runtime, not installed locally). This module imports only ./executor.js
 * and node:crypto.
 */
import { createHash } from "node:crypto";
import { executeChildTask, type ChildResult, type RenderModelSnapshot, type TranscriptBlock } from "./executor.js";
import { getDelegate, registerDelegate, unregisterDelegate } from "./registry.js";

/** Validated tool parameters. */
export interface DelegateToolParams {
	/** Natural-language task description (required). */
	task: string;
	/** Execution scope. Default: "project". */
	scope?: "project" | "isolated";
	/**
	 * Short human-readable label shown in the delegate's persistent header
	 * row while it runs (e.g. "Building project…"). Display-only — it is
	 * not passed to the child and does not go through the status channel.
	 */
	status?: string;
	/**
	 * Scratch lifecycle for isolated scope. Default: "ephemeral".
	 * Ignored for project scope.
	 */
	scratch?: "ephemeral" | "retain";
}

/** Default number of lines the collapsed previews keep. */
export const PREVIEW_LIMIT_LINES = 10;

/** The result of tailLines (see below). */
export interface TailLinesResult {
	/** The last `limitLines` logical lines (the whole text if shorter). */
	tail: string;
	/** Number of lines hidden above the tail (0 when unchanged). */
	hiddenLines: number;
}

/**
 * Split off the tail window of a text: the last `limitLines` logical lines,
 * plus how many lines sit above them. Pure string logic — no wrapping:
 * the live preview wraps the tail at its render width and then keeps the
 * last N *visual* rows (see PreviewText), so the row cap is applied there.
 */
export function tailLines(text: string, limitLines: number): TailLinesResult {
	const lines = text.split("\n");
	if (lines.length <= limitLines) return { tail: text, hiddenLines: 0 };
	return { tail: lines.slice(lines.length - limitLines).join("\n"), hiddenLines: lines.length - limitLines };
}

/** Options for collapsePreview (see below). */
export interface CollapsePreviewOptions {
	/** If true, the text is returned unchanged. Default: false. */
	expanded: boolean;
	/** "head" keeps the first N lines, "tail" keeps the last N lines. */
	mode: "head" | "tail";
	/** Number of lines to keep when collapsed. Default: 10. */
	limitLines?: number;
	/** Expand hint appended after the hidden-line count, e.g. keyHint(...). */
	hint?: string;
}

/** The result of collapsePreview. */
export interface CollapsePreviewResult {
	/** The (possibly truncated) text to render. */
	text: string;
	/** Number of lines hidden by the collapse (0 when expanded or unchanged). */
	hiddenLines: number;
}

/**
 * Collapse long text to a preview: keep the first (head) or last (tail)
 * N lines and append a hint line, mirroring pi's built-in tool outputs.
 * Pure string logic — no pi imports here. Content that already fits
 * within limitLines (or any expanded input) passes through unchanged.
 */
export function collapsePreview(text: string, opts: CollapsePreviewOptions): CollapsePreviewResult {
	const limitLines = opts.limitLines ?? PREVIEW_LIMIT_LINES;
	if (opts.expanded) return { text, hiddenLines: 0 };
	const lines = text.split("\n");
	if (lines.length <= limitLines) return { text, hiddenLines: 0 };
	const hiddenLines = lines.length - limitLines;
	const hint = opts.hint ? ", " + opts.hint : "";
	if (opts.mode === "head") {
		const shown = lines.slice(0, limitLines).join("\n");
		return { text: `${shown}\n... (${hiddenLines} more lines${hint})`, hiddenLines };
	}
	const { tail } = tailLines(text, limitLines);
	return { text: `... (${hiddenLines} earlier lines${hint})\n${tail}`, hiddenLines };
}

/** The slice of the tool execution context the tool needs. */
export interface ToolContext {
	/** Parent working directory — the child shares the project environment. */
	cwd: string;
}

/**
 * The tool outcome. `text` is already mapped for the LLM: the child's
 * output on success, or a useful error message on failure. The caller
 * decides how to surface it (return vs throw — see index.ts).
 */
export interface ToolOutcome {
	ok: boolean;
	text: string;
}

/**
 * Prefixes of the metadata lines `mapChildResultToText` appends. The
 * mapper builds each line from these constants and `splitResultMeta`
 * recognises them by prefix — the two stay in sync by construction.
 */
const SCRATCH_RETAINED_PREFIX = "Scratch retained at: ";
const TRANSCRIPT_PREFIX = "[Delegate transcript: ";
const SCRATCH_WARNING_PREFIX = "Warning: scratch cleanup failed: ";
const SCRATCH_ERROR_PREFIX = "Scratch error: ";
const TOOK_PREFIX = "Took ";
const META_PREFIXES: string[] = [SCRATCH_RETAINED_PREFIX, TRANSCRIPT_PREFIX, SCRATCH_WARNING_PREFIX, SCRATCH_ERROR_PREFIX, TOOK_PREFIX];

/**
 * Format a wall-clock duration: seconds with one decimal (pi's bash-tool
 * footer convention, e.g. "12.3s") for short runs; for long ones, coarser
 * units — "4m 23s" (under an hour) or "1h 5m" (an hour or more, minutes
 * rounded down) — so a multi-hour delegate never reports thousands of
 * seconds. Pure: no I/O.
 */
export function formatDuration(ms: number): string {
	const totalSeconds = Math.round(ms / 1000);
	if (totalSeconds < 60) return `${(ms / 1000).toFixed(1)}s`;
	const minutes = Math.floor(totalSeconds / 60);
	if (minutes < 60) return `${minutes}m ${totalSeconds - minutes * 60}s`;
	const hours = Math.floor(minutes / 60);
	return `${hours}h ${minutes - hours * 60}m`;
}

/**
 * Split a mapped result text into its body and the trailing metadata lines
 * (transcript log path, scratch retention/cleanup notes). The mapper
 * appends metadata as the final lines, so stripping the trailing meta run
 * recovers the body. `renderResult` uses this to show the metadata as a
 * footer below the collapsed preview — instead of leaving it past the
 * preview's line budget, where long output hides it. Pure: no I/O.
 */
export function splitResultMeta(text: string): { body: string; metaLines: string[] } {
	const lines = text.split("\n");
	let end = lines.length;
	while (end > 0 && META_PREFIXES.some((p) => lines[end - 1].startsWith(p))) end--;
	return { body: lines.slice(0, end).join("\n"), metaLines: lines.slice(end) };
}

/**
 * Map a ChildResult to the text shown to the parent LLM. Pure: no I/O.
 *
 * - ok:true  → the child's final assistant text (or an explicit note when
 *   it produced none); a retained scratch path, the transcript log path,
 *   and a scratch cleanup failure are appended without obscuring the
 *   main outcome.
 * - ok:false → a useful error message (transcript log path and scratch
 *   errors appended, not replacing the main error).
 *
 * When the run's wall time is known (durationMs — set once the child
 * actually started running), a final "Took 12.3s" line is appended on
 * both paths, matching pi's bash-tool timing footer.
 *
 * The appended metadata lines are rendered as a footer below the result
 * text in the TUI (see splitResultMeta); the LLM-facing text keeps them.
 */
export function mapChildResultToText(result: ChildResult): string {
	// The transcript log is the only persistent record of the child's work
	// (the session itself is in-memory); surface its path so the parent —
	// or the user — can read the full transcript afterwards.
	const transcriptLine = result.transcriptPath ? `${TRANSCRIPT_PREFIX}${result.transcriptPath}]` : "";
	const tookLine = result.durationMs !== undefined ? `${TOOK_PREFIX}${formatDuration(result.durationMs)}` : "";
	if (result.ok) {
		const lines: string[] = [];
		// A completed child with no final text is now rare (context exhaustion
		// is reported as a failure); keep an explicit, non-misleading message.
		lines.push(result.output || "(delegate completed without a final text response)");
		if (result.scratchPath) lines.push(`${SCRATCH_RETAINED_PREFIX}${result.scratchPath}`);
		if (transcriptLine) lines.push(transcriptLine);
		if (result.scratchError) lines.push(`${SCRATCH_WARNING_PREFIX}${result.scratchError}`);
		if (tookLine) lines.push(tookLine);
		return lines.join("\n");
	}

	const parts: string[] = [`Delegate failed: ${result.error ?? "unknown error"}`];
	if (transcriptLine) {
		parts.push(transcriptLine);
	}
	if (result.scratchError) {
		parts.push(`${SCRATCH_ERROR_PREFIX}${result.scratchError}`);
	}
	if (tookLine) {
		parts.push(tookLine);
	}
	return parts.join("\n");
}

/**
 * Clamp a display string for the tool-call header row: trim it and cut to
 * `maxLength` characters (with a trailing ellipsis) so a long status or
 * task snippet cannot stretch the line. Pure: no I/O.
 */
export function truncateForHeader(text: string, maxLength = 60): string {
	const trimmed = text.trim();
	if (trimmed.length <= maxLength) return trimmed;
	return trimmed.slice(0, maxLength - 1) + "…";
}

export interface RunOptions {
	/** Parent abort signal; propagated to the child session. */
	signal?: AbortSignal;
	/** Progress hook (minimal: "starting"/"done" + live transcript). */
	onStatus?: (status: string) => void;
	/** Styled-render hook: typed transcript block snapshots per flush. */
	onTranscript?: (blocks: TranscriptBlock[]) => void;
	/** Render-model hook: stock-renderer input snapshots per flush (see executor.ts). */
	onRenderModel?: (model: RenderModelSnapshot) => void;
}

/**
 * Run a single delegated task: derive the deterministic task id from the
 * tool call id, call executeChildTask, and map the ChildResult to text.
 * The child's steer handle is registered in the registry while the run is
 * active (so /delegate can route steering messages to it) and unregistered
 * on every exit path. Never throws — failures are returned in the
 * ToolOutcome so the caller (index.ts) can surface them via a thrown
 * error (which is how the SDK sets isError).
 */
export async function runDelegateTask(
	toolCallId: string,
	params: DelegateToolParams,
	ctx: ToolContext,
	options: RunOptions = {},
): Promise<ToolOutcome> {
	const scope = params.scope ?? "project";
	const id = shortIdFor(toolCallId);
	let registeredKey: string | undefined;
	try {
		const result = await executeChildTask(params.task, {
			taskId: id,
			cwd: ctx.cwd,
			scope,
			scratchLifecycle: scope === "isolated" ? (params.scratch ?? "ephemeral") : undefined,
			signal: options.signal,
			onStatus: options.onStatus,
			onTranscript: options.onTranscript,
			onRenderModel: options.onRenderModel,
			onSessionReady: (handle) => {
				// Collision fallback: a 5-char id collision is practically
				// unreachable (~1 in 24M pairs; see shortIdFor), but if it
				// happens, suffix the registry key so the second delegate is
				// still steerable. The scratch key stays the base id — also
				// practically unreachable.
				let key = id;
				if (getDelegate(key)) {
					key = `${id}-2`;
					console.warn("[pi-task-delegation] delegate id collision; using suffixed registry key", key);
				}
				registerDelegate(key, handle);
				registeredKey = key;
			},
		});
		return { ok: result.ok, text: mapChildResultToText(result) };
	} finally {
		if (registeredKey) unregisterDelegate(registeredKey);
	}
}

/**
 * Unambiguous lowercase alphabet for delegate ids (Crockford-style):
 * digits 2-9 plus a-z minus i, l, o, u (visually ambiguous). 30 chars.
 */
const ID_ALPHABET = "23456789abcdefghjkmnpqrstvwxyz";
const ID_LENGTH = 5;

/**
 * Deterministic 5-char id derived from the tool call id: SHA-256, with the
 * first bytes mapped onto the unambiguous alphabet. Stable across renders
 * of the same tool call, safe as a directory/registry key. 30^5 ≈ 24.3M
 * ids — collision-resistant in practice (see runDelegateTask's fallback).
 */
export function shortIdFor(toolCallId: string): string {
	const digest = createHash("sha256").update(toolCallId).digest();
	let id = "";
	for (let i = 0; i < ID_LENGTH; i++) {
		id += ID_ALPHABET[digest[i] % ID_ALPHABET.length];
	}
	return id;
}

/** Result of routing a /delegate command's argument text. */
export type DelegateRouting =
	| { kind: "routed"; id: string; message: string }
	| { kind: "error"; message: string };

/**
 * Route the argument text of the /delegate command to a running delegate.
 * Pure: no I/O, no registry access — the caller passes the running ids.
 *
 * - No running delegates → usage error.
 * - First token exactly matches a running id → route to it; the remainder
 *   is the message (empty remainder → usage error).
 * - Exactly one running delegate → route to it with the whole input.
 * - Multiple running, first token not a known id → descriptive error
 *   listing the running ids.
 */
export function routeDelegateInput(input: string, running: string[]): DelegateRouting {
	const ids = running.filter(Boolean);
	if (ids.length === 0) {
		return { kind: "error", message: "No delegates are running." };
	}
	const trimmed = input.trim();
	if (!trimmed) {
		return { kind: "error", message: "Usage: /delegate <message> or /delegate <id> <message>" };
	}
	const firstSpace = trimmed.search(/\s/);
	const firstToken = firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace);
	if (ids.includes(firstToken)) {
		const message = firstSpace === -1 ? "" : trimmed.slice(firstSpace + 1).trim();
		if (!message) {
			return { kind: "error", message: `Missing message for delegate ${firstToken}. Usage: /delegate ${firstToken} <message>` };
		}
		return { kind: "routed", id: firstToken, message };
	}
	if (ids.length === 1) {
		return { kind: "routed", id: ids[0], message: trimmed };
	}
	return {
		kind: "error",
		message: `Multiple delegates are running (${ids.join(", ")}). Usage: /delegate <id> <message>`,
	};
}
