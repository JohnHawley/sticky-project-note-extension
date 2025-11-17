import * as vscode from 'vscode';
import * as path from 'path';
import { TextDecoder, TextEncoder } from 'util';

const NOTE_DIR = '.vscode';
const NOTE_FILENAME = 'sticky-project-note.md';
const SAVE_DEBOUNCE_MS = 300;

export function activate(context: vscode.ExtensionContext) {
	const provider = new StickyNoteViewProvider(context);

	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider('stickyProjectNote.view', provider),
		vscode.commands.registerCommand('stickyProjectNote.openNote', () => provider.showStickyNote()),
		vscode.commands.registerCommand('stickyProjectNote.closeNote', () => provider.hideStickyNote()),
		vscode.workspace.onDidChangeWorkspaceFolders(() => provider.resetForWorkspaceChange())
	);

	provider.showStickyNote();
}

export function deactivate() {
	// no-op
}

class StickyNoteViewProvider implements vscode.WebviewViewProvider {
	private view?: vscode.WebviewView;
	private watcher?: vscode.FileSystemWatcher;
	private noteUri?: vscode.Uri;
	private saveTimer?: NodeJS.Timeout;
	private suppressWatcher = false;
	private currentContent = '';
	private noteWorkspace?: vscode.WorkspaceFolder;

	constructor(private readonly context: vscode.ExtensionContext) {}

	resolveWebviewView(webviewView: vscode.WebviewView): void | Thenable<void> {
		this.view = webviewView;
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = this.getHtml(webviewView.webview);

		webviewView.webview.onDidReceiveMessage(async (message) => {
			if (!message || typeof message.type !== 'string') {
				return;
			}

			if (message.type === 'ready') {
				await this.refreshFromDisk(true);
				return;
			}

			if (message.type === 'contentChanged' && typeof message.text === 'string') {
				this.scheduleSave(message.text);
			}
		});
	}

	async showStickyNote(): Promise<void> {
		await vscode.commands.executeCommand('workbench.view.explorer');
		await vscode.commands.executeCommand('stickyProjectNote.view.focus');
	}

	async hideStickyNote(): Promise<void> {
		await vscode.commands.executeCommand('stickyProjectNote.view.focus');
		await vscode.commands.executeCommand('workbench.action.closeActiveView');
	}

	resetForWorkspaceChange() {
		this.disposeWatcher();
		this.noteWorkspace = undefined;
		this.noteUri = undefined;
		this.refreshFromDisk(true);
	}

	private scheduleSave(text: string) {
		this.currentContent = text;
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
		}

