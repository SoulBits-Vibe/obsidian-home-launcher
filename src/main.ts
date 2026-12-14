import { Plugin, WorkspaceLeaf, normalizePath } from "obsidian";
import {
	DEFAULT_SETTINGS,
	HOME_VIEW_TYPE,
	type HomeSettings,
} from "./types";
import { HomeView } from "./view";
import { HomeSettingTab } from "./settings";
import { ActionRunner } from "./actions";

export default class HomeLauncherPlugin extends Plugin {
	settings: HomeSettings = structuredClone(DEFAULT_SETTINGS);
	private settingTab!: HomeSettingTab;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.registerView(HOME_VIEW_TYPE, (leaf) => new HomeView(leaf, this));

		// Lets the core Page preview plugin show note previews when hovering our
		// rows, exactly as it does for normal internal links. Appears as its own
		// toggle under Settings → Page preview.
		this.registerHoverLinkSource(HOME_VIEW_TYPE, {
			display: "Home Launcher",
			defaultMod: false,
		});
		this.settingTab = new HomeSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.addRibbonIcon("house", "Open home page", () => void this.openHome(false));

		this.addCommand({
			id: "open-home",
			name: "Open home page",
			callback: () => void this.openHome(false),
		});

		this.addCommand({
			id: "open-in-new-tab",
			name: "Open home page in new tab",
			callback: () => void this.openHome(true),
		});

		this.addCommand({
			id: "focus-search",
			name: "Focus home search",
			callback: () => void this.focusHomeSearch(),
		});

		this.addCommand({
			id: "new-note",
			name: "Create new page",
			callback: () => void new ActionRunner(this.app, this.settings).newNote(),
		});

		this.addCommand({
			id: "quick-capture",
			name: "Quick capture",
			callback: () => { new ActionRunner(this.app, this.settings).quickCapture(); },
		});

		this.registerEvent(
			this.app.workspace.on("file-open", () => { this.refreshBlocks(); }),
		);

		// Keep the blocks honest when files move or disappear.
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				void this.followRename(file.path, oldPath);
				this.refreshBlocks();
			}),
		);
		this.registerEvent(this.app.vault.on("delete", () => { this.refreshBlocks(); }));

		this.registerEvent(
			this.app.workspace.on("layout-change", () => { this.replaceEmptyTabs(); }),
		);

		this.app.workspace.onLayoutReady(() => {
			if (this.settings.openOnStartup) void this.openHome(false);
			this.replaceEmptyTabs();

			// Views are restored before the vault index is populated, so a Home tab
			// reopened at startup renders against an empty index: bookmarks fall back
			// to raw paths, and the quote file and image logo resolve to nothing.
			// A full re-render once files actually resolve fixes all of them.
			this.refreshViews();
		});
	}

	onunload(): void {
		// Leaves are cleaned up by Obsidian; nothing to tear down manually.
	}

	// ── Opening ───────────────────────────────────────────────────────────

	async openHome(newTab: boolean): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(HOME_VIEW_TYPE);
		if (!newTab && existing.length) {
			await this.app.workspace.revealLeaf(existing[0]);
			return;
		}
		const leaf = this.app.workspace.getLeaf(newTab ? "tab" : false);
		await leaf.setViewState({ type: HOME_VIEW_TYPE, active: true });
	}

	/**
	 * Opens the home page (reusing an open one) and puts the cursor in its
	 * search box. No hotkey is set by default; people can add their own.
	 */
	async focusHomeSearch(): Promise<void> {
		await this.openHome(false);
		const leaf = this.app.workspace.getLeavesOfType(HOME_VIEW_TYPE)[0];
		if (!leaf) return;
		await leaf.loadIfDeferred();
		if (leaf.view instanceof HomeView) {
			const view = leaf.view;
			window.setTimeout(() => { view.focusSearch(); }, 0);
		}
	}

	/**
	 * Turns blank tabs into the home page. Restricted to the main editor area so
	 * empty sidebar leaves are left alone.
	 */
	private replaceEmptyTabs(): void {
		if (!this.settings.replaceNewTabs) return;
		for (const leaf of this.app.workspace.getLeavesOfType("empty")) {
			if (leaf.getRoot() !== this.app.workspace.rootSplit) continue;
			void leaf.setViewState({ type: HOME_VIEW_TYPE });
		}
	}

	// ── Views ─────────────────────────────────────────────────────────────

	private homeViews(): HomeView[] {
		return this.app.workspace
			.getLeavesOfType(HOME_VIEW_TYPE)
			.map((leaf: WorkspaceLeaf) => leaf.view)
			.filter((view): view is HomeView => view instanceof HomeView);
	}

	refreshBlocks(): void {
		for (const view of this.homeViews()) view.refreshBlocks();
	}

	refreshViews(): void {
		for (const view of this.homeViews()) view.refresh();
	}

	// ── Settings ──────────────────────────────────────────────────────────

	/**
	 * Keeps settings pointing at the right place when a note or folder they
	 * name is moved or renamed, the way Obsidian updates links. A moved folder
	 * also carries along any setting that points inside it.
	 */
	private async followRename(newPath: string, oldPath: string): Promise<void> {
		const moved = (value: string): string | null => {
			const current = normalizePath(value.trim());
			if (!value.trim()) return null;
			// Capture file may be typed without its extension.
			if (current === oldPath || `${current}.md` === oldPath) return newPath;
			if (current.startsWith(`${oldPath}/`)) return newPath + current.slice(oldPath.length);
			return null;
		};

		const s = this.settings;
		let changed = false;
		for (const key of ["quoteFile", "logoImagePath", "quickCaptureFile", "newNoteFolder"] as const) {
			const next = moved(s[key]);
			if (next !== null) {
				s[key] = next;
				changed = true;
			}
		}
		for (const action of s.actions) {
			if (action.kind !== "file" && action.kind !== "folder") continue;
			const next = moved(action.target);
			if (next !== null) {
				action.target = next;
				changed = true;
			}
		}

		if (!changed) return;
		await this.saveSettings({ refresh: false });
		this.refreshViews();
		this.settingTab.syncFromOutside();
	}

	async loadSettings(): Promise<void> {
		// loadData() is untyped, so narrow it before merging rather than letting
		// `any` flow into the settings object.
		const saved = (await this.loadData()) as Partial<HomeSettings> | null;

		// Versions before 1.4.1 kept their own recent-file history in settings.
		// Recents now come from Obsidian, so drop the old history if present.
		if (saved && "storeRecents" in saved) delete saved.storeRecents;
		if (saved && "recentsStore" in saved) delete saved.recentsStore;

		// structuredClone keeps nested defaults (actions) from being
		// shared by reference with DEFAULT_SETTINGS and mutated in place.
		this.settings = Object.assign(structuredClone(DEFAULT_SETTINGS), saved ?? {});
	}

	/**
	 * Save a change made to the buttons from the home page, then redraw at once
	 * (no debounce: the user is looking at the result) and bring the settings
	 * list in line, since Obsidian keeps showing its last build otherwise.
	 */
	async saveButtons(): Promise<void> {
		await this.saveSettings({ refresh: false });
		this.refreshViews();
		this.settingTab.syncFromOutside();
	}

	private refreshTimer: number | null = null;

	async saveSettings(opts: { refresh?: boolean } = {}): Promise<void> {
		await this.saveData(this.settings);
		if (opts.refresh === false) return;

		// Coalesce refreshes: typing in a settings field fires one save per
		// keystroke, and re-rendering the view on each is pure waste.
		if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			this.refreshViews();
		}, 250);
	}
}
