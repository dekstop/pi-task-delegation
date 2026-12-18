/**
 * Preview text component for the delegate output area.
 *
 * The live preview wraps its body at the render width and shows only the
 * last `visibleRowLimit` wrapped rows, with an optional header (the
 * separator + "... (x earlier lines)" hint) always rendered above them.
 * Capping *visual* rows is what keeps the panel stable: the delegate
 * transcript only grows, so the body height climbs to the cap and then
 * stays pinned — the panel never shrinks mid-run. That matters because
 * pi-tui's differential renderer cannot re-anchor content on shrink
 * frames (`previousViewportTop` is a high-water ratchet; tracked upstream,
 * see .pi/tasks T-021). An earlier high-water height workaround removed
 * the shrinks but left blank padding lines inside the tool output
 * background; with the visual-row cap there is nothing to pad — every
 * render is at the panel's natural height.
 *
 * The collapsed final result reuses the component without a cap and
 * renders at its natural height — once the final result lands, the
 * session is under way again and any freed vertical space fills in.
 * Its trailing metadata lines (transcript log path, scratch notes) render
 * as a footer below the body, so long output can't hide them.
 *
 * The live preview can also feed pre-coloured *segments* (one string per
 * transcript block — see render.ts). Wrapped lines are cached per segment
 * keyed by (text, width): completed blocks are never re-wrapped between
 * renders, only the growing last block is re-processed. This keeps flush
 * renders — and the first render after expanding the full preview of a
 * long transcript — cheap.
 */
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@mariozechner/pi-tui";

export class PreviewText implements Component {
	private header = "";
	private body = "";
	private segments: string[] | null = null;
	private footer: string[] = [];
	private visibleRowLimit: number | undefined;

	// Wrap cache for segments: per-segment wrapped lines, keyed by the
	// segment text and the width they were wrapped at. Blocks only grow
	// (one appends to the last), so prefix matches make repeated renders
	// O(new content) instead of O(transcript).
	private segmentCacheTexts: string[] = [];
	private segmentCacheLines: string[][] = [];
	private segmentCacheWidth = -1;

	// Full-line cache: steady-state terminal frames are O(1) when nothing
	// changed (same content, width, header, footer, cap) — even for a fully
	// expanded long transcript. Invalidated by any setter, width change, or
	// invalidate(). The returned array must not be mutated by callers.
	private renderCache: {
		width: number;
		header: string;
		body: string;
		segments: string[] | null;
		footer: string[];
		rowLimit: number | undefined;
		lines: string[];
	} | null = null;

	/** Line(s) rendered above the body (separator, collapse hint). Never capped. */
	setHeader(header: string): void {
		this.header = header;
	}

	setText(text: string): void {
		this.body = text;
		this.segments = null;
	}

	/**
	 * Set pre-coloured body segments (ANSI strings), replacing any text set
	 * via setText. Pass the full current segment list each time; unchanged
	 * segments hit the wrap cache.
	 */
	setSegments(segments: string[]): void {
		this.segments = segments;
		this.body = "";
	}

	private segmentProvider: ((width: number) => string[]) | null = null;

	/**
	 * Install a width-aware body-segment provider. The stock tool renderers
	 * bake the render width into their output, so the host generates tool
	 * segments inside render(width) rather than up front. The provider must
	 * be cheap on cache hits (the host caches by model version + width and
	 * returns the same array); its result then flows through exactly the
	 * same wrap/tail-cap/footer path as static segments. Takes precedence
	 * over setSegments/setText while set.
	 */
	setSegmentProvider(fn: (width: number) => string[]): void {
		this.segmentProvider = fn;
	}

	/** Line(s) rendered below the body (result metadata). Never capped. */
	setFooter(lines: string[]): void {
		this.footer = lines;
	}

	/**
	 * Show only the last N wrapped body rows. Used for the live preview,
	 * where the capped height must stay monotonic as the transcript grows.
	 * `undefined` renders the body at its natural (wrapped) height.
	 */
	setVisibleRowLimit(limit: number | undefined): void {
		this.visibleRowLimit = limit;
	}

