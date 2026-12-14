import {
	App,
	FuzzySuggestModal,
	Modal,
	Notice,
	TFile,
	TFolder,
	normalizePath,
	moment,
	setIcon,
	type PeriodicNotesPeriod,
} from "obsidian";
import type { HomeAction, HomeSettings } from "./types";

/**
 * Obsidian re-exports moment as `typeof Moment`, a namespace type, which loses
 * its call signature under strict type checking — every `moment()` call then
 * resolves to `any` and silently defeats the unsafe-call/member-access rules.
 *
 * Narrowing it here restores type safety at the call sites without bundling a
 * second copy of moment into the plugin.
 */
interface MomentLike {
	format(template?: string): string;
}
const now = (): MomentLike => (moment as unknown as () => MomentLike)();

/** The file explorer view's own reveal, used by "Reveal file in navigation". */
interface FileExplorerLike {
	revealInFolder?(file: TFolder): void;
}

/** The parts of a moment used to fill template placeholders. */
interface MomentMath extends MomentLike {
	clone(): MomentMath;
	add(amount: number, unit: string): MomentMath;
	subtract(amount: number, unit: string): MomentMath;
}
const nowMath = (): MomentMath => (moment as unknown as () => MomentMath)();

const DATE_UNITS: Record<string, string> = {
	y: "years",
	q: "quarters",
	M: "months",
	w: "weeks",
	d: "days",
	h: "hours",
	m: "minutes",
	s: "seconds",
};

/**
 * Fills the placeholders a daily note template can use, the same way the
 * Daily Notes and Periodic Notes plugins do when they create the note:
 * {{title}}, {{date}}, {{time}}, {{yesterday}}, {{tomorrow}}, plus a format
 * or offset such as {{date:dddd}} or {{date+1d:YYYY-MM-DD}}.
 *
 * Anything else, including Templater's <% %> tags, is left untouched.
 */
export function fillDailyTemplate(content: string, notePath: string, format: string): string {
	const today = nowMath();
	const title = (notePath.split("/").pop() ?? notePath).replace(/\.md$/i, "");

	return content
		.replace(
			/{{\s*(date|time)\s*(?:([+-]\d+)\s*([yqMwdhms]))?\s*(?::\s*([^}]+?))?\s*}}/gi,
			(_m, kind: string, delta?: string, unit?: string, fmt?: string) => {
				let when = today.clone();
				if (delta && unit) when = when.add(parseInt(delta, 10), DATE_UNITS[unit] ?? "days");
				if (fmt) return when.format(fmt);
				return kind.toLowerCase() === "time" ? when.format("HH:mm") : when.format(format);
			},
		)
		.replace(/{{\s*title\s*}}/gi, title)
		.replace(/{{\s*yesterday\s*}}/gi, today.clone().subtract(1, "days").format(format))
		.replace(/{{\s*tomorrow\s*}}/gi, today.clone().add(1, "days").format(format));
}

/**
 * Executes an action described by settings data. Every button on the page runs
 * through here, so adding a new button is a settings change, not a code change.
 */
export class ActionRunner {
	constructor(
		private app: App,
		private settings: HomeSettings,
	) {}

	async run(action: HomeAction): Promise<void> {
		try {
			switch (action.kind) {
				case "new-note":
					await this.newNote();
					break;
				case "quick-capture":
					this.quickCapture();
					break;
				case "command":
					this.runCommand(action.target);
					break;
				case "file":
					await this.openFile(action.target);
					break;
				case "folder":
					this.revealFolder(action.target);
					break;
				case "search":
					this.runSearch(action.target);
					break;
				case "url":
					this.openUrl(action.target);
					break;
			}
		} catch (err) {
			console.error(`Home Launcher: action "${action.label}" failed`, err);
			new Notice(`Could not run "${action.label}" — see console.`);
		}
	}

	// ── Individual action kinds ───────────────────────────────────────────

