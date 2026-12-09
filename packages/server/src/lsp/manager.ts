import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { EditorCompletionItem } from "@thinkrail/contracts";
import { fallbackCompletions } from "./fallback";

const IDLE_TTL_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 2_500;
const MAX_COMPLETION_ITEMS = 80;

interface LspSpec {
	serverKey: string;
	languageId: string;
	candidates: readonly (readonly string[])[];
}

const LANGUAGE_SPECS: Record<string, LspSpec> = {
	".rs": { serverKey: "rust", languageId: "rust", candidates: [["rust-analyzer"]] },
	".ts": {
		serverKey: "ts",
		languageId: "typescript",
		candidates: [["typescript-language-server", "--stdio"]],
	},
	".tsx": {
		serverKey: "ts",
		languageId: "typescriptreact",
		candidates: [["typescript-language-server", "--stdio"]],
	},
	".js": {
		serverKey: "ts",
		languageId: "javascript",
		candidates: [["typescript-language-server", "--stdio"]],
	},
	".jsx": {
		serverKey: "ts",
		languageId: "javascriptreact",
		candidates: [["typescript-language-server", "--stdio"]],
	},
	".py": {
		serverKey: "python",
		languageId: "python",
		candidates: [["pyright-langserver", "--stdio"], ["pylsp"]],
	},
	".java": { serverKey: "java", languageId: "java", candidates: [["jdtls"]] },
	".cs": {
		serverKey: "csharp",
		languageId: "csharp",
		candidates: [["csharp-ls"], ["OmniSharp", "-lsp"]],
	},
	".go": { serverKey: "go", languageId: "go", candidates: [["gopls"]] },
	".c": { serverKey: "clangd", languageId: "c", candidates: [["clangd"]] },
	".cpp": { serverKey: "clangd", languageId: "cpp", candidates: [["clangd"]] },
	".cc": { serverKey: "clangd", languageId: "cpp", candidates: [["clangd"]] },
	".h": { serverKey: "clangd", languageId: "c", candidates: [["clangd"]] },
	".hpp": { serverKey: "clangd", languageId: "cpp", candidates: [["clangd"]] },
	".html": {
		serverKey: "html",
		languageId: "html",
		candidates: [["vscode-html-language-server", "--stdio"]],
	},
	".css": {
		serverKey: "css",
		languageId: "css",
		candidates: [["vscode-css-language-server", "--stdio"]],
	},
	".scss": {
		serverKey: "css",
		languageId: "scss",
		candidates: [["vscode-css-language-server", "--stdio"]],
	},
	".json": {
		serverKey: "json",
		languageId: "json",
		candidates: [["vscode-json-language-server", "--stdio"]],
	},
	".php": {
		serverKey: "php",
		languageId: "php",
		candidates: [
			["intelephense", "--stdio"],
			["phpactor", "language-server"],
		],
	},
};

function resolveCommand(spec: LspSpec): string[] | null {
	for (const candidate of spec.candidates) {
		const bin = candidate[0];
		if (!bin) continue;
		const resolved = Bun.which(bin);
		if (resolved) return [resolved, ...candidate.slice(1)];
	}
	return null;
}

interface PendingRpc {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

class LspProcess {
	private readonly proc: ReturnType<typeof Bun.spawn>;
	private readonly pending = new Map<number, PendingRpc>();
	private readonly openDocs = new Map<string, number>();
	private nextId = 1;
	private buffer = Buffer.alloc(0);
	private readyPromise: Promise<void> | null = null;
	private idleTimer: ReturnType<typeof setTimeout> | null = null;
	private closed = false;
	private readonly rootUri: string;
	private readonly onDispose: () => void;

	constructor(cmd: string[], rootUri: string, onDispose: () => void) {
		this.rootUri = rootUri;
		this.onDispose = onDispose;
		this.proc = Bun.spawn(cmd, {
			cwd: new URL(rootUri).pathname,
			stdin: "pipe",
			stdout: "pipe",
			stderr: "ignore",
			windowsHide: true,
		});
		void this.readLoop();
		void this.proc.exited.then(() => this.dispose());
		this.touch();
	}

