# Home Launcher

A home page for [Obsidian](https://obsidian.md) that replaces blank new tabs. It gives you a
fast search across your vault, buttons you set up yourself, a quote of the day, and your
recent files and bookmarks.

![The Home Launcher home page](media/screenshot-home.png)

**Use only what you want.** Everything besides the search box is optional: the logo, title,
quote, buttons, quick capture, recent files, and bookmarks can each be switched on or off with
one click in settings. Start with a bare search page and add pieces as you go.

## What's new in 1.5.0

- **Link notes while capturing.** Type `[[` in quick capture to pick a real note.
- **Capture style dropdown.** Choose timestamped bullets, tasks, or plain text without
  typing any `{{placeholders}}`.
- **Icon picker.** Pick button and logo icons from a list with previews.
- **Starter quote file.** One click gives you a ready-made quotes and affirmations note.
- **Settings follow your files.** Move or rename a note or folder, and settings that point to
  it update to match.
- **Respects Excluded files.** Files you've excluded in Obsidian stay out of search and recents.

See the [changelog](CHANGELOG.md) for everything, including fixes.

## Features

### Search

- Matches names, aliases, headings, tags, and note contents
- Each result shows why it matched: the heading, a snippet of text, and the folder
- Skips files in Obsidian's **Excluded files** setting, like core search does
- Keyboard friendly: `↑ ↓` to move, `↵` to open, `Ctrl/Cmd ↵` for a new tab, `Esc` to clear
- Already use the Omnisearch plugin? You can switch to it under **Search → Search engine**.

### Buttons

Make your own buttons, each with a label, an icon, and one job:

| Button | What it does |
| --- | --- |
| Create new page | Makes a new note, ready for you to type its title |
| Quick capture | Adds a line to today's daily note, or to a file you choose |
| Run a command | Runs any command, picked from a list |
| Open a file | Opens a note |
| Reveal a folder | Shows a folder in the file explorer |
| Run a search | Opens Obsidian's search with a saved query |
| Open a URL | Opens a web link |

You can reorder buttons, hide them without deleting them, and choose a pill, icon-only, or
card style.

### Quick capture

Jot something down without leaving the home page. By default it goes to today's daily note,
following your Daily Notes or Periodic Notes settings, including your template.

- Type `[[`, or tap the link icon, to link to a note
- Pick a **Capture style**: timestamped bullet, task checkbox, plain bullet, or just the text
- Optionally add entries under a heading, such as `Log`
- Need something else? Choose **Custom** and use `{{text}}`, `{{time}}` and `{{date}}`.

### Quote of the day

Point it at a note of quotes or affirmations, and one shows above your title. You can show a
new one each day or a random one each time. Click the quote to see the next one.

No quote note yet? Click **Starter quote file** in the Quote settings to get one ready to edit.

Write the note however you like: one quote per line, bullets, or blockquotes. End a line with
` — Author` to show who said it.

### Recent files and bookmarks

Shows your last ten files from Obsidian's own recent list, and your bookmarks from the core
Bookmarks plugin. Each block can be a list, a fold-away dropdown, cards, or pills. Hover a
file to preview it.

## Settings

Settings are split into five short pages: Appearance, Search, Buttons, Recents and bookmarks,
and Behaviour. Every setting shows up in Obsidian's settings search. Files, folders, and icons
are picked from lists, not typed in.

![Home Launcher settings](media/screenshot-home-settings.png)

## Commands

- **Open home page** / **Open home page in new tab**
- **Focus home search**: opens the home page with the cursor in the search box. It has no
  hotkey by default, so add one under Settings → Hotkeys if you want it.
- **Create new page**
- **Quick capture**

## Install

**From Obsidian:** Settings → Community plugins → Browse → search "Home Launcher" →
Install → Enable.

**By hand:** download `main.js`, `manifest.json` and `styles.css` from the
[latest release](../../releases/latest) into `<your vault>/.obsidian/plugins/home-launcher/`,
then reload Obsidian.

### Which version you get

| Your Obsidian | Home Launcher version |
| --- | --- |
| 1.13.0 and later | Latest (1.5.0) |
| 1.11.0 – 1.12.x | 1.0.2 |
| Older than 1.11 | Not supported |

Obsidian picks the right one for you automatically. Version 1.0.2 has the main features
but an older settings screen and none of the newer additions.

## Privacy

- **Nothing leaves your vault.** There are no network requests, no tracking, and no outside
  services.
- **It reads** your file list and, for content search, your notes' text. Very large files are
  skipped.
- **It only writes when you ask**: creating a page, capturing, creating a note from a search
  result, or creating the starter quote file.

## Development

```bash
npm install
npm run dev
```

To build straight into a vault:

```bash
OBSIDIAN_PLUGIN_DIR="/path/to/vault/.obsidian/plugins/home-launcher" npm run build
```

## Credits

Built by [SoulBits](https://github.com/SoulBits-Vibe) with [Claude Code](https://claude.com/claude-code).

## License

[MIT](LICENSE)
