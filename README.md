# Sticky Project Note | VS Code Extension

Sticky Project Note keeps a lightweight scratch pad in the Explorer sidebar so you can jot down what you just finished or what you plan to do next. The note is plain text that lives in `.vscode/sticky-project-note.md`, so it travels with your workspace and is easy to sync or share.

## Notice ⚠️
AI was used to create this extension. Please review the code for accuracy and security before using it.
John just needed something quick, and this idea seemed fun to implement using exclusively Codex GPT-5.
Surprise.. John actually finds it useful too!.

## Features
- Webview note pane docks beside the Explorer (just like Timeline or Open Editors).
- Text syncs instantly to `.vscode/sticky-project-note.md`; no save button required.
- Focus stays on a single sticky textarea—no preview panes or buttons—so whatever you type is exactly what gets saved.
- Shows `Last modified: mm dd, yyyy hh:mm` metadata that reflects the file's timestamp.
- Listens for external edits so you can tweak the text outside VS Code if you prefer.

## Commands
- `Sticky Project Note: Open This Project's Sticky Note` – focuses the pane in the Explorer view.
- `Sticky Project Note: Close This Project's Sticky Note` – closes the pane (run the open command to bring it back).

## Development
1. `npm install`
2. `npm run watch`
3. Press `F5` in VS Code to launch the extension host.

The scratch file is stored per-workspace under `.vscode/sticky-project-note.md`. Delete it if you want to start fresh.

## Install as a Local Extension
1. Build once: `npm install && npm run compile`.
2. Install VS Code's packaging CLI (one-time): `npm install -g @vscode/vsce`.
3. Package the extension from the project root: `vsce package` (creates `sticky-project-note-extension-0.0.1.vsix`).
4. In VS Code press `⇧⌘P`, run `Extensions: Install from VSIX…`, and select the generated `.vsix`.
5. Reload when prompted; the Sticky Project Note view appears beside Explorer. For rapid iteration, keep the folder open in VS Code and press `F5` to run the extension host instead of packaging.