	private touch(): void {
		if (this.idleTimer) clearTimeout(this.idleTimer);
		this.idleTimer = setTimeout(() => this.dispose(), IDLE_TTL_MS);
		this.idleTimer.unref();
	}

	private async readLoop(): Promise<void> {
		const stdout = this.proc.stdout;
		if (!stdout || typeof stdout === "number") return;
		const reader = stdout.getReader();
		try {
			while (!this.closed) {
				const { done, value } = await reader.read();
				if (done || !value) break;
				this.buffer = Buffer.concat([this.buffer, Buffer.from(value)]);
				this.drainFrames();
			}
		} catch {}
	}

	private drainFrames(): void {
		while (true) {
			const headerEnd = this.buffer.indexOf("\r\n\r\n");
			if (headerEnd < 0) return;
			const headerText = this.buffer.subarray(0, headerEnd).toString("ascii");
			const match = /Content-Length:\s*(\d+)/i.exec(headerText);
			if (!match?.[1]) {
				this.buffer = this.buffer.subarray(headerEnd + 4);
				continue;
			}
			const contentLength = Number(match[1]);
			const frameEnd = headerEnd + 4 + contentLength;
			if (this.buffer.length < frameEnd) return;
			const body = this.buffer.subarray(headerEnd + 4, frameEnd).toString("utf8");
			this.buffer = this.buffer.subarray(frameEnd);
			this.handleMessage(body);
		}
	}

	private handleMessage(raw: string): void {
		try {
			const msg = JSON.parse(raw) as {
				id?: number;
				result?: unknown;
				error?: { message?: string };
			};
			if (typeof msg.id !== "number") return;
			const entry = this.pending.get(msg.id);
			if (!entry) return;
			this.pending.delete(msg.id);
			clearTimeout(entry.timer);
			if (msg.error) entry.reject(new Error(msg.error.message ?? "LSP error"));
			else entry.resolve(msg.result);
		} catch {}
	}

	private writeFrame(payload: unknown): void {
		if (this.closed) return;
		const stdin = this.proc.stdin;
		if (!stdin || typeof stdin === "number") return;
		const json = JSON.stringify(payload);
		const byteLen = Buffer.byteLength(json, "utf8");
		const frame = `Content-Length: ${byteLen}\r\n\r\n${json}`;
		void stdin.write(frame);
	}

