import {
	AbstractInputSuggest,
	App,
	Modal,
	Notice,
	Setting,
	TFile,
	TFolder,
	getIconIds,
	setIcon,
} from "obsidian";
import type { ActionKind, HomeAction } from "./types";
import { ACTION_KIND_LABELS, TARGETLESS, TARGET_PLACEHOLDERS } from "./settings";

/**
 * Edits one home page button in a pop-up, so a button can be changed from the
 * home page itself without opening settings. Works on a copy: nothing is
 * saved unless the user presses Save.
 */
export class ButtonEditModal extends Modal {
	private draft: HomeAction;
	private targetEl!: HTMLElement;

	constructor(
		app: App,
		action: HomeAction,
		private isNew: boolean,
		private onSave: (action: HomeAction) => void,
	) {
		super(app);
		this.draft = { ...action };
	}

	onOpen(): void {
		this.setTitle(this.isNew ? "New button" : "Edit button");
		const { contentEl } = this;

		new Setting(contentEl).setName("Label").addText((t) =>
			t.setValue(this.draft.label).onChange((v) => {
				this.draft.label = v;
			}),
		);

		const iconSetting = new Setting(contentEl).setName("Icon").setDesc("Lucide icon name.");
		const preview = iconSetting.controlEl.createDiv({ cls: "home-launcher-icon-preview" });
		const showIcon = () => {
			preview.empty();
			setIcon(preview, this.draft.icon || "circle");
		};
		iconSetting.addText((t) => {
			t.setValue(this.draft.icon).onChange((v) => {
				this.draft.icon = v.trim();
				showIcon();
			});
			const suggest = new IconSuggest(this.app, t.inputEl).onSelect((icon) => {
				t.setValue(icon);
				this.draft.icon = icon;
				showIcon();
				suggest.close();
			});
		});
		showIcon();

		new Setting(contentEl).setName("Does").addDropdown((d) =>
			d
				.addOptions(ACTION_KIND_LABELS)
				.setValue(this.draft.kind)
				.onChange((v) => {
					this.draft.kind = v as ActionKind;
					// The previous target is meaningless for a different action type.
					this.draft.target = "";
					this.renderTarget();
				}),
		);

		this.targetEl = contentEl.createDiv();
		this.renderTarget();

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => { this.close(); }))
			.addButton((b) =>
				b
					.setButtonText("Save")
					.setCta()
					.onClick(() => { this.save(); }),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private save(): void {
		if (!this.draft.label.trim()) {
			new Notice("Give the button a label.");
			return;
		}
		this.onSave(this.draft);
		this.close();
	}

	/** The target field, which depends on what the button does. */
	private renderTarget(): void {
		this.targetEl.empty();
		const kind = this.draft.kind;
		if (TARGETLESS.includes(kind)) return;

		const setting = new Setting(this.targetEl);
		const setTarget = (v: string) => {
			this.draft.target = v.trim();
		};

		switch (kind) {
			case "command": {
				const options: Record<string, string> = { "": "Choose a command…" };
				for (const c of this.app.commands
					.listCommands()
					.sort((a, b) => a.name.localeCompare(b.name))) {
					options[c.id] = c.name;
				}
				setting
					.setName("Command")
					.addDropdown((d) => d.addOptions(options).setValue(this.draft.target).onChange(setTarget));
				break;
			}
			case "file":
			case "folder":
				setting.setName(kind === "file" ? "File" : "Folder").addText((t) => {
					t.setPlaceholder(TARGET_PLACEHOLDERS[kind])
						.setValue(this.draft.target)
						.onChange(setTarget);
					const suggest = new PathSuggest(this.app, t.inputEl, kind).onSelect((path) => {
						t.setValue(path);
						setTarget(path);
						suggest.close();
					});
				});
				break;
			default:
				setting.setName("Target").addText((t) =>
					t
						.setPlaceholder(TARGET_PLACEHOLDERS[kind])
						.setValue(this.draft.target)
						.onChange(setTarget),
				);
		}
	}
}

/** Asks before deleting a button from the home page. */
export class ConfirmDeleteModal extends Modal {
	constructor(
		app: App,
		private label: string,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle("Delete button?");
		this.contentEl.createEl("p", {
			text: `"${this.label}" will be removed from the home page. This can't be undone.`,
		});
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => { this.close(); }))
			.addButton((b) =>
				b
					.setButtonText("Delete")
					.setDestructive()
					.onClick(() => {
						this.onConfirm();
						this.close();
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Lucide icon names, matched as you type, each shown with its icon. */
export class IconSuggest extends AbstractInputSuggest<string> {
	protected getSuggestions(query: string): string[] {
		const q = query.trim().toLowerCase();
		return getIconIds()
			.map((id) => id.replace(/^lucide-/, ""))
			.filter((id) => id.includes(q))
			.slice(0, 50);
	}

	renderSuggestion(icon: string, el: HTMLElement): void {
		el.addClass("home-launcher-icon-suggestion");
		setIcon(el.createDiv({ cls: "home-launcher-icon-preview" }), icon);
		el.createSpan({ text: icon });
	}
}

/** Vault files or folders whose path contains what you type. */
class PathSuggest extends AbstractInputSuggest<string> {
	constructor(
		app: App,
		inputEl: HTMLInputElement,
		private kind: "file" | "folder",
	) {
		super(app, inputEl);
	}

	protected getSuggestions(query: string): string[] {
		const q = query.trim().toLowerCase();
		return this.app.vault
			.getAllLoadedFiles()
			.filter((f) => (this.kind === "file" ? f instanceof TFile : f instanceof TFolder))
			.map((f) => f.path)
			.filter((path) => path !== "/" && path.toLowerCase().includes(q))
			.slice(0, 50);
	}

	renderSuggestion(path: string, el: HTMLElement): void {
		el.setText(path);
	}
}