	/**
	 * Creates and opens a new note. Unlike the injected-button approach this
	 * talks to the file manager directly instead of guessing at command ids.
	 */
	async newNote(): Promise<TFile> {
		const folderPath = this.settings.newNoteFolder.trim();
		let parent: TFolder | null = null;

		if (folderPath) {
			const existing = this.app.vault.getAbstractFileByPath(normalizePath(folderPath));
			if (existing instanceof TFolder) {
				parent = existing;
			} else {
				parent = await this.app.vault.createFolder(normalizePath(folderPath));
			}
		} else {
			parent = this.app.fileManager.getNewFileParent("");
		}

		const file = await this.app.vault.create(this.untitledPath(parent), "");

		// `rename: "all"` is what Obsidian passes when it creates a note itself:
		// it focuses the inline title with the text selected, so typing replaces
		// "Untitled". With the inline title hidden, Obsidian falls back to its
		// rename prompt. Without it the cursor goes straight into the body.
		const eState = this.settings.newNoteFocus === "title" ? { rename: "all" } : { focus: true };
		await this.app.workspace.getLeaf(false).openFile(file, {
			active: true,
			state: { mode: "source" },
			eState,
		});
		return file;
	}

	/**
	 * Next free "Untitled" name in a folder, matching Obsidian's own numbering.
	 * Built on the public Vault API rather than the undocumented
	 * FileManager.createNewMarkdownFile, which could change without notice.
	 */
	private untitledPath(folder: TFolder | null): string {
		const dir = folder && folder.path !== "/" ? `${folder.path}/` : "";

		let candidate = `${dir}Untitled.md`;
		let n = 0;
		while (this.app.vault.getAbstractFileByPath(candidate)) {
			n++;
			candidate = `${dir}Untitled ${n}.md`;
		}
		return candidate;
	}

