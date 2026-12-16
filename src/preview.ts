/**
 * Stable-height preview text component.
 *
 * Why: pi-tui's differential renderer never re-anchors content downwards
 * when a frame shrinks — `previousViewportTop` is a high-water ratchet, and
 * shrink frames clear the extra lines in place without pulling the remaining
 * content back to the screen bottom. Every rendered area that shrinks
 * therefore leaves blank lines at the bottom of the terminal: the whole TUI
 * drifts upward over time. The delegate preview shrinks repeatedly during a
 * run (the 10-line tail window slides, the final "done" status replaces the
 * transcript, the collapsed final result replaces a taller live preview).
 *
 * This component removes those shrink events: it wraps the text at the
 * width it is given and renders it at a high-water height — the largest
 * wrapped line count seen so far — padding shorter renders with blank lines
 * (the surrounding Box paints its background onto blank lines too, so the
 * panel looks stable). Height is monotonic at a fixed width, so the frame
 * never shrinks and the TUI cannot drift.
 *
 * Reuse one instance across the live (partial) renders so the high-water
 * carries through the run; the caller starts a fresh instance for the final
 * result, which then renders at its natural height (the completion shrink is
 * acceptable — the session continues and the vertical space fills back in).
 */
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@mariozechner/pi-tui";

export class PreviewText implements Component {
	private text = "";
	/** High-water wrapped line count at `renderedWidth`. */
	private highWater = 0;
	private renderedWidth = 0;

	setText(text: string): void {
		this.text = text;
	}

	invalidate(): void {
		// No cache — wrapping is computed per render.
	}

	render(width: number): string[] {
		const contentWidth = Math.max(1, width);
		// A width change means the TUI performs a full re-render (which
		// re-anchors the viewport), so resetting the high-water is safe and
		// keeps the panel sized for the new width.
		if (contentWidth !== this.renderedWidth) {
			this.renderedWidth = contentWidth;
			this.highWater = 0;
		}
		// Tabs would otherwise defeat width tracking; mirror Text's normalisation.
		const normalized = this.text.replace(/\t/g, "   ");
		const wrapped = wrapTextWithAnsi(normalized, contentWidth);
		if (wrapped.length > this.highWater) {
			this.highWater = wrapped.length;
		}
		const lines: string[] = [];
		for (let i = 0; i < this.highWater; i++) {
			const line = i < wrapped.length ? wrapped[i] : "";
			// wrapTextWithAnsi keeps lines within `width` (it breaks over-long
			// words); truncate defensively anyway — the TUI hard-crashes on
			// overflow. Empty ellipsis: never replace fitting content.
			lines.push(visibleWidth(line) > contentWidth ? truncateToWidth(line, contentWidth, "") : line);
		}
		return lines;
	}
}