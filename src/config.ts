/**
 * Delegate extension settings — pure merge/validate logic.
 *
 * Settings live in Pi's settings files: `~/.pi/agent/settings.json` (user)
 * and `<cwd>/.pi/settings.json` (project), the latter overriding the
 * former key-by-key (Pi's documented settings precedence). The
 * extension-specific section is `delegate`, e.g.:
 *
 * ```json
 * { "delegate": { "previewLines": 20 } }
 * ```
 *
 * The actual file reads happen in index.ts via Pi's `SettingsManager`
 * (provided by the Pi runtime at load time); this module stays SDK-free
 * so it is testable without the runtime.
 */
import { PREVIEW_LIMIT_LINES } from "./tool.js";

/** Bounds for the configurable preview line count. */
const MIN_PREVIEW_LINES = 1;
const MAX_PREVIEW_LINES = 50;

/** Resolved settings for the delegate extension. */
export interface DelegateSettings {
	/**
	 * Number of preview lines shown for a delegate: the live transcript
	 * tail (logical lines and visual-row cap) and the collapsed final
	 * preview (head lines).
	 */
	previewLines: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/**
 * Resolve delegate settings from the raw user and project settings
 * objects (as returned by SettingsManager). The `delegate` sections are
 * merged per key with project winning — mirroring how Pi merges nested
 * settings — and the result is validated: non-numeric or non-finite
 * values fall back to the default, in-range values are rounded and
 * clamped. Pure: no file I/O, no Pi imports.
 */
export function resolveDelegateSettings(globalSettings: unknown, projectSettings: unknown): DelegateSettings {
	const globalSection = isRecord(globalSettings) ? globalSettings.delegate : undefined;
	const projectSection = isRecord(projectSettings) ? projectSettings.delegate : undefined;
	const merged = {
		...(isRecord(globalSection) ? globalSection : {}),
		...(isRecord(projectSection) ? projectSection : {}),
	};
	const value = merged.previewLines;
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return { previewLines: PREVIEW_LIMIT_LINES };
	}
	return { previewLines: Math.min(MAX_PREVIEW_LINES, Math.max(MIN_PREVIEW_LINES, Math.round(value))) };
}