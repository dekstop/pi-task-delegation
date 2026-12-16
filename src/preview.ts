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
 */
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@mariozechner/pi-tui";

export class PreviewText implements Component {
	private header = "";
	private body = "";
	private visibleRowLimit: number | undefined;

	/** Line(s) rendered above the body (separator, collapse hint). Never capped. */
	setHeader(header: string): void {
		this.header = header;
	}

	setText(text: string): void {
		this.body = text;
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
		// No cache — wrapping is computed per render.
	}

	render(width: number): string[] {
		const contentWidth = Math.max(1, width);
		// Tabs would otherwise defeat width tracking; mirror Text's normalisation.
		const wrap = (text: string) => wrapTextWithAnsi(text.replace(/\t/g, "   "), contentWidth);
		const lines = this.header ? wrap(this.header) : [];
		let body = wrap(this.body);
		if (this.visibleRowLimit !== undefined && body.length > this.visibleRowLimit) {
			body = body.slice(body.length - this.visibleRowLimit);
		}
		lines.push(...body);
		// wrapTextWithAnsi keeps lines within `width` (it breaks over-long
		// words); truncate defensively anyway — the TUI hard-crashes on
		// overflow. Empty ellipsis: never replace fitting content.
		return lines.map((line) => (visibleWidth(line) > contentWidth ? truncateToWidth(line, contentWidth, "") : line));
	}
}