		this.saveTimer = setTimeout(() => {
			this.persistContent(text).catch((error) => {
				console.error(error);
				vscode.window.showErrorMessage(`Failed to save Sticky Project Note: ${this.stringifyError(error)}`);
			});
		}, SAVE_DEBOUNCE_MS);
	}

	private async persistContent(text: string) {
		const noteUri = await this.ensureNoteUri();
		if (!noteUri) {
			this.postWorkspaceWarning();
			return;
		}

		this.suppressWatcher = true;
		try {
			await vscode.workspace.fs.writeFile(noteUri, new TextEncoder().encode(text));
		} finally {
			setTimeout(() => {
				this.suppressWatcher = false;
			}, 100);
		}

		const stat = await vscode.workspace.fs.stat(noteUri);
		this.postMetadata(stat.mtime);
	}

	private async refreshFromDisk(force = false) {
		const noteUri = await this.ensureNoteUri();
		if (!noteUri) {
			this.postWorkspaceWarning();
			return;
		}

		let diskContent = '';
		try {
			const buffer = await vscode.workspace.fs.readFile(noteUri);
			diskContent = new TextDecoder('utf-8').decode(buffer);
		} catch {
			diskContent = '';
		}
		const hasChanged = force || diskContent !== this.currentContent;
		this.currentContent = diskContent;

		let stat: vscode.FileStat | undefined;
		try {
			stat = await vscode.workspace.fs.stat(noteUri);
		} catch {
			stat = undefined;
		}

		if (hasChanged) {
			this.postContent(this.currentContent, stat?.mtime);
		} else if (stat) {
			this.postMetadata(stat.mtime);
		}
	}

	private async ensureNoteUri(): Promise<vscode.Uri | undefined> {
		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) {
			this.disposeWatcher();
			this.noteWorkspace = undefined;
			this.noteUri = undefined;
			return undefined;
		}

		if (!this.noteWorkspace || this.noteWorkspace.uri.toString() !== workspaceFolder.uri.toString()) {
			this.disposeWatcher();
			this.noteWorkspace = workspaceFolder;
		}

		const noteDirectory = vscode.Uri.joinPath(workspaceFolder.uri, NOTE_DIR);
		await vscode.workspace.fs.createDirectory(noteDirectory);
		const noteUri = vscode.Uri.joinPath(noteDirectory, NOTE_FILENAME);

		try {
			await vscode.workspace.fs.stat(noteUri);
		} catch {
			await vscode.workspace.fs.writeFile(noteUri, new TextEncoder().encode(''));
		}

		if (!this.watcher) {
			const pattern = new vscode.RelativePattern(workspaceFolder, path.posix.join(NOTE_DIR, NOTE_FILENAME));
			this.watcher = vscode.workspace.createFileSystemWatcher(pattern);
			this.context.subscriptions.push(
				this.watcher.onDidChange(() => this.handleExternalChange()),
				this.watcher.onDidCreate(() => this.handleExternalChange()),
				this.watcher.onDidDelete(() => this.handleExternalDelete()),
				this.watcher
			);
		}

		this.noteUri = noteUri;
		return noteUri;
	}

	private handleExternalChange() {
		if (this.suppressWatcher) {
			return;
		}

		this.refreshFromDisk();
	}

	private handleExternalDelete() {
		if (this.suppressWatcher) {
			return;
		}

		this.refreshFromDisk();
	}

	private disposeWatcher() {
		if (this.watcher) {
			this.watcher.dispose();
			this.watcher = undefined;
		}
	}

	private postContent(text: string, mtime?: number) {
		this.postWorkspaceReady();
		this.view?.webview.postMessage({
			type: 'setContent',
			text,
			metadata: this.formatTimestamp(mtime)
		});
	}

	private postMetadata(mtime?: number) {
		this.view?.webview.postMessage({
			type: 'updateMetadata',
			metadata: this.formatTimestamp(mtime)
		});
	}

	private postWorkspaceWarning() {
		this.view?.webview.postMessage({
			type: 'showWarning',
			message: 'Open a workspace folder to use Sticky Project Note.'
		});
	}

	private postWorkspaceReady() {
		this.view?.webview.postMessage({
			type: 'readyForInput'
		});
	}

	private formatTimestamp(mtime?: number) {
		if (!mtime) {
			return 'Last modified: Never';
		}

		const date = new Date(mtime);
		const pad = (value: number) => value.toString().padStart(2, '0');
		const months = [
			'January',
			'February',
			'March',
			'April',
			'May',
			'June',
			'July',
			'August',
			'September',
			'October',
			'November',
			'December'
		];
		const monthName = months[date.getMonth()] ?? '';
		return `Last modified: ${monthName} ${pad(date.getDate())}, ${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
	}

	private stringifyError(error: unknown) {
		if (error instanceof Error) {
			return error.message;
		}

		return String(error);
	}

	private getHtml(webview: vscode.Webview) {
		const nonce = this.getNonce();
		return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8" />
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline' https://fonts.googleapis.com; font-src ${webview.cspSource} https://fonts.gstatic.com; script-src 'nonce-${nonce}';" />
	<meta name="viewport" content="width=device-width, initial-scale=1.0" />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
	<link href="https://fonts.googleapis.com/css2?family=Gaegu&display=swap" rel="stylesheet" />
	<style>
		body {
			margin: 0;
			padding: 0.5rem;
			height: 100vh;
			box-sizing: border-box;
			display: flex;
			flex-direction: column;
			font-family: 'Gaegu', var(--vscode-font-family), monospace;
			background-color: var(--vscode-sideBar-background);
			color: var(--vscode-foreground);
			gap: 0.5rem;
		}

		textarea {
			width: 100%;
			flex: 1;
			resize: none;
			box-sizing: border-box;
			padding: 0.75rem;
			border-radius: 6px;
			border: 1px solid #e1d8a6;
			background-color: #fff8d6;
			color: var(--vscode-editor-foreground);
			font-family: 'Gaegu', var(--vscode-editor-font-family), monospace;
			font-size: 0.95rem;
			line-height: 1.2;
			box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.08);
		}

		textarea:focus {
			outline: 2px solid var(--vscode-focusBorder);
		}

		footer {
			font-size: 0.65rem;
			color: var(--vscode-descriptionForeground);
      font-family: var(--vscode-font-family);
		}

		#warning {
			display: none;
			color: var(--vscode-errorForeground);
			font-size: 0.9rem;
		}
	</style>
</head>
<body>
	<div id="warning"></div>
	<textarea id="note" placeholder="Jot down what to do next..."></textarea>
	<footer id="metadata">Last modified: Never</footer>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const note = document.getElementById('note');
		const metadata = document.getElementById('metadata');
		const warning = document.getElementById('warning');
		let ignoreChange = false;

		window.addEventListener('message', event => {
			const message = event.data;
			if (!message || !message.type) {
				return;
			}

			if (message.type === 'setContent') {
				const incomingText = message.text ?? '';
				const changed = note.value !== incomingText;
				if (changed) {
					ignoreChange = true;
					note.value = incomingText;
					setTimeout(() => (ignoreChange = false), 0);
				}
				note.disabled = false;
				warning.style.display = 'none';
				metadata.textContent = message.metadata ?? '';
				return;
			}

			if (message.type === 'updateMetadata') {
				metadata.textContent = message.metadata ?? '';
				return;
			}

			if (message.type === 'showWarning') {
				warning.textContent = message.message ?? '';
				warning.style.display = 'block';
				note.value = '';
				note.disabled = true;
				metadata.textContent = '';
				return;
			}

			if (message.type === 'readyForInput') {
				note.disabled = false;
			}
		});

		note.addEventListener('input', () => {
			if (ignoreChange || note.disabled) {
				return;
			}
			vscode.postMessage({ type: 'contentChanged', text: note.value });
		});

		vscode.postMessage({ type: 'ready' });
	</script>
</body>
</html>`;
	}

	private getNonce() {
		const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
		let nonce = '';
		for (let i = 0; i < 32; i++) {
			nonce += chars.charAt(Math.floor(Math.random() * chars.length));
		}
		return nonce;
	}
}
