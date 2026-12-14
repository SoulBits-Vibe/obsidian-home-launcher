import type { App } from "obsidian";
import type { HomeSettings } from "./types";

/**
 * Whether a path is hidden by Obsidian's own "Excluded files" setting
 * (Settings → Files and links). Obsidian's search and quick switcher leave
 * these out, so Home Launcher does too unless the user turns that off.
 *
 * The check is not part of Obsidian's public API, so if it ever disappears
 * nothing is treated as excluded rather than search breaking.
 */
export function isExcluded(app: App, settings: HomeSettings, path: string): boolean {
	if (!settings.respectExcludedFiles) return false;
	const cache = app.metadataCache;
	return typeof cache.isUserIgnored === "function" && cache.isUserIgnored(path);
}
