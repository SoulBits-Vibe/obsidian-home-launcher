# Changelog

## 1.5.1
- Quick capture's `[[` link picker now works reliably in popped-out windows too
  (fixes a warning from the Obsidian plugin review).

## 1.5.0

### New
- **Link notes from quick capture.** Type `[[` (or tap the link icon) to pick a note, and a
  correct link is inserted for you.
- **Capture style dropdown.** Choose a timestamped bullet, a task checkbox, a plain bullet or
  just the text, without editing `{{placeholders}}`. Custom is still there.
- **Icon picker in settings.** Button and logo icons are chosen from a searchable list with
  previews, instead of typing names blind.
- **Starter quote file.** One click creates a quotes and affirmations note in the right format.
- **Focus home search** command, for anyone who wants a hotkey for it.

### Improved
- Search and recent files now skip files in Obsidian's **Excluded files** setting, like core
  search does. Turn this off under Search → Skip excluded files.
- Time and date format settings only appear when your capture line uses them.
- Settings follow your notes. Move or rename the quote note, capture file, logo image, new page
  folder, or a button's file or folder, and Home Launcher updates itself to match.

### Fixed
- When quick capture creates today's daily note, template placeholders such as `{{date}}`,
  `{{time}}` and `{{title}}` are now filled in, instead of left as raw text.
- **Reveal a folder** buttons now open the file explorer if it was closed, instead of showing
  an error.

## 1.4.1
- Recent files now come from Obsidian's own list, which stops settings sync churn
  ([#8](https://github.com/SoulBits-Vibe/obsidian-home-launcher/pull/8)).
- Fixed spacing on mobile.
