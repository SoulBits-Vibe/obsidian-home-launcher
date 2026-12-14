import {
	App,
	type ExtraButtonComponent,
	Notice,
	PluginSettingTab,
	TFile,
	moment,
	normalizePath,
	setIcon,
	type SettingDefinitionItem,
	type SettingDefinitionList,
	type SettingDefinitionPage,
	type SettingGroupItem,
} from "obsidian";
import { IconSuggest } from "./button-modal";
import { STARTER_QUOTES } from "./quotes";
import type HomeLauncherPlugin from "./main";
import { ActionRunner } from "./actions";
import type { ActionKind, BlockLayout, HomeAction, HomeSettings } from "./types";

export const ACTION_KIND_LABELS: Record<ActionKind, string> = {
	"new-note": "Create new page",
	"quick-capture": "Quick capture",
	command: "Run a command",
	file: "Open a file",
	folder: "Reveal a folder",
	search: "Run a search",
	url: "Open a URL",
};

/** Kinds that need no target — the action is fully described by its kind. */
export const TARGETLESS: ActionKind[] = ["new-note", "quick-capture"];

/** Kinds whose target gets a dedicated picker rather than a free text field. */
export const PICKER_KINDS: ActionKind[] = ["command", "file", "folder"];

export const TARGET_PLACEHOLDERS: Record<ActionKind, string> = {
	"new-note": "",
	"quick-capture": "",
	command: "",
	file: "Notes/Dashboard.md",
	folder: "Projects",
	search: "tag:#todo",
	url: "https://example.com",
};

const LAYOUT_OPTIONS: Record<BlockLayout, string> = {
	list: "List",
	dropdown: "Dropdown",
	cards: "Cards",
	pills: "Pills",
};

const LAYOUT_DESC =
	"Dropdown folds the list away until you click its heading. " +
	"Cards and pills fit more entries side by side.";

/**
 * Ready-made capture line formats, offered as a dropdown so most people never
 * see the {{placeholder}} syntax. Anything else shows as "Custom".
 */
const CAPTURE_PRESETS = ["- {{time}}: {{text}}", "- [ ] {{text}}", "- {{text}}", "{{text}}"];
const CAPTURE_STYLE_KEY = "captureStyle";
const CUSTOM = "custom";

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "svg", "webp"];

/** Fields of a button that are editable through a control key. */
type ButtonField = "label" | "icon" | "kind" | "target" | "enabled";

/**
 * A control key is either a plain settings property, or a button field encoded
 * as `btn:<action id>:<field>`. Buttons are addressed by id rather than index,
 * so reordering can never rebind a control to the wrong row.
 */
const BUTTON_KEY = /^btn:(.+):(label|icon|kind|target|enabled)$/;

function buttonKey(action: HomeAction, field: ButtonField): string {
	return `btn:${action.id}:${field}`;
}

export class HomeSettingTab extends PluginSettingTab {
	/**
	 * Page names held fixed while a button's label is being edited, by action id.
	 * Obsidian identifies a sub-page by its name, so renaming the page that is
	 * open (every keystroke calls update()) leaves the settings pane blank.
	 * Released once the user is off the page: when the page's rows are torn
	 * down without being drawn again (see watchPageExit), whenever Obsidian
	 * builds the definitions itself, or on any list-level change, which can
	 * only be made from the list itself.
	 */
	private frozenPageNames = new Map<string, string>();

	/** Custom was picked for the capture line, even if it still matches a preset. */
	private customCapture = false;

	/** True while this tab is rebuilding after its own edit. */
	private rebuilding = false;

	/** Bumped on every render of a button page's last row, by action id. */
	private pageRenders = new Map<string, number>();

	constructor(
		app: App,
		private plugin: HomeLauncherPlugin,
	) {
		super(app, plugin);
	}

	private get s(): HomeSettings {
		return this.plugin.settings;
	}