	quickCapture(): void {
		new QuickCaptureModal(this.app, this.captureTargetPath(), async (text) => {
			// One pass, so a {{time}} typed inside the captured text stays literal.
			// {{time}} and {{date}} follow the Time/Date format dropdowns, or an
			// optional Moment format after a colon, such as {{time:h:mm A}}.
			const stamp = now();
			const line = this.settings.quickCaptureFormat.replace(
				/\{\{(text|time|date)(?::([^}]+))?\}\}/g,
				(_m, token: string, fmt?: string) => {
					if (token === "text") return text;
					const custom = fmt?.trim();
					if (custom) return stamp.format(custom);
					return stamp.format(
						token === "time"
							? this.settings.captureTimeFormat || "HH:mm"
							: this.settings.captureDateFormat || "YYYY-MM-DD",
					);
				},
			);

			const file = await this.resolveCaptureFile();
			await this.appendLine(file, line, this.settings.captureHeading.trim());
			new Notice(`Captured to ${file.basename}`);
		}).open();
	}

	/** The path capture will write to, for display before anything is created. */
	captureTargetPath(): string {
		return this.settings.captureTarget === "daily"
			? this.dailyNotePath()
			: normalizePath(this.settings.quickCaptureFile.trim() || "Capture.md");
	}

	/** Today's daily note path, following whichever daily notes plugin is in use. */
	private dailyNotePath(): string {
		const { format, folder } = this.dailyNoteConfig();
		const name = `${now().format(format)}.md`;
		return normalizePath(folder ? `${folder}/${name}` : name);
	}

	/**
	 * Folder, date format and template for daily notes. Periodic Notes wins when
	 * it is enabled with daily notes switched on, since people install it to
	 * replace the core plugin and often turn the core one off. Otherwise the core
	 * Daily Notes settings apply, and failing both, Obsidian's own defaults.
	 */
	dailyNoteConfig(): { source: "periodic" | "core" | "default"; format: string; folder: string; template: string } {
		const periodic = this.periodicDaily();
		if (periodic) {
			return {
				source: "periodic",
				format: periodic.format?.trim() || "YYYY-MM-DD",
				folder: periodic.folder?.trim() ?? "",
				template: (periodic.templatePath ?? periodic.template ?? "").trim(),
			};
		}

		const core = this.app.internalPlugins.getPluginById("daily-notes");
		const options = core?.enabled ? (core.instance?.options ?? {}) : {};
		return {
			source: core?.enabled ? "core" : "default",
			format: options.format?.trim() || "YYYY-MM-DD",
			folder: options.folder?.trim() ?? "",
			template: options.template?.trim() ?? "",
		};
	}

	private periodicDaily(): PeriodicNotesPeriod | null {
		if (!this.app.plugins?.enabledPlugins?.has("periodic-notes")) return null;
		const settings = this.app.plugins.getPlugin("periodic-notes")?.settings;
		if (!settings) return null;

		// 1.x: the active calendar set's "day" period.
		if (settings.calendarSets?.length) {
			const set =
				settings.calendarSets.find((c) => c.id === settings.activeCalendarSet) ??
				settings.calendarSets[0];
			return set.day?.enabled ? set.day : null;
		}
		// 0.x: a single "daily" period.
		return settings.daily?.enabled ? settings.daily : null;
	}

	/** Finds today's note (or the configured file), creating it if missing. */
	private async resolveCaptureFile(): Promise<TFile> {
		const path = this.captureTargetPath();
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing instanceof TFile) return existing;

		await this.ensureParentFolder(path);

		// Seed a new daily note from the configured template, as Daily Notes does.
		let initial = "";
		if (this.settings.captureTarget === "daily") {
			const templatePath = this.dailyNoteConfig().template;
			if (templatePath) {
				const template = this.app.vault.getAbstractFileByPath(
					normalizePath(templatePath.endsWith(".md") ? templatePath : `${templatePath}.md`),
				);
				if (template instanceof TFile) {
					initial = fillDailyTemplate(
						await this.app.vault.read(template),
						path,
						this.dailyNoteConfig().format,
					);
				}
			}
		}

		return this.app.vault.create(path, initial);
	}

	/**
	 * Appends a line, optionally at the end of a named section so repeat captures
	 * stay in order under that heading rather than stacking above each other.
	 */
	private async appendLine(file: TFile, line: string, heading: string): Promise<void> {
		// Vault.process reads and writes atomically, so a capture can't clobber an
		// edit made between a separate read and write.
		await this.app.vault.process(file, (content) => {
			const gap = content.length && !content.endsWith("\n") ? "\n" : "";

			if (!heading) return `${content}${gap}${line}\n`;

			const lines = content.split("\n");
			const wanted = heading.replace(/^#+\s*/, "").toLowerCase();

			let start = -1;
			let level = 0;
			for (let i = 0; i < lines.length; i++) {
				const m = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
				if (m && m[2].trim().toLowerCase() === wanted) {
					start = i;
					level = m[1].length;
					break;
				}
			}

			// No such heading yet — add it at the end, then the line under it.
			if (start < 0) return `${content}${gap}\n## ${heading}\n${line}\n`;

			// Walk to the end of that section: next heading of the same or higher level.
			let end = lines.length;
			for (let i = start + 1; i < lines.length; i++) {
				const m = /^(#{1,6})\s+/.exec(lines[i]);
				if (m && m[1].length <= level) {
					end = i;
					break;
				}
			}

			// Step back over trailing blank lines so the entry sits with its section.
			while (end > start + 1 && lines[end - 1].trim() === "") end--;

			lines.splice(end, 0, line);
			return lines.join("\n");
		});
	}

	private runCommand(commandId: string): void {
		if (!commandId) {
			new Notice("This button has no command assigned yet.");
			return;
		}
		const ok = this.app.commands.executeCommandById(commandId);
		if (!ok) new Notice(`Command not found: ${commandId}`);
	}

	private async openFile(path: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
		if (!(file instanceof TFile)) {
			new Notice(`File not found: ${path}`);
			return;
		}
		await this.app.workspace.getLeaf(false).openFile(file);
	}

	private revealFolder(path: string): void {
		const folder = this.app.vault.getAbstractFileByPath(normalizePath(path));
		if (!(folder instanceof TFolder)) {
			new Notice(`Folder not found: ${path}`);
			return;
		}
		void this.revealInExplorer(folder);
	}

	/**
	 * Obsidian has no "open folder" concept, so show it in the file explorer.
	 * If the explorer panel was closed, put it back in the left sidebar first,
	 * which also expands a collapsed sidebar.
	 */
	private async revealInExplorer(folder: TFolder): Promise<void> {
		if (!this.app.internalPlugins.getPluginById("file-explorer")?.enabled) {
			new Notice("The file explorer core plugin is turned off.");
			return;
		}

		const workspace = this.app.workspace;
		let explorer = workspace.getLeavesOfType("file-explorer")[0];
		if (explorer) {
			await workspace.revealLeaf(explorer);
		} else {
			explorer = await workspace.ensureSideLeaf("file-explorer", "left", { reveal: true });
		}

		// A newly opened panel can still be loading, so make sure it is ready.
		await explorer.loadIfDeferred();
		const view = explorer.view as unknown as FileExplorerLike;
		if (typeof view.revealInFolder === "function") {
			view.revealInFolder(folder);
		} else {
			workspace.trigger("reveal-folder", folder);
		}
	}

	private runSearch(query: string): void {
		// Called as a method rather than extracted to a variable, so `this` stays
		// bound to the search plugin instance.
		const search = this.app.internalPlugins.getPluginById("global-search")?.instance;
		if (!search?.openGlobalSearch) {
			new Notice("The core search plugin is disabled.");
			return;
		}
		search.openGlobalSearch(query);
	}

	private openUrl(url: string): void {
		if (!/^https?:\/\//i.test(url)) {
			new Notice("Only HTTP and HTTPS links are allowed.");
			return;
		}
		window.open(url, "_blank");
	}

	private async ensureParentFolder(path: string): Promise<void> {
		const parts = path.split("/");
		parts.pop();
		if (!parts.length) return;
		const dir = parts.join("/");
		if (!this.app.vault.getAbstractFileByPath(dir)) {
			await this.app.vault.createFolder(dir);
		}
	}
}

class QuickCaptureModal extends Modal {
	private value = "";
	private input!: HTMLTextAreaElement;

	constructor(
		app: App,
		private targetPath: string,
		private onSubmit: (text: string) => Promise<void>,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, titleEl } = this;
		titleEl.setText("Quick capture");

		const input = (this.input = contentEl.createEl("textarea", {
			cls: "home-launcher-capture-input",
			attr: { rows: "4", placeholder: "What's on your mind? Type [[ to link a note." },
		}));
		input.focus();
		input.addEventListener("input", (evt) => {
			this.value = input.value;

			// Typing [[ opens a note picker, so links point at real notes.
			// Read inputType directly rather than with instanceof, which fails for
			// events from a popped-out window.
			const inputType = (evt as Partial<InputEvent>).inputType ?? "";
			const typed = inputType.startsWith("insert");
			const caret = input.selectionStart ?? 0;
			if (typed && input.selectionEnd === caret && input.value.slice(caret - 2, caret) === "[[") {
				this.pickLink(2);
			}
		});

		// Enter submits, Shift+Enter adds a newline.
		input.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && !evt.shiftKey && !evt.isComposing) {
				evt.preventDefault();
				void this.submit();
			}
		});

		const footer = contentEl.createDiv({ cls: "home-launcher-capture-footer" });
		footer.createSpan({
			cls: "home-launcher-capture-target",
			text: `→ ${this.targetPath}`,
		});
		const actions = footer.createDiv({ cls: "home-launcher-capture-actions" });
		const link = actions.createEl("button", {
			cls: "clickable-icon",
			attr: { "aria-label": "Link a note" },
		});
		setIcon(link, "link");
		link.addEventListener("click", () => { this.pickLink(0); });
		const save = actions.createEl("button", { cls: "mod-cta", text: "Capture" });
		save.addEventListener("click", () => void this.submit());
	}

	/**
	 * Opens the note picker and inserts a link to the chosen note at the cursor,
	 * replacing the `replace` characters just before it (the typed "[["). The
	 * link follows the vault's own link settings, so it matches links made in
	 * the editor. Closing the picker without a choice leaves the text as it was.
	 */
	private pickLink(replace: number): void {
		const input = this.input;
		const end = input.selectionStart ?? input.value.length;
		const start = Math.max(0, end - replace);

		new NotePickerModal(this.app, (file) => {
			const link = this.app.fileManager.generateMarkdownLink(file, this.targetPath);
			input.setRangeText(link, start, end, "end");
			this.value = input.value;
		}, () => {
			window.setTimeout(() => { input.focus(); }, 0);
		}).open();
	}

	private async submit(): Promise<void> {
		const text = this.value.trim();
		if (!text) return;
		this.close();
		await this.onSubmit(text);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Obsidian's own fuzzy picker, listing the vault's notes. */
class NotePickerModal extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private onPick: (file: TFile) => void,
		private onDone: () => void,
	) {
		super(app);
		this.setPlaceholder("Link to a note…");
		this.setInstructions([
			{ command: "↑↓", purpose: "to navigate" },
			{ command: "↵", purpose: "to link" },
			{ command: "esc", purpose: "to keep typing" },
		]);
	}

	getItems(): TFile[] {
		return this.app.vault.getMarkdownFiles();
	}

	getItemText(file: TFile): string {
		return file.path.replace(/\.md$/, "");
	}

	onChooseItem(file: TFile): void {
		this.onPick(file);
	}

	onClose(): void {
		super.onClose();
		this.onDone();
	}
}