	invalidate(): void {
		this.renderCache = null;
	}

	render(width: number): string[] {
		const contentWidth = Math.max(1, width);
		// A provider generates the segments at the render width; otherwise
		// fall back to the static segments/text. Called before the cache
		// check because the cached render is keyed on the provider's output
		// (the provider caches by model version + width, so this is cheap).
		const raw = this.segmentProvider ? this.segmentProvider(contentWidth) : this.segments;
		if (
			this.renderCache &&
			this.renderCache.width === contentWidth &&
			this.renderCache.header === this.header &&
			this.renderCache.body === this.body &&
			this.renderCache.segments === raw &&
			this.renderCache.footer === this.footer &&
			this.renderCache.rowLimit === this.visibleRowLimit
		) {
			return this.renderCache.lines;
		}
		// Tabs would otherwise defeat width tracking; mirror Text's normalisation.
		const wrap = (text: string) => wrapTextWithAnsi(text.replace(/\t/g, "   "), contentWidth);
		// wrapTextWithAnsi keeps lines within `width` (it breaks over-long
		// words); truncate defensively anyway — the TUI hard-crashes on
		// overflow. Empty ellipsis: never replace fitting content.
		const trunc = (line: string) => (visibleWidth(line) > contentWidth ? truncateToWidth(line, contentWidth, "") : line);
		const headerLines = this.header ? wrap(this.header).map(trunc) : [];
		let body: string[];
		if (raw !== null) {
			// Segment lines are already truncated at cache time (see
			// wrapSegments) — concatenation is the only per-flush work.
			body = this.wrapSegments(raw, contentWidth, wrap);
		} else {
			body = wrap(this.body).map(trunc);
		}
		if (this.visibleRowLimit !== undefined && body.length > this.visibleRowLimit) {
			body = body.slice(body.length - this.visibleRowLimit);
		}
		const lines: string[] = [...headerLines, ...body];
		// Footer (result metadata) renders below the body and is never
		// capped — it must stay visible however long the body is.
		for (const line of this.footer) lines.push(...wrap(line).map(trunc));
		this.renderCache = {
			width: contentWidth,
			header: this.header,
			body: this.body,
			segments: raw,
			footer: this.footer,
			rowLimit: this.visibleRowLimit,
			lines,
		};
		return lines;
	}

	/**
	 * Wrap segments, reusing cached lines for unchanged (text, width)
	 * prefixes. Cached lines are already truncated to the width, so a flush
	 * only concatenates cached rows plus wraps the changed tail.
	 */
	private wrapSegments(segments: string[], contentWidth: number, wrap: (text: string) => string[]): string[] {
		if (this.segmentCacheWidth !== contentWidth) {
			this.segmentCacheTexts = [];
			this.segmentCacheLines = [];
			this.segmentCacheWidth = contentWidth;
		}
		// wrapTextWithAnsi keeps lines within `width` (it breaks over-long
		// words); truncate defensively anyway — the TUI hard-crashes on
		// overflow. Empty ellipsis: never replace fitting content.
		const trunc = (line: string) => (visibleWidth(line) > contentWidth ? truncateToWidth(line, contentWidth, "") : line);
		const out: string[] = [];
		for (let i = 0; i < segments.length; i++) {
			if (i < this.segmentCacheLines.length && this.segmentCacheTexts[i] === segments[i]) {
				out.push(...this.segmentCacheLines[i]);
				continue;
			}
			const wrapped = wrap(segments[i]).map(trunc);
			this.segmentCacheTexts[i] = segments[i];
			this.segmentCacheLines[i] = wrapped;
			out.push(...wrapped);
		}
		// Shrink the cache to the current segment count (defensive: segments
		// only grow in practice).
		if (this.segmentCacheLines.length > segments.length) {
			this.segmentCacheTexts.length = segments.length;
			this.segmentCacheLines.length = segments.length;
		}
		return out;
	}
}