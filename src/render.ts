/**
 * Live-transcript styling — maps typed transcript blocks (see
 * executor.ts TranscriptBuilder) to pre-coloured strings for PreviewText.
 *
 * Pure: no SDK imports. The theme painter and the syntax highlighter are
 * injected (index.ts passes theme.fg and highlightCode), so this module is
 * testable without the Pi runtime.
 *
 * Colour map (pi theme keys):
 * - thinking   → "thinkingText" (the same colour the main agent's
 *   reasoning uses — readable on the preview's tinted box, where the
 *   old "dim" was too close to the background)
 * - text       → default bright; fenced code → highlightCode
 * - toolStart  → "toolTitle" on the "→ [tool]" tag, rest default
 * - toolOutput → default; trailing " ✗" → "error" (only the error marker
 *   is coloured — the output body itself stays unhighlighted)
 */
import type { TranscriptBlock } from "./executor.js";

export interface StyleDeps {
	/** Theme foreground painter — renderResult passes theme.fg bound. */
	fg: (color: string, text: string) => string;
	/** Syntax highlighter for fenced code (pi's highlightCode); returns styled lines. */
	highlight: (code: string, lang?: string) => string[];
}

interface TextPart {
	text: string;
	/** Present when the part is a (possibly unterminated) fenced code block. */
	code?: { lang?: string; code: string };
}

/**
 * Split text into prose and fenced-code parts. Complete ``` fences are
 * matched in pairs; a trailing unterminated fence (mid-stream while the
 * child is still writing) treats the remainder as code, matching how pi
 * renders streaming markdown.
 */
export function splitCodeFences(text: string): TextPart[] {
	const parts: TextPart[] = [];
	const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = fenceRe.exec(text)) !== null) {
		if (m.index > last) parts.push({ text: text.slice(last, m.index) });
		parts.push({ text: "", code: { lang: m[1] || undefined, code: m[2] } });
		last = m.index + m[0].length;
	}
	if (last < text.length) {
		const rest = text.slice(last);
		// An unterminated opening fence (mid-stream while the child is still
		// writing): everything from it on is code. It may be preceded by
		// prose, so search rather than anchor.
		const open = /```([^\n`]*)\n([\s\S]*)$/.exec(rest);
		if (open) {
			if (open.index > 0) parts.push({ text: rest.slice(0, open.index) });
			parts.push({ text: "", code: { lang: open[1] || undefined, code: open[2] } });
		} else {
			parts.push({ text: rest });
		}
	}
	return parts;
}

/** Style one block into an ANSI-coloured string. */
export function styleBlock(block: TranscriptBlock, deps: StyleDeps): string {
	const { fg, highlight } = deps;
	switch (block.kind) {
		case "thinking":
			return fg("thinkingText", block.text);
		case "toolStart": {
			// Colour just the "→ [tool]" tag; keep the command/path default.
			const m = /^(→ \[\w+\])/.exec(block.text);
			return m ? fg("toolTitle", m[1]) + block.text.slice(m[1].length) : block.text;
		}
		case "toolOutput": {
			// Output stays unhighlighted; only the error marker is coloured.
			const marker = " ✗";
			if (block.text.endsWith(marker)) {
				return block.text.slice(0, -marker.length) + " " + fg("error", "✗");
			}
			return block.text;
		}
		case "text":
			return splitCodeFences(block.text)
				.map((p) => {
					if (!p.code) return p.text;
					try {
						return highlight(p.code.code, p.code.lang).join("\n");
					} catch {
						// Highlighter unavailable (e.g. theme not initialised) —
						// degrade to plain text rather than break the panel.
						return p.code.code;
					}
				})
				.join("");
		default:
			return block.text;
	}
}

/**
 * Reuse context for buildStyledSegments: the previous block snapshot and
 * its styled segments. Blocks only grow (one extends the last), so every
 * block up to the first change is reused as-is and only the changed tail
 * is re-styled — keeps code-heavy transcripts cheap to flush (~10/s).
 * The cache object is updated in place. Note: cached segments keep the
 * theme they were styled with (theme changes mid-run apply from the next
 * full rebuild).
 */
export interface SegmentCache {
	blocks: readonly TranscriptBlock[];
	segments: string[];
}

/** Style one block as a segment: blank-line separator before, trailing newlines trimmed. */
function styleSegment(b: TranscriptBlock, i: number, deps: StyleDeps): string {
	const trimmed: TranscriptBlock = { kind: b.kind, text: b.text.replace(/\n+$/, "") };
	const styled = styleBlock(trimmed, deps);
	return i > 0 ? "\n" + styled : styled;
}

/**
 * Style a whole transcript: one pre-coloured string per block. Blocks are
 * separated by a blank line ("\n" prefix on each segment after the first —
 * each segment wraps independently, so one leading newline is exactly one
 * blank row) and trailing newlines are trimmed, mirroring the section-break
 * normalisation the builder applies to the flat string — so the styled
 * segments and the flat text show the same spacing.
 *
 * When a `cache` is given, unchanged prefix blocks reuse their cached
 * segments and the cache is updated in place (see SegmentCache).
 */
export function buildStyledSegments(
	blocks: readonly TranscriptBlock[],
	deps: StyleDeps,
	cache?: SegmentCache,
): string[] {
	const out: string[] = [];
	let start = 0;
	if (cache && cache.blocks.length > 0 && cache.segments.length === cache.blocks.length) {
		const common = Math.min(cache.blocks.length, blocks.length);
		for (let i = 0; i < common; i++) {
			if (cache.blocks[i].kind !== blocks[i].kind || cache.blocks[i].text !== blocks[i].text) break;
			out.push(cache.segments[i]);
			start = i + 1;
		}
	}
	for (let i = start; i < blocks.length; i++) out.push(styleSegment(blocks[i], i, deps));
	if (cache) {
		cache.blocks = [...blocks];
		cache.segments = out;
	}
	return out;
}