# Right Notes

Click anywhere in a note, press one key, and type. Your note shows up in a narrow column on the right, level with the spot you clicked, the way margin notes work in OneNote. The notes are part of the page, so they scroll with the main page and stay next to the text they belong to.

![Right Notes demo](docs/demo.gif)

## Use

1. Click where you want the note.
2. Run **Right Notes: Start a right-side note here**. You can use the command palette, the ribbon icon, or the right-click menu. Give it a hotkey in Settings → Hotkeys (Cmd/Ctrl+Shift+M works well).
3. Type. Enter adds a new line inside the note.
4. Press Esc (or the hotkey again) to go back to the main text.

Click a note to edit it. Clear its text and press Backspace once more to delete it. A note left empty is removed when you click away.

Notes never overlap: a note that would run into the one above it moves down. If you start a note level with one that's already there, you continue that note instead of starting a new one.

## How notes are stored

A note is plain text in your file, between two arrows, at the spot you clicked:

```
The main text of the line.⇥This is the note.<br>Second line of the note.⇤
```

Line breaks inside a note are saved as `<br>`. Without the plugin, the note just reads inline between the arrows, so nothing is lost.

## Notes and limits

- Works in Live Preview and Reading view. Source mode shows the raw text.
- Notes can't go inside tables. If you start one in a table, it opens on a new line just below the table.
- The column only takes up room in notes that have at least one side note. You can set its width in the plugin settings.

## Install by hand

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/right-notes/`, then turn on **Right Notes** in Settings → Community plugins.

## License

MIT
