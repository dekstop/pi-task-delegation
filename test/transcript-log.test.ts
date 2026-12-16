import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createTranscriptLog } from "../src/transcript-log.js";

describe("createTranscriptLog", () => {
	it("defaults to <tmpdir>/pi-delegate-<taskId>.log", () => {
		const log = createTranscriptLog("abc12");
		expect(log.path).toBe(path.join(os.tmpdir(), "pi-delegate-abc12.log"));
	});

	it("creates nothing until the first non-empty flush", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tlog-"));
		try {
			const log = createTranscriptLog("abc12", { logDir: dir });
			log.flush("");
			expect(fs.existsSync(log.path)).toBe(false);
			expect(log.hasContent()).toBe(false);
			log.flush("hello");
			expect(fs.readFileSync(log.path, "utf8")).toBe("hello");
			expect(log.hasContent()).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("appends only the new delta when the full transcript is flushed repeatedly", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tlog-"));
		try {
			const log = createTranscriptLog("abc12", { logDir: dir });
			log.flush("abc");
			log.flush("abcdef");
			log.flush("abcdef"); // unchanged — idempotent
			expect(fs.readFileSync(log.path, "utf8")).toBe("abcdef");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("writes the closing status line on finalize and stops accepting flushes", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tlog-"));
		try {
			const log = createTranscriptLog("abc12", { logDir: dir });
			log.flush("work");
			log.finalize("finished");
			expect(fs.readFileSync(log.path, "utf8")).toBe("work\n=== finished ===\n");
			log.flush("more"); // post-finalise flush must not rewrite the file
			expect(fs.readFileSync(log.path, "utf8")).toBe("work\n=== finished ===\n");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("finalize is a no-op when nothing was flushed", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tlog-"));
		try {
			const log = createTranscriptLog("abc12", { logDir: dir });
			log.finalize("finished");
			expect(fs.existsSync(log.path)).toBe(false);
			expect(log.hasContent()).toBe(false);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("rejects unsafe task ids", () => {
		expect(() => createTranscriptLog("../evil")).toThrow(/Unsafe taskId/);
		expect(() => createTranscriptLog("")).toThrow(/Unsafe taskId/);
	});
});