	private request(method: string, params: unknown): Promise<unknown> {
		if (this.closed) return Promise.reject(new Error("LSP closed"));
		this.touch();
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`LSP timeout for ${method}`));
			}, REQUEST_TIMEOUT_MS);
			this.pending.set(id, { resolve, reject, timer });
			this.writeFrame({ jsonrpc: "2.0", id, method, params });
		});
	}

	private notify(method: string, params: unknown): void {
		if (this.closed) return;
		this.touch();
		this.writeFrame({ jsonrpc: "2.0", method, params });
	}

	ensureReady(): Promise<void> {
		if (this.readyPromise) return this.readyPromise;
		this.readyPromise = (async () => {
			await this.request("initialize", {
				processId: process.pid,
				rootUri: this.rootUri,
				workspaceFolders: [{ uri: this.rootUri, name: "workspace" }],
				capabilities: {
					textDocument: {
						completion: {
							completionItem: {
								snippetSupport: true,
								documentationFormat: ["plaintext", "markdown"],
							},
						},
					},
				},
			});
			this.notify("initialized", {});
		})();
		return this.readyPromise;
	}

	syncDocument(uri: string, languageId: string, text: string): void {
		const prevVersion = this.openDocs.get(uri);
		if (prevVersion === undefined) {
			this.openDocs.set(uri, 1);
			this.notify("textDocument/didOpen", {
				textDocument: { uri, languageId, version: 1, text },
			});
			return;
		}
		const nextVersion = prevVersion + 1;
		this.openDocs.set(uri, nextVersion);
		this.notify("textDocument/didChange", {
			textDocument: { uri, version: nextVersion },
			contentChanges: [{ text }],
		});
	}

	async complete(
		uri: string,
		line: number,
		character: number,
		triggerCharacter?: string,
	): Promise<EditorCompletionItem[]> {
		const raw = await this.request("textDocument/completion", {
			textDocument: { uri },
			position: { line, character },
			context: triggerCharacter ? { triggerKind: 2, triggerCharacter } : { triggerKind: 1 },
		});
		const rawItems = Array.isArray(raw)
			? raw
			: raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
				? (raw as { items: unknown[] }).items
				: [];
		const out: EditorCompletionItem[] = [];
		for (const candidate of rawItems) {
			if (!candidate || typeof candidate !== "object") continue;
			const item = candidate as Record<string, unknown>;
			if (typeof item.label !== "string" || !item.label) continue;
			const doc =
				typeof item.documentation === "string"
					? item.documentation
					: item.documentation &&
							typeof item.documentation === "object" &&
							typeof (item.documentation as { value?: unknown }).value === "string"
						? (item.documentation as { value: string }).value
						: undefined;
			out.push({
				label: item.label,
				...(typeof item.kind === "number" ? { kind: item.kind } : {}),
				...(typeof item.detail === "string" ? { detail: item.detail } : {}),
				...(doc ? { documentation: doc } : {}),
				...(typeof item.insertText === "string" ? { insertText: item.insertText } : {}),
				...(item.insertTextFormat === 2 ? { isSnippet: true } : {}),
				...(typeof item.sortText === "string" ? { sortText: item.sortText } : {}),
				...(typeof item.filterText === "string" ? { filterText: item.filterText } : {}),
			});
			if (out.length >= MAX_COMPLETION_ITEMS) break;
		}
		return out;
	}

	dispose(): void {
		if (this.closed) return;
		this.closed = true;
		if (this.idleTimer) clearTimeout(this.idleTimer);
		this.idleTimer = null;
		for (const entry of this.pending.values()) {
			clearTimeout(entry.timer);
			entry.reject(new Error("LSP disposed"));
		}
		this.pending.clear();
		try {
			this.proc.kill();
		} catch {}
		this.onDispose();
	}
}

const processes = new Map<string, LspProcess>();

function getOrStartLsp(workspaceRoot: string, spec: LspSpec): LspProcess | null {
	const key = `${workspaceRoot}::${spec.serverKey}`;
	const existing = processes.get(key);
	if (existing) return existing;
	const cmd = resolveCommand(spec);
	if (!cmd) return null;
	const rootUri = pathToFileURL(workspaceRoot).toString();
	const proc = new LspProcess(cmd, rootUri, () => {
		if (processes.get(key) === proc) processes.delete(key);
	});
	processes.set(key, proc);
	return proc;
}

export async function completeEditorCode(input: {
	workspaceRoot: string;
	path: string;
	text: string;
	line: number;
	character: number;
	triggerCharacter?: string;
}): Promise<EditorCompletionItem[]> {
	const ext = extname(input.path).toLowerCase();
	const spec = LANGUAGE_SPECS[ext];
	const languageId = spec?.languageId ?? "plaintext";

	if (spec) {
		const proc = getOrStartLsp(input.workspaceRoot, spec);
		if (proc) {
			try {
				await proc.ensureReady();
				const fileUri = pathToFileURL(join(input.workspaceRoot, input.path)).toString();
				proc.syncDocument(fileUri, spec.languageId, input.text);
				const items = await proc.complete(
					fileUri,
					input.line,
					input.character,
					input.triggerCharacter,
				);
				if (items.length > 0) return items;
			} catch {}
		}
	}

	return fallbackCompletions({
		workspaceRoot: input.workspaceRoot,
		languageId,
		text: input.text,
		line: input.line,
		character: input.character,
	});
}

export function stopAllLspServers(): void {
	for (const proc of [...processes.values()]) {
		proc.dispose();
	}
	processes.clear();
}