	// ── Value plumbing ────────────────────────────────────────────────────

	getControlValue(key: string): unknown {
		const match = BUTTON_KEY.exec(key);
		if (match) {
			const action = this.s.actions.find((a) => a.id === match[1]);
			if (!action) return undefined;

			switch (match[2] as ButtonField) {
				case "label":
					return action.label;
				case "icon":
					return action.icon;
				case "kind":
					return action.kind;
				case "target":
					return action.target;
				case "enabled":
					// Absent means visible — see the note on HomeAction.enabled.
					return action.enabled !== false;
			}
		}
		if (key === CAPTURE_STYLE_KEY) {
			if (this.customCapture) return CUSTOM;
			return CAPTURE_PRESETS.includes(this.s.quickCaptureFormat) ? this.s.quickCaptureFormat : CUSTOM;
		}
		return (this.s as unknown as Record<string, unknown>)[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const match = BUTTON_KEY.exec(key);
		if (match) {
			const action = this.s.actions.find((a) => a.id === match[1]);
			if (action) {
				if (match[2] === "label" && !this.frozenPageNames.has(action.id)) {
					this.frozenPageNames.set(action.id, this.pageName(action));
				}
				this.applyButtonField(action, match[2] as ButtonField, value);
			}
		} else if (key === CAPTURE_STYLE_KEY) {
			// Custom keeps the current line, so it can be edited in the box below.
			this.customCapture = value === CUSTOM;
			if (!this.customCapture) this.s.quickCaptureFormat = String(value);
		} else {
			(this.s as unknown as Record<string, unknown>)[key] = value;
		}

		await this.plugin.saveSettings();
		// Re-evaluate every visible/disabled predicate against the new state.
		this.rebuild();
	}

	private applyButtonField(action: HomeAction, field: ButtonField, value: unknown): void {
		switch (field) {
			case "label":
				action.label = String(value);
				break;
			case "icon":
				action.icon = String(value).trim();
				break;
			case "kind":
				action.kind = value as ActionKind;
				// The previous target is meaningless for a different action type.
				action.target = "";
				break;
			case "target":
				action.target = String(value).trim();
				break;
			case "enabled":
				action.enabled = Boolean(value);
				break;
		}
	}

	/**
	 * update() for our own edits. Any other build of the definitions comes from
	 * Obsidian opening the tab, which is when frozen page names are released.
	 */
	private rebuild(): void {
		this.rebuilding = true;
		try {
			this.update();
		} finally {
			this.rebuilding = false;
		}
	}

	/** Rebuild after the buttons were changed from the home page. */
	syncFromOutside(): void {
		this.frozenPageNames.clear();
		this.rebuild();
	}

	/** Persist and re-render after a change made outside a control. */
	private save(): void {
		// Only reachable from the button list, so no button page is open.
		this.frozenPageNames.clear();
		void this.plugin.saveSettings();
		this.rebuild();
	}

	// ── Definitions ───────────────────────────────────────────────────────

	getSettingDefinitions(): SettingDefinitionItem[] {
		if (!this.rebuilding) this.frozenPageNames.clear();
		return [
			this.appearancePage(),
			this.searchPage(),
			this.buttonsPage(),
			this.listsPage(),
			this.behaviourPage(),
		];
	}

	private appearancePage(): SettingDefinitionPage {
		return {
			type: "page",
			name: "Appearance",
			desc: "Logo, title, and the quote shown above them.",
			items: [
				{
					type: "group",
					heading: "Logo",
					items: [
						{
							name: "Logo",
							desc: "Show an icon, an image from your vault, or nothing.",
							control: {
								type: "dropdown",
								key: "logoKind",
								options: { none: "None", icon: "Icon", image: "Image" },
							},
						},
						this.iconRow(
							"Icon",
							"Start typing to pick from Obsidian's icons, such as house, sparkles or library.",
							"logoIcon",
							() => this.s.logoKind === "icon",
						),
						{
							name: "Image",
							desc: "An image from your vault.",
							visible: () => this.s.logoKind === "image",
							control: {
								type: "file",
								key: "logoImagePath",
								filter: (f: TFile) => IMAGE_EXTENSIONS.includes(f.extension),
							},
						},
						{
							name: "Logo size",
							visible: () => this.s.logoKind !== "none",
							control: { type: "slider", key: "logoScale", min: 0.4, max: 4, step: 0.1 },
						},
						{
							name: "Logo colour",
							visible: () => this.s.logoKind === "icon",
							control: {
								type: "dropdown",
								key: "logoColorSource",
								options: { default: "Theme", accent: "Accent", custom: "Custom" },
							},
						},
						{
							name: "Custom logo colour",
							visible: () =>
								this.s.logoKind === "icon" && this.s.logoColorSource === "custom",
							control: { type: "color", key: "logoColor" },
						},
					],
				},
				{
					type: "group",
					heading: "Title",
					items: [
						{ name: "Show title", control: { type: "toggle", key: "showWordmark" } },
						{
							name: "Title text",
							desc: "Leave empty to use the vault name.",
							visible: () => this.s.showWordmark,
							control: {
								type: "text",
								key: "wordmark",
								placeholder: this.app.vault.getName(),
							},
						},
						{
							name: "Title font",
							visible: () => this.s.showWordmark,
							control: {
								type: "dropdown",
								key: "font",
								options: { text: "Text", interface: "Interface", monospace: "Monospace" },
							},
						},
						{
							name: "Title size",
							desc: "In em. Obsidian's h1 is about 1.8.",
							visible: () => this.s.showWordmark,
							control: { type: "slider", key: "fontSize", min: 0.8, max: 5, step: 0.1 },
						},
						{
							name: "Title weight",
							visible: () => this.s.showWordmark,
							control: { type: "slider", key: "fontWeight", min: 100, max: 900, step: 100 },
						},
						{
							name: "Title colour",
							visible: () => this.s.showWordmark,
							control: {
								type: "dropdown",
								key: "fontColorSource",
								options: { default: "Theme", accent: "Accent", custom: "Custom" },
							},
						},
						{
							name: "Custom title colour",
							visible: () => this.s.showWordmark && this.s.fontColorSource === "custom",
							control: { type: "color", key: "fontColor" },
						},
					],
				},
				{
					type: "group",
					heading: "Quote",
					items: [
						{
							name: "Show a quote",
							desc: "Draws one line at a time from a note you point at.",
							aliases: ["affirmation", "quote"],
							control: { type: "toggle", key: "showQuote" },
						},
						{
							name: "Quote file",
							desc:
								"One quote per line, or longer ones separated by a --- rule. " +
								"Bullets, blockquotes and headings are handled. " +
								"End a line with — Author for attribution.",
							visible: () => this.s.showQuote,
							control: { type: "file", key: "quoteFile" },
						},
						{
							name: "Starter quote file",
							desc:
								"Creates a note with ready-made quotes and affirmations, " +
								"already in the right format, and uses it. Edit it however you like.",
							aliases: ["affirmation", "starter", "example"],
							visible: () => this.s.showQuote,
							action: () => { void this.createStarterQuotes(); },
						},
						{
							name: "Rotation",
							desc: "Click the quote to step to the next one either way.",
							visible: () => this.s.showQuote,
							control: {
								type: "dropdown",
								key: "quoteRotation",
								options: { daily: "One a day", random: "Random each time" },
							},
						},
						{
							name: "Position",
							visible: () => this.s.showQuote,
							control: {
								type: "dropdown",
								key: "quotePosition",
								options: { above: "Above the title", below: "Below the title" },
							},
						},
					],
				},
			],
		};
	}

	private searchPage(): SettingDefinitionPage {
		return {
			type: "page",
			name: "Search",
			desc: "What gets searched, and how results are shown.",
			items: [
				{
					name: "Search engine",
					desc: "Use the built-in search or the optional Omnisearch community plugin.",
					control: {
						type: "dropdown",
						key: "searchProvider",
						options: {
							"home-launcher": "Home Launcher",
							omnisearch: "Omnisearch",
						},
					},
				},
				{
					type: "group",
					heading: "Results",
					items: [
						{
							name: "Placeholder text",
							control: {
								type: "text",
								key: "searchPlaceholder",
								placeholder: "Search your vault…",
							},
						},
						{
							name: "Maximum results",
							control: { type: "slider", key: "maxResults", min: 3, max: 20, step: 1 },
						},
						{
							name: "Search delay",
							desc: "Milliseconds to wait before searching. Raise this in very large vaults.",
							control: { type: "slider", key: "searchDelay", min: 0, max: 500, step: 25 },
						},
						{ name: "Show file paths", control: { type: "toggle", key: "showPath" } },
						{
							name: "Highlight selection with accent colour",
							control: { type: "toggle", key: "highlightWithAccent" },
						},
						{
							name: "Show keyboard hints",
							control: { type: "toggle", key: "showShortcutHints" },
						},
					],
				},
				{
					type: "group",
					heading: "What gets searched",
					items: [
						{
							name: "Search note contents",
							desc: "Also match text inside notes, not just names, aliases, headings and tags.",
							visible: () => this.s.searchProvider === "home-launcher",
							control: { type: "toggle", key: "searchContent" },
						},
						{
							name: "Show excerpts",
							desc: "Show the matching line of text under content results.",
							visible: () =>
								this.s.searchProvider === "omnisearch" || this.s.searchContent,
							control: { type: "toggle", key: "showExcerpt" },
						},
						{
							name: "Show why a result matched",
							desc: "Label results that matched an alias, heading, tag or note body.",
							visible: () => this.s.searchProvider === "home-launcher",
							control: { type: "toggle", key: "showMatchSource" },
						},
						{
							name: "Skip excluded files",
							desc:
								"Leave out files listed under Files and links → Excluded files, " +
								"as Obsidian's own search does. Also applies to recent files.",
							aliases: ["exclude", "ignore", "hidden"],
							control: { type: "toggle", key: "respectExcludedFiles" },
						},
						{
							name: "Only Markdown files",
							desc: "Only search Markdown files, ignoring attachments.",
							control: { type: "toggle", key: "markdownOnly" },
						},
						{
							name: "Include unresolved links",
							desc: "Show notes that are linked to but do not exist yet. Selecting one creates it.",
							visible: () => this.s.searchProvider === "home-launcher",
							control: { type: "toggle", key: "showUnresolvedLinks" },
						},
					],
				},
			],
		};
	}

	private buttonsPage(): SettingDefinitionPage {
		return {
			type: "page",
			name: "Buttons",
			desc: "Actions shown under the search bar.",
			displayValue: () => `${this.s.actions.filter((a) => a.enabled !== false).length} shown`,
			items: [
				{ name: "Show buttons", control: { type: "toggle", key: "showActions" } },
				{
					name: "Button style",
					visible: () => this.s.showActions,
					control: {
						type: "dropdown",
						key: "actionStyle",
						options: { pill: "Pill", icon: "Icon only", card: "Card" },
					},
				},
				this.buttonList(),
			],
		};
	}

	/**
	 * The button collection. A list rather than a group, so Obsidian supplies
	 * reordering, deletion and the add affordance instead of hand-rolled arrows.
	 */
	private buttonList(): SettingDefinitionList {
		return {
			type: "list",
			heading: "Your buttons",
			visible: () => this.s.showActions,
			emptyState: "No buttons yet. Add one to get started.",
			items: this.s.actions.map((action) => this.buttonPage(action)),
			onReorder: (from, to) => {
				const [moved] = this.s.actions.splice(from, 1);
				this.s.actions.splice(to, 0, moved);
				this.save();
			},
			onDelete: (index) => {
				this.s.actions.splice(index, 1);
				this.save();
			},
			addItem: {
				name: "Add button",
				action: () => {
					this.s.actions.push({
						id: `act-${Date.now().toString(36)}`,
						label: "New button",
						icon: "circle",
						kind: "command",
						target: "",
						enabled: true,
					});
					this.save();
				},
			},
		};
	}

	private buttonPage(action: HomeAction): SettingDefinitionPage {
		const items: SettingGroupItem[] = [
			{
				name: "Show on the home page",
				desc: "Turn off to hide the button without deleting it.",
				control: { type: "toggle", key: buttonKey(action, "enabled") },
			},
			{ name: "Label", control: { type: "text", key: buttonKey(action, "label") } },
			this.iconRow("Icon", "Start typing to pick an icon.", buttonKey(action, "icon")),
			{
				name: "Does",
				control: {
					type: "dropdown",
					key: buttonKey(action, "kind"),
					options: ACTION_KIND_LABELS,
				},
			},
			{
				name: "Command",
				desc: "Any command in your vault.",
				visible: () => action.kind === "command",
				control: {
					type: "dropdown",
					key: buttonKey(action, "target"),
					options: this.commandOptions(),
				},
			},
			{
				name: "File",
				visible: () => action.kind === "file",
				control: { type: "file", key: buttonKey(action, "target") },
			},
			{
				name: "Folder",
				visible: () => action.kind === "folder",
				control: { type: "folder", key: buttonKey(action, "target") },
			},
			{
				name: "Target",
				visible: () =>
					!TARGETLESS.includes(action.kind) && !PICKER_KINDS.includes(action.kind),
				control: {
					type: "text",
					key: buttonKey(action, "target"),
					placeholder: TARGET_PLACEHOLDERS[action.kind],
				},
			},
		];

		items.push({
			name: "Position",
			desc: "Order of the button on the home page.",
			aliases: ["order", "reorder", "move"],
			render: (setting) => {
				const show = () => {
					const index = this.s.actions.indexOf(action);
					const last = this.s.actions.length - 1;
					setting.setDesc(`${index + 1} of ${last + 1} on the home page.`);
					up.setDisabled(index <= 0);
					down.setDisabled(index >= last);
				};
				let up!: ExtraButtonComponent;
				let down!: ExtraButtonComponent;
				setting
					.addExtraButton((b) => {
						up = b
							.setIcon("arrow-up")
							.setTooltip("Move up")
							.onClick(() => {
								this.moveButton(action, -1);
								show();
							});
					})
					.addExtraButton((b) => {
						down = b
							.setIcon("arrow-down")
							.setTooltip("Move down")
							.onClick(() => {
								this.moveButton(action, 1);
								show();
							});
					});
				show();
			},
		});

		items.push({
			name: "Delete button",
			desc: "Remove this button from the home page for good.",
			render: (setting) => {
				const exitWatch = this.watchPageExit(action);
				let armed = false;
				setting.addButton((b) =>
					b
						.setButtonText("Delete")
						.setDestructive()
						.onClick(() => {
							// Second click confirms, so a stray click can't lose a button.
							if (!armed) {
								armed = true;
								b.setButtonText("Click again to delete");
								return;
							}
							this.deleteButton(action, setting.settingEl);
						}),
				);
				return exitWatch;
			},
		});

		return {
			type: "page",
			name: this.frozenPageNames.get(action.id) ?? this.pageName(action),
			displayValue: () => ACTION_KIND_LABELS[action.kind],
			status: () => (action.enabled === false ? "warning" : null),
			items,
		};
	}

	/**
	 * Move a button one place from inside its own page. Obsidian draws no drag
	 * handles on list rows that open a page, so onReorder alone is unreachable.
	 * Not save(): that releases frozen page names, and this page stays open.
	 */
	private moveButton(action: HomeAction, step: -1 | 1): void {
		const from = this.s.actions.indexOf(action);
		const to = from + step;
		if (from < 0 || to < 0 || to >= this.s.actions.length) return;
		this.s.actions.splice(from, 1);
		this.s.actions.splice(to, 0, action);
		void this.plugin.saveSettings();
		this.rebuild();
	}

	/**
	 * Delete a button from inside its own page. Obsidian has no API to leave a
	 * sub-page, and rebuilding while the deleted page is open blanks the pane
	 * (see frozenPageNames), so step back to the list first via the page's own
	 * back control, then remove the button.
	 */
	private deleteButton(action: HomeAction, fromEl: HTMLElement): void {
		findBackControl(fromEl)?.click();
		this.s.actions = this.s.actions.filter((a) => a.id !== action.id);
		this.save();
	}

	/**
	 * Called when a button page's last row renders; returns its cleanup. If the
	 * row is torn down and not drawn again on the next tick, the user has left
	 * the page, so release its frozen name and rebuild so the list shows the
	 * new label. A teardown followed by a redraw is just our own rebuild.
	 */
	private watchPageExit(action: HomeAction): () => void {
		const seq = (this.pageRenders.get(action.id) ?? 0) + 1;
		this.pageRenders.set(action.id, seq);

		return () => {
			window.setTimeout(() => {
				if (this.pageRenders.get(action.id) !== seq) return;
				if (!this.frozenPageNames.delete(action.id)) return;
				this.rebuild();
			}, 0);
		};
	}

	private pageName(action: HomeAction): string {
		return action.label || "Untitled button";
	}

	private commandOptions(): Record<string, string> {
		const options: Record<string, string> = {};
		for (const c of this.app.commands
			.listCommands()
			.sort((a, b) => a.name.localeCompare(b.name))) {
			options[c.id] = c.name;
		}
		return options;
	}

	/**
	 * A text box for a Lucide icon name, with suggestions shown as icons and a
	 * preview of the current one. Saved when a suggestion is picked or the box
	 * loses focus, not per keystroke, so the row is not redrawn mid-typing.
	 */
	private iconRow(
		name: string,
		desc: string,
		key: string,
		visible?: () => boolean,
	): SettingGroupItem {
		return {
			name,
			desc,
			aliases: ["lucide", "icon"],
			visible,
			render: (setting) => {
				setting.settingEl.addClass("home-launcher-icon-setting");
				const preview = setting.controlEl.createDiv({ cls: "home-launcher-icon-preview" });
				const show = (icon: string) => {
					preview.empty();
					setIcon(preview, icon || "circle");
				};
				const current = this.textValue(key);
				show(current);

				setting.addText((t) => {
					t.setValue(current).setPlaceholder("Search icons");
					t.onChange((v) => { show(v.trim()); });
					const commit = (icon: string) => {
						if (icon.trim() !== this.textValue(key)) {
							void this.setControlValue(key, icon);
						}
					};
					t.inputEl.addEventListener("change", () => { commit(t.getValue()); });
					const suggest = new IconSuggest(this.app, t.inputEl).onSelect((icon) => {
						t.setValue(icon);
						show(icon);
						suggest.close();
						commit(icon);
					});
				});
			},
		};
	}

	private textValue(key: string): string {
		const value = this.getControlValue(key);
		return typeof value === "string" ? value : "";
	}

	/** Capture presets, each labelled with an example in the chosen time format. */
	private captureStyleOptions(): Record<string, string> {
		const time = (moment as unknown as (t: string, f: string) => { format(f: string): string })(
			"14:05",
			"HH:mm",
		).format(this.s.captureTimeFormat || "HH:mm");
		return {
			[CAPTURE_PRESETS[0]]: `- ${time}: Call mom`,
			[CAPTURE_PRESETS[1]]: "- [ ] Call mom (task)",
			[CAPTURE_PRESETS[2]]: "- Call mom",
			[CAPTURE_PRESETS[3]]: "Call mom (just the text)",
			[CUSTOM]: "Custom…",
		};
	}

	/**
	 * Writes the starter quote note where new notes normally go, under a name
	 * that is not taken yet, so an existing note is never overwritten.
	 */
	private async createStarterQuotes(): Promise<void> {
		const parent = this.app.fileManager.getNewFileParent("");
		const dir = parent.path === "/" ? "" : `${parent.path}/`;
		let path = normalizePath(`${dir}Quotes.md`);
		for (let n = 1; this.app.vault.getAbstractFileByPath(path); n++) {
			path = normalizePath(`${dir}Quotes ${n}.md`);
		}

		try {
			const file = await this.app.vault.create(path, STARTER_QUOTES);
			if (!(file instanceof TFile)) return;
			await this.setControlValue("quoteFile", file.path);
			new Notice(`Created ${file.path}. Edit it any time.`);
		} catch (err) {
			console.error("Home Launcher: could not create the starter quote file", err);
			new Notice("Could not create the starter quote file.");
		}
	}

	private listsPage(): SettingDefinitionPage {
		return {
			type: "page",
			name: "Recents and bookmarks",
			desc: "The two lists under the buttons.",
			items: [
				{
					type: "group",
					heading: "Recent files",
					items: [
						{ name: "Show recent files", control: { type: "toggle", key: "showRecents" } },
						{
							name: "Number of recent files",
							desc: "Obsidian provides up to ten recent files before filtering.",
							visible: () => this.s.showRecents,
							control: { type: "slider", key: "maxRecents", min: 3, max: 10, step: 1 },
						},
						{
							name: "Recent files layout",
							desc: LAYOUT_DESC,
							aliases: ["columns", "grid", "buttons", "collapse"],
							visible: () => this.s.showRecents,
							control: { type: "dropdown", key: "recentsLayout", options: LAYOUT_OPTIONS },
						},
					],
				},
				{
					type: "group",
					heading: "Bookmarks",
					items: [
						{
							name: "Show bookmarks",
							desc: "Reads from Obsidian's core bookmarks plugin.",
							control: { type: "toggle", key: "showBookmarks" },
						},
						{
							name: "Number of bookmarks",
							visible: () => this.s.showBookmarks,
							control: { type: "slider", key: "maxBookmarks", min: 3, max: 50, step: 1 },
						},
						{
							name: "Bookmark layout",
							desc: LAYOUT_DESC,
							aliases: ["columns", "grid", "buttons", "collapse"],
							visible: () => this.s.showBookmarks,
							control: { type: "dropdown", key: "bookmarkLayout", options: LAYOUT_OPTIONS },
						},
					],
				},
			],
		};
	}

	/**
	 * Says which plugin's daily note settings capture follows, and where that
	 * puts today's note. Worked out when the settings page opens.
	 */
	private dailyNoteDesc(): string {
		const config = new ActionRunner(this.app, this.s).dailyNoteConfig();
		const where = `in ${config.folder || "the vault root"}, named ${config.format}`;
		switch (config.source) {
			case "periodic":
				return `Today's daily note follows Periodic Notes: ${where}.`;
			case "core":
				return `Today's daily note follows Daily notes: ${where}.`;
			default:
				return `No daily notes plugin is on, so today's note goes ${where}.`;
		}
	}

	private behaviourPage(): SettingDefinitionPage {
		return {
			type: "page",
			name: "Behaviour",
			desc: "When the home page opens, and where new notes go.",
			items: [
				{
					type: "group",
					heading: "Opening",
					items: [
						{
							name: "Replace new tabs",
							desc: "Open the home page instead of a blank tab.",
							control: { type: "toggle", key: "replaceNewTabs" },
						},
						{ name: "Open on startup", control: { type: "toggle", key: "openOnStartup" } },
						{
							name: "Focus search on open",
							desc: "Disabled on phones, where it would raise the keyboard.",
							control: { type: "toggle", key: "focusSearchOnOpen" },
						},
					],
				},
				{
					type: "group",
					heading: "New page and capture",
					items: [
						{
							name: "New page folder",
							desc: "Where the new page button creates notes. Empty uses Obsidian's default.",
							control: { type: "folder", key: "newNoteFolder", includeRoot: true },
						},
						{
							name: "New page cursor",
							desc: "Where typing starts in a page made by the new page button.",
							aliases: ["focus", "title", "untitled"],
							control: {
								type: "dropdown",
								key: "newNoteFocus",
								options: { title: "Title, selected", body: "Note body" },
							},
						},
						{
							name: "Quick capture goes to",
							desc: this.dailyNoteDesc(),
							control: {
								type: "dropdown",
								key: "captureTarget",
								options: { daily: "Today's daily note", file: "A specific file" },
							},
						},
						{
							name: "Capture file",
							desc: "Created if it does not exist yet.",
							visible: () => this.s.captureTarget === "file",
							control: {
								type: "text",
								key: "quickCaptureFile",
								placeholder: "Capture.md",
							},
						},
						{
							name: "Append under heading",
							desc:
								"Optional. Adds entries at the end of that section, for example Log. " +
								"Leave empty to append at the end of the note.",
							control: { type: "text", key: "captureHeading", placeholder: "Log" },
						},
						{
							name: "Capture style",
							desc: "What each captured line looks like.",
							aliases: ["format", "task", "checkbox", "capture line"],
							control: {
								type: "dropdown",
								key: CAPTURE_STYLE_KEY,
								options: this.captureStyleOptions(),
							},
						},
						{
							name: "Time format",
							desc: "How the time looks in each capture.",
							visible: () => this.s.quickCaptureFormat.includes("{{time"),
							control: {
								type: "dropdown",
								key: "captureTimeFormat",
								options: {
									"h:mm A": "12-hour (2:05 PM)",
									"h:mm a": "12-hour lowercase (2:05 pm)",
									"HH:mm": "24-hour (14:05)",
								},
							},
						},
						{
							name: "Date format",
							desc: "How the date looks, if your capture line includes it.",
							visible: () => this.s.quickCaptureFormat.includes("{{date"),
							control: {
								type: "dropdown",
								key: "captureDateFormat",
								options: {
									"YYYY-MM-DD": "2026-12-12",
									"MMM D, YYYY": "Dec 12, 2026",
									"D MMM YYYY": "12 Dec 2026",
									"MM/DD/YYYY": "12/12/2026",
									"ddd, MMM D": "Sat, Dec 12",
								},
							},
						},
						{
							name: "Custom capture line",
							desc:
								"{{time}} is the time, {{date}} is the date, " +
								"and {{text}} is what you typed.",
							visible: () =>
								this.customCapture || !CAPTURE_PRESETS.includes(this.s.quickCaptureFormat),
							control: {
								type: "text",
								key: "quickCaptureFormat",
								placeholder: "- {{time}}: {{text}}",
							},
						},
					],
				},
			],
		};
	}
}

/**
 * The back control in the titlebar of the settings page containing `el`.
 * A SettingPage is a root holding a titlebar and a content container, so walk
 * up until an ancestor has a titlebar child, then take its first clickable.
 */
function findBackControl(el: HTMLElement): HTMLElement | null {
	for (let node = el.parentElement; node; node = node.parentElement) {
		const titlebar = Array.from(node.children).find((c) => /titlebar/.test(c.className));
		if (titlebar) {
			return titlebar.querySelector<HTMLElement>(
				"[aria-label='Back'], .clickable-icon, button, [role='button']",
			);
		}
	}
	return null;
}
