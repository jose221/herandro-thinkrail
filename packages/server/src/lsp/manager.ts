import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type {
	EditorCompletionItem,
	IdeHover,
	IdeLocations,
	IdeNavigationSource,
} from "@thinkrail/contracts";
import { findWorkspaceDefinition, findWorkspaceUsages } from "../search";
import { fallbackCompletions } from "./fallback";
import { hoverToMarkdown, toHoverRange, toIdeLocations, wordAtPosition } from "./navigation";

const IDLE_TTL_MS = 5 * 60_000;
const COMPLETION_TIMEOUT_MS = 2_500;
const NAVIGATION_TIMEOUT_MS = 6_000;
const INITIALIZE_TIMEOUT_MS = 45_000;
const MAX_COMPLETION_ITEMS = 80;
const MAX_SERVERS = 4;

interface LspSpec {
	serverKey: string;
	languageId: string;
	candidates: readonly (readonly string[])[];
}

/** A running sandbox environment whose container runs the language server. */
export interface LspSandboxContext {
	container: string;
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
	".mts": {
		serverKey: "ts",
		languageId: "typescript",
		candidates: [["typescript-language-server", "--stdio"]],
	},
	".cts": {
		serverKey: "ts",
		languageId: "typescript",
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
	".mjs": {
		serverKey: "ts",
		languageId: "javascript",
		candidates: [["typescript-language-server", "--stdio"]],
	},
	".cjs": {
		serverKey: "ts",
		languageId: "javascript",
		candidates: [["typescript-language-server", "--stdio"]],
	},
	".py": {
		serverKey: "python",
		languageId: "python",
		candidates: [["pyright-langserver", "--stdio"], ["pylsp"]],
	},
	".java": { serverKey: "java", languageId: "java", candidates: [["jdtls"]] },
	".kt": {
		serverKey: "kotlin",
		languageId: "kotlin",
		candidates: [["kotlin-language-server"], ["kotlin-lsp"]],
	},
	".kts": {
		serverKey: "kotlin",
		languageId: "kotlin",
		candidates: [["kotlin-language-server"], ["kotlin-lsp"]],
	},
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
	".swift": {
		serverKey: "swift",
		languageId: "swift",
		candidates: [["sourcekit-lsp"]],
	},
	".rb": {
		serverKey: "ruby",
		languageId: "ruby",
		candidates: [["ruby-lsp"], ["solargraph", "stdio"]],
	},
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

function resolveCommand(
	workspaceRoot: string,
	spec: LspSpec,
	sandbox: LspSandboxContext | undefined,
): string[] | null {
	for (const candidate of spec.candidates) {
		const bin = candidate[0];
		if (!bin) continue;
		const local = join(workspaceRoot, "node_modules", ".bin", bin);
		if (existsSync(local)) return [local, ...candidate.slice(1)];
		if (sandbox) return [...candidate];
		const resolved = Bun.which(bin);
		if (resolved) return [resolved, ...candidate.slice(1)];
	}
	return null;
}

export function lspSpawnCommand(
	cmd: string[],
	rootUri: string,
	sandbox: LspSandboxContext | undefined,
): string[] {
	const bin = cmd[0];
	if (!bin) throw new Error("LSP command is empty");
	if (!sandbox) return cmd;
	const cwd = new URL(rootUri).pathname;
	return ["docker", "exec", "-i", "-w", cwd, sandbox.container, bin, ...cmd.slice(1)];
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
	private readonly sandbox: LspSandboxContext | undefined;
	private readonly onDispose: () => void;

	constructor(
		cmd: string[],
		rootUri: string,
		sandbox: LspSandboxContext | undefined,
		onDispose: () => void,
	) {
		this.rootUri = rootUri;
		this.sandbox = sandbox;
		this.onDispose = onDispose;
		const cwd = new URL(rootUri).pathname;
		this.proc = Bun.spawn(lspSpawnCommand(cmd, rootUri, sandbox), {
			cwd,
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
				method?: string;
			};
			if (typeof msg.id !== "number") {
				return;
			}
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

	private request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
		if (this.closed) return Promise.reject(new Error("LSP closed"));
		this.touch();
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`LSP timeout for ${method}`));
			}, timeoutMs);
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
			await this.request(
				"initialize",
				{
					processId: this.sandbox ? null : process.pid,
					rootUri: this.rootUri,
					workspaceFolders: [{ uri: this.rootUri, name: "workspace" }],
					capabilities: {
						textDocument: {
							synchronization: { dynamicRegistration: false, didSave: false },
							completion: {
								completionItem: {
									snippetSupport: true,
									documentationFormat: ["plaintext", "markdown"],
								},
							},
							definition: { linkSupport: true },
							implementation: { linkSupport: true },
							references: {},
							hover: { contentFormat: ["markdown", "plaintext"] },
							documentSymbol: { hierarchicalDocumentSymbolSupport: true },
						},
						workspace: { workspaceFolders: true, configuration: false },
						window: { workDoneProgress: false },
					},
				},
				INITIALIZE_TIMEOUT_MS,
			);
			this.notify("initialized", {});
		})().catch((error: unknown) => {
			this.readyPromise = null;
			throw error;
		});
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
		const raw = await this.request(
			"textDocument/completion",
			{
				textDocument: { uri },
				position: { line, character },
				context: triggerCharacter ? { triggerKind: 2, triggerCharacter } : { triggerKind: 1 },
			},
			COMPLETION_TIMEOUT_MS,
		);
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

	async navigate(method: string, params: unknown): Promise<unknown> {
		return this.request(method, params, NAVIGATION_TIMEOUT_MS);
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
const startedAt = new Map<string, number>();

function touchProcess(key: string): void {
	startedAt.set(key, Date.now());
}

function evictOldest(): void {
	if (processes.size < MAX_SERVERS) return;
	let oldestKey: string | null = null;
	let oldest = Number.POSITIVE_INFINITY;
	for (const key of processes.keys()) {
		const at = startedAt.get(key) ?? 0;
		if (at < oldest) {
			oldest = at;
			oldestKey = key;
		}
	}
	if (!oldestKey) return;
	processes.get(oldestKey)?.dispose();
}

function getOrStartLsp(
	workspaceRoot: string,
	spec: LspSpec,
	sandbox: LspSandboxContext | undefined,
): LspProcess | null {
	const key = `${workspaceRoot}::${spec.serverKey}::${sandbox?.container ?? "host"}`;
	const existing = processes.get(key);
	if (existing) {
		touchProcess(key);
		return existing;
	}
	const cmd = resolveCommand(workspaceRoot, spec, sandbox);
	if (!cmd) return null;
	evictOldest();
	const rootUri = pathToFileURL(workspaceRoot).toString();
	const proc = new LspProcess(cmd, rootUri, sandbox, () => {
		if (processes.get(key) === proc) {
			processes.delete(key);
			startedAt.delete(key);
		}
	});
	processes.set(key, proc);
	touchProcess(key);
	return proc;
}

function specForPath(path: string): { spec: LspSpec; ext: string } | null {
	const ext = extname(path).toLowerCase();
	const spec = LANGUAGE_SPECS[ext];
	return spec ? { spec, ext } : null;
}

async function withDocument(
	input: NavigationInput,
	run: (proc: LspProcess, uri: string, spec: LspSpec) => Promise<unknown>,
): Promise<unknown> {
	const match = specForPath(input.path);
	if (!match) return null;
	const proc = getOrStartLsp(input.workspaceRoot, match.spec, input.sandbox);
	if (!proc) return null;
	await proc.ensureReady();
	const fileUri = pathToFileURL(join(input.workspaceRoot, input.path)).toString();
	proc.syncDocument(fileUri, match.spec.languageId, input.text);
	return run(proc, fileUri, match.spec);
}

export interface NavigationInput {
	workspaceRoot: string;
	path: string;
	text: string;
	line: number;
	column: number;
	sandbox?: LspSandboxContext;
}

function lspPosition(input: NavigationInput) {
	return { line: Math.max(0, input.line - 1), character: Math.max(0, input.column - 1) };
}

function indexedSymbol(input: NavigationInput): string {
	const ext = extname(input.path).toLowerCase();
	return wordAtPosition(input.text, input.line - 1, input.column - 1, ext);
}

async function indexHover(input: NavigationInput, symbol: string): Promise<IdeHover | null> {
	const definition = (await findWorkspaceDefinition(input.workspaceRoot, symbol, input.path))[0];
	if (!definition) return null;
	const signature = definition.preview ?? symbol;
	const lines = [symbol, "", "```", signature, "```"];
	if (definition.path !== input.path) {
		lines.push("", `\`${definition.path}:${definition.line}\``);
	}
	return {
		markdown: lines.join("\n"),
		location: definition,
		source: "index",
	};
}

export async function completeEditorCode(input: {
	workspaceRoot: string;
	path: string;
	text: string;
	line: number;
	character: number;
	triggerCharacter?: string;
	sandbox?: LspSandboxContext;
}): Promise<EditorCompletionItem[]> {
	const ext = extname(input.path).toLowerCase();
	const spec = LANGUAGE_SPECS[ext];
	const languageId = spec?.languageId ?? "plaintext";

	if (spec) {
		const proc = getOrStartLsp(input.workspaceRoot, spec, input.sandbox);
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

export async function findEditorDefinition(input: NavigationInput): Promise<IdeLocations> {
	const symbol = indexedSymbol(input);
	if (!symbol) return { locations: [], source: "index" };
	return navigate("textDocument/definition", input, () =>
		findWorkspaceDefinition(input.workspaceRoot, symbol, input.path),
	);
}

export async function findEditorReferences(
	input: NavigationInput & { includeDeclaration?: boolean },
): Promise<IdeLocations> {
	const symbol = indexedSymbol(input);
	if (!symbol) return { locations: [], source: "index" };
	return navigate(
		"textDocument/references",
		input,
		async () =>
			(await findWorkspaceUsages(input.workspaceRoot, symbol, "all", 200)).map((item) => ({
				path: item.path,
				line: item.line,
				column: item.column,
				preview: item.preview,
			})),
		(inputPosition) => ({
			textDocument: { uri: inputPosition.uri },
			position: inputPosition.position,
			context: { includeDeclaration: input.includeDeclaration !== false },
		}),
	);
}

export async function findEditorImplementations(input: NavigationInput): Promise<IdeLocations> {
	const symbol = indexedSymbol(input);
	if (!symbol) return { locations: [], source: "index" };
	return navigate(
		"textDocument/implementation",
		input,
		async () =>
			(await findWorkspaceUsages(input.workspaceRoot, symbol, "implementations", 200)).map(
				(item) => ({
					path: item.path,
					line: item.line,
					column: item.column,
					preview: item.preview,
				}),
			),
		(inputPosition) => ({
			textDocument: { uri: inputPosition.uri },
			position: inputPosition.position,
		}),
	);
}

export async function editorHover(input: NavigationInput): Promise<IdeHover | null> {
	const symbol = indexedSymbol(input);
	if (!symbol) return null;
	try {
		const raw = await withDocument(input, (proc, uri) =>
			proc.navigate("textDocument/hover", {
				textDocument: { uri },
				position: lspPosition(input),
			}),
		);
		const hover = raw as { contents?: unknown; range?: unknown } | null;
		const markdown = hoverToMarkdown(hover?.contents);
		if (markdown.trim()) {
			const location = await locateHoverSource(input, symbol);
			const range = toHoverRange(hover?.range);
			return {
				markdown,
				source: "lsp",
				...(range ? { range } : {}),
				...(location ? { location } : {}),
			};
		}
	} catch {}
	return indexHover(input, symbol);
}

async function locateHoverSource(
	input: NavigationInput,
	symbol: string,
): Promise<IdeLocations["locations"][number] | undefined> {
	try {
		const raw = await withDocument(input, (proc, uri) =>
			proc.navigate("textDocument/definition", {
				textDocument: { uri },
				position: lspPosition(input),
			}),
		);
		return toIdeLocations(input.workspaceRoot, raw)[0];
	} catch {
		return (await findWorkspaceDefinition(input.workspaceRoot, symbol, input.path))[0];
	}
}

async function navigate(
	method: string,
	input: NavigationInput,
	fallback: () => IdeLocations["locations"] | Promise<IdeLocations["locations"]>,
	buildParams?: (base: { uri: string; position: { line: number; character: number } }) => unknown,
): Promise<IdeLocations> {
	try {
		const raw = await withDocument(input, (proc, uri) =>
			proc.navigate(
				method,
				buildParams
					? buildParams({ uri, position: lspPosition(input) })
					: { textDocument: { uri }, position: lspPosition(input) },
			),
		);
		const locations = toIdeLocations(input.workspaceRoot, raw);
		if (locations.length > 0) {
			return { locations, source: "lsp" as IdeNavigationSource };
		}
	} catch {}
	return { locations: await fallback(), source: "index" };
}

export function stopAllLspServers(): void {
	for (const proc of [...processes.values()]) {
		proc.dispose();
	}
	processes.clear();
	startedAt.clear();
}
