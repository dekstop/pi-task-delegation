/**
 * Delegate transcript log.
 *
 * The child session is in-memory, so its live transcript (tool calls, tool
 * output, assistant text) only exists while the delegate runs — after the
 * run the TUI preview is capped and the transcript is gone. This persists
 * it to a log file, bash-style: `<logDir>/pi-delegate-<task-id>.log`
 * (default logDir: os.tmpdir()), so it survives the run — `tail -f` it
 * while the delegate works, or read the whole story afterwards. The path
 * is appended to the delegate's result text (mapChildResultToText).
 *
 * The file is created lazily on the first non-empty flush, so runs that
 * produce no transcript leave nothing on disk. The transcript is strictly
 * append-only, so each flush appends only the new delta. Writes are
 * synchronous: deltas are small, flushes are capped at ~10/s, and a sync
 * fd needs no lifecycle management at abort/crash time. Never throws:
 * logging must not kill the run.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface TranscriptLogConfig {
	/** Directory for the log file. Default: os.tmpdir(). Tests pass an override. */
	logDir?: string;
}

export interface TranscriptLog {
	/** Absolute path of the log file. */
	readonly path: string;
	/**
	 * Persist the current full transcript, appending only what is new since
	 * the last call. The file is created on the first non-empty text.
	 */
	flush(transcript: string): void;
	/**
	 * Append the closing status line. No-op when nothing was ever flushed
	 * (no file exists) or once finalised.
	 */
	finalize(status: string): void;
	/** True once anything has been written (the file exists on disk). */
	hasContent(): boolean;
}

/** A task id must be a single path segment — no separators, no traversal. */
function assertTaskId(taskId: string): void {
	if (
		typeof taskId !== "string" ||
		taskId.length === 0 ||
		taskId === "." ||
		taskId === ".." ||
		taskId.includes("/") ||
		taskId.includes("\\")
	) {
		throw new Error(`Unsafe taskId: ${JSON.stringify(taskId)}`);
	}
}

export function createTranscriptLog(taskId: string, config?: TranscriptLogConfig): TranscriptLog {
	assertTaskId(taskId);
	const filePath = path.join(config?.logDir ?? os.tmpdir(), `pi-delegate-${taskId}.log`);
	let fd: number | null = null;
	let written = 0;
	let everWritten = false;
	let broken = false;
	let finished = false;

	const closeFd = () => {
		if (fd === null) return;
		try {
			fs.closeSync(fd);
		} catch {
			// Best effort — the run must not fail over the log.
		}
		fd = null;
	};

	const flush = (transcript: string): void => {
		if (broken || finished) return;
		try {
			if (transcript.length < written) {
				// Defensive: the transcript is append-only in practice; if it
				// ever shrinks, restart the file from scratch.
				closeFd();
				written = 0;
			}
			if (transcript.length === 0 || transcript.length === written) return;
			if (fd === null) fd = fs.openSync(filePath, "w");
			fs.writeSync(fd, transcript.slice(written));
			written = transcript.length;
			everWritten = true;
		} catch (err) {
			broken = true;
			closeFd();
			console.error(`[pi-task-delegation] transcript log write failed (${filePath}):`, err);
		}
	};

	const finalize = (status: string): void => {
		if (broken || fd === null) return; // Nothing written — no file to close.
		try {
			fs.writeSync(fd, `\n=== ${status} ===\n`);
		} catch (err) {
			console.error(`[pi-task-delegation] transcript log finalise failed (${filePath}):`, err);
		} finally {
			closeFd();
			finished = true;
		}
	};

	return {
		path: filePath,
		flush,
		finalize,
		hasContent: () => everWritten,
	};
}