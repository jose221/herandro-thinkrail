import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
	EditorCompletionItem,
	EditorDiagnostic,
	EditorDiagnosticsPush,
	IdeHover,
	IdeLocations,
	IdeNavigationSource,
} from "@thinkrail/contracts";
import { findWorkspaceDefinition, findWorkspaceUsages } from "../search";
import { resolveLspBinary } from "./catalog";
import { fallbackDiagnostics } from "./diagnosticsFallback";
import { fallbackCompletions } from "./fallback";
import { hoverToMarkdown, toHoverRange, toIdeLocations, wordAtPosition } from "./navigation";
import { semanticFallbackDiagnostics } from "./semanticDiagnostics";
import { resolveSymbolDefinition, resolveSymbolHover } from "./symbolInfo";
import { treeSitterDiagnostics } from "./treeSitterDiagnostics";

const IDLE_TTL_MS = 5 * 60_000;
const COMPLETION_TIMEOUT_MS = 2_500;
type DiagnosticsPublisher = (push: EditorDiagnosticsPush) => void;
let diagnosticsPublisher: DiagnosticsPublisher | null = null;

export function setDiagnosticsPublisher(publisher: DiagnosticsPublisher | null): void {
	diagnosticsPublisher = publisher;
}

export function getRunningLspKeys(): Set<string> {
	const keys = new Set<string>();
	for (const fullKey of processes.keys()) {
		const parts = fullKey.split("::");
		if (parts[1]) keys.add(parts[1]);
	}
	return keys;
}
const NAVIGATION_TIMEOUT_MS = 6_000;
const INITIALIZE_TIMEOUT_MS = 45_000;
const MAX_COMPLETION_ITEMS = 80;
const MAX_SERVERS = 4;

interface LspSpec {
	serverKey: string;
	languageId: string;
	candidates: readonly (readonly string[])[];
	rootMarkers?: readonly string[];
}

const GRADLE_ROOT_MARKERS = [
	"settings.gradle.kts",
	"settings.gradle",
	"pom.xml",
	"build.gradle.kts",
	"build.gradle",
] as const;
const TS_ROOT_MARKERS = ["tsconfig.json", "jsconfig.json", "package.json"] as const;
const PYTHON_ROOT_MARKERS = [
	"pyproject.toml",
	"pyrightconfig.json",
	"setup.py",
	"requirements.txt",
] as const;
const RUST_ROOT_MARKERS = ["Cargo.toml"] as const;
const GO_ROOT_MARKERS = ["go.mod"] as const;
const PHP_ROOT_MARKERS = ["composer.json"] as const;
const CSHARP_ROOT_MARKERS = [".slnx", ".sln", ".csproj"] as const;
const CLANG_ROOT_MARKERS = ["compile_commands.json", "CMakeLists.txt"] as const;

/** A running sandbox environment whose container runs the language server. */
export interface LspSandboxContext {
	container: string;
}

const LANGUAGE_SPECS: Record<string, LspSpec> = {
	".rs": {
		serverKey: "rust",
		languageId: "rust",
		candidates: [["rust-analyzer"]],
		rootMarkers: RUST_ROOT_MARKERS,
	},
	".ts": {
		serverKey: "ts",
		languageId: "typescript",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".tsx": {
		serverKey: "ts",
		languageId: "typescriptreact",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".mts": {
		serverKey: "ts",
		languageId: "typescript",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".cts": {
		serverKey: "ts",
		languageId: "typescript",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".js": {
		serverKey: "ts",
		languageId: "javascript",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".jsx": {
		serverKey: "ts",
		languageId: "javascriptreact",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".mjs": {
		serverKey: "ts",
		languageId: "javascript",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".cjs": {
		serverKey: "ts",
		languageId: "javascript",
		candidates: [["typescript-language-server", "--stdio"]],
		rootMarkers: TS_ROOT_MARKERS,
	},
	".py": {
		serverKey: "python",
		languageId: "python",
		candidates: [
			["pyright-langserver", "--stdio"],
			["basedpyright-langserver", "--stdio"],
			["ruff", "server"],
			["pylsp"],
		],
		rootMarkers: PYTHON_ROOT_MARKERS,
	},
	".java": {
		serverKey: "java",
		languageId: "java",
		candidates: [["jdtls"]],
		rootMarkers: GRADLE_ROOT_MARKERS,
	},
	".kt": {
		serverKey: "kotlin",
		languageId: "kotlin",
		candidates: [["kotlin-lsp", "--stdio"], ["kotlin-language-server"]],
		rootMarkers: GRADLE_ROOT_MARKERS,
	},
	".kts": {
		serverKey: "kotlin",
		languageId: "kotlin",
		candidates: [["kotlin-lsp", "--stdio"], ["kotlin-language-server"]],
		rootMarkers: GRADLE_ROOT_MARKERS,
	},
	".gradle": {
		serverKey: "kotlin",
		languageId: "gradle",
		candidates: [["kotlin-language-server"]],
		rootMarkers: GRADLE_ROOT_MARKERS,
	},
	".cs": {
		serverKey: "csharp",
		languageId: "csharp",
		candidates: [["csharp-ls"], ["roslyn-language-server"], ["OmniSharp", "-lsp"]],
		rootMarkers: CSHARP_ROOT_MARKERS,
	},
	".csx": {
		serverKey: "csharp",
		languageId: "csharp",
		candidates: [["csharp-ls"], ["roslyn-language-server"], ["OmniSharp", "-lsp"]],
		rootMarkers: CSHARP_ROOT_MARKERS,
	},
	".cake": {
		serverKey: "csharp",
		languageId: "csharp",
		candidates: [["csharp-ls"], ["roslyn-language-server"], ["OmniSharp", "-lsp"]],
		rootMarkers: CSHARP_ROOT_MARKERS,
	},
	".scala": {
		serverKey: "scala",
		languageId: "scala",
		candidates: [["metals"]],
		rootMarkers: GRADLE_ROOT_MARKERS,
	},
	".dart": {
		serverKey: "dart",
		languageId: "dart",
		candidates: [["dart", "language-server", "--protocol=lsp"]],
		rootMarkers: ["pubspec.yaml"],
	},
	".lua": {
		serverKey: "lua",
		languageId: "lua",
		candidates: [["lua-language-server"]],
	},
	".sh": {
		serverKey: "bash",
		languageId: "shellscript",
		candidates: [["bash-language-server", "start"]],
	},
	".bash": {
		serverKey: "bash",
		languageId: "shellscript",
		candidates: [["bash-language-server", "start"]],
	},
	".zsh": {
		serverKey: "bash",
		languageId: "shellscript",
		candidates: [["bash-language-server", "start"]],
	},
	".ex": {
		serverKey: "elixir",
		languageId: "elixir",
		candidates: [["elixir-ls"]],
		rootMarkers: ["mix.exs"],
	},
	".exs": {
		serverKey: "elixir",
		languageId: "elixir",
		candidates: [["elixir-ls"]],
		rootMarkers: ["mix.exs"],
	},
	".zig": {
		serverKey: "zig",
		languageId: "zig",
		candidates: [["zls"]],
		rootMarkers: ["build.zig"],
	},
	".graphql": {
		serverKey: "graphql",
		languageId: "graphql",
		candidates: [["graphql-lsp", "server", "-m", "stream"]],
	},
	".gql": {
		serverKey: "graphql",
		languageId: "graphql",
		candidates: [["graphql-lsp", "server", "-m", "stream"]],
	},
	".prisma": {
		serverKey: "prisma",
		languageId: "prisma",
		candidates: [["prisma-language-server", "--stdio"]],
	},
	".razor": {
		serverKey: "csharp",
		languageId: "razor",
		candidates: [["csharp-ls"], ["roslyn-language-server"], ["OmniSharp", "-lsp"]],
		rootMarkers: CSHARP_ROOT_MARKERS,
	},
	".cshtml": {
		serverKey: "csharp",
		languageId: "razor",
		candidates: [["csharp-ls"], ["roslyn-language-server"], ["OmniSharp", "-lsp"]],
		rootMarkers: CSHARP_ROOT_MARKERS,
	},
	".csproj": {
		serverKey: "xml",
		languageId: "xml",
		candidates: [["lemminx"], ["vscode-html-language-server", "--stdio"]],
	},
	".props": {
		serverKey: "xml",
		languageId: "xml",
		candidates: [["lemminx"], ["vscode-html-language-server", "--stdio"]],
	},
	".targets": {
		serverKey: "xml",
		languageId: "xml",
		candidates: [["lemminx"], ["vscode-html-language-server", "--stdio"]],
	},
	".go": {
		serverKey: "go",
		languageId: "go",
		candidates: [["gopls"]],
		rootMarkers: GO_ROOT_MARKERS,
	},
	".c": {
		serverKey: "clangd",
		languageId: "c",
		candidates: [["clangd"]],
		rootMarkers: CLANG_ROOT_MARKERS,
	},
	".cpp": {
		serverKey: "clangd",
		languageId: "cpp",
		candidates: [["clangd"]],
		rootMarkers: CLANG_ROOT_MARKERS,
	},
	".cc": {
		serverKey: "clangd",
		languageId: "cpp",
		candidates: [["clangd"]],
		rootMarkers: CLANG_ROOT_MARKERS,
	},
	".h": {
		serverKey: "clangd",
		languageId: "c",
		candidates: [["clangd"]],
		rootMarkers: CLANG_ROOT_MARKERS,
	},
	".hpp": {
		serverKey: "clangd",
		languageId: "cpp",
		candidates: [["clangd"]],
		rootMarkers: CLANG_ROOT_MARKERS,
	},
	".hxx": {
		serverKey: "clangd",
		languageId: "cpp",
		candidates: [["clangd"]],
		rootMarkers: CLANG_ROOT_MARKERS,
	},
	".cxx": {
		serverKey: "clangd",
		languageId: "cpp",
		candidates: [["clangd"]],
		rootMarkers: CLANG_ROOT_MARKERS,
	},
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
		candidates: [
			["vscode-html-language-server", "--stdio"],
			["ngserver", "--stdio"],
		],
	},
	".blade.php": {
		serverKey: "php",
		languageId: "blade",
		candidates: [
			["intelephense", "--stdio"],
			["vscode-html-language-server", "--stdio"],
		],
	},
	".vue": {
		serverKey: "vue",
		languageId: "vue",
		candidates: [["vue-language-server", "--stdio"]],
	},
	".svelte": {
		serverKey: "svelte",
		languageId: "svelte",
		candidates: [["svelteserver", "--stdio"]],
	},
	".astro": {
		serverKey: "astro",
		languageId: "astro",
		candidates: [["astro-ls", "--stdio"]],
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
	".less": {
		serverKey: "css",
		languageId: "less",
		candidates: [["vscode-css-language-server", "--stdio"]],
	},
	".json": {
		serverKey: "json",
		languageId: "json",
		candidates: [["vscode-json-language-server", "--stdio"]],
	},
	".jsonc": {
		serverKey: "json",
		languageId: "json",
		candidates: [["vscode-json-language-server", "--stdio"]],
	},
	".yaml": {
		serverKey: "yaml",
		languageId: "yaml",
		candidates: [["yaml-language-server", "--stdio"]],
	},
	".yml": {
		serverKey: "yaml",
		languageId: "yaml",
		candidates: [["yaml-language-server", "--stdio"]],
	},
	".toml": {
		serverKey: "toml",
		languageId: "toml",
		candidates: [["taplo", "lsp", "stdio"]],
	},
	".sql": {
		serverKey: "sql",
		languageId: "sql",
		candidates: [["sqls"]],
	},
	".xml": {
		serverKey: "xml",
		languageId: "xml",
		candidates: [["lemminx"], ["vscode-html-language-server", "--stdio"]],
	},
	".php": {
		serverKey: "php",
		languageId: "php",
		candidates: [
			["intelephense", "--stdio"],
			["phpactor", "language-server"],
		],
		rootMarkers: PHP_ROOT_MARKERS,
	},
	".php4": {
		serverKey: "php",
		languageId: "php",
		candidates: [
			["intelephense", "--stdio"],
			["phpactor", "language-server"],
		],
		rootMarkers: PHP_ROOT_MARKERS,
	},
	".php5": {
		serverKey: "php",
		languageId: "php",
		candidates: [
			["intelephense", "--stdio"],
			["phpactor", "language-server"],
		],
		rootMarkers: PHP_ROOT_MARKERS,
	},
};

function resolveLanguageSpec(filePath: string): LspSpec | undefined {
	const lower = filePath.toLowerCase();
	if (lower.endsWith(".blade.php")) return LANGUAGE_SPECS[".blade.php"];
	return LANGUAGE_SPECS[extname(lower)];
}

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
		const resolved = resolveLspBinary(bin);
		if (resolved) return [resolved, ...candidate.slice(1)];
	}
	return null;
}

const JAVA_HOME_CANDIDATES = [
	"/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home",
	"/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
	"/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home",
	"/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home",
	"/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
] as const;

const BROKEN_CLASSPATH_NOISE_CODES = new Set([
	"UNRESOLVED_REFERENCE",
	"UNRESOLVED_REFERENCE_WRONG_RECEIVER",
	"UNREACHABLE_CODE",
	"OVERLOAD_RESOLUTION_AMBIGUITY",
	"NONE_APPLICABLE",
	"TYPE_MISMATCH",
	"VARIABLE_EXPECTED",
	"NO_VALUE_FOR_PARAMETER",
	"TOO_MANY_ARGUMENTS",
	"INVISIBLE_MEMBER",
	"CANT_INFER_TYPE_PARAMETER",
]);

export function sanitizeLspDiagnostics(diagnostics: EditorDiagnostic[]): EditorDiagnostic[] {
	if (diagnostics.length === 0) return diagnostics;
	const unresolvedCount = diagnostics.filter((d) => d.code === "UNRESOLVED_REFERENCE").length;
	const hasCascadingErrorType = diagnostics.some(
		(d) =>
			d.code === "UNREACHABLE_CODE" ||
			d.message.includes("[Error type:") ||
			d.message.includes("cannot be resolved to a type"),
	);
	const isBrokenClasspath = unresolvedCount >= 3 || (unresolvedCount >= 1 && hasCascadingErrorType);
	if (!isBrokenClasspath) return diagnostics;

	return diagnostics.filter((d) => {
		const isJvmDiag =
			d.source === "kotlin" ||
			d.source === "java" ||
			(d.code !== undefined && BROKEN_CLASSPATH_NOISE_CODES.has(d.code));
		if (!isJvmDiag) return true;
		if (d.code === "SYNTAX") return true;
		if (d.code && BROKEN_CLASSPATH_NOISE_CODES.has(d.code)) return false;
		if (d.message.includes("[Error type:")) return false;
		return true;
	});
}

function readLocalPropertiesSdkDir(projectRoot: string): string | null {
	const propsPath = join(projectRoot, "local.properties");
	if (!existsSync(propsPath)) return null;
	try {
		const content = readFileSync(propsPath, "utf8");
		for (const line of content.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (trimmed.startsWith("#") || !trimmed.startsWith("sdk.dir=")) continue;
			const raw = trimmed
				.slice("sdk.dir=".length)
				.trim()
				.replace(/\\:/g, ":")
				.replace(/\\\\/g, "\\");
			if (raw && existsSync(raw)) return raw;
		}
	} catch {}
	return null;
}

function buildLspEnv(
	projectRoot: string,
	workspaceRoot: string,
): Record<string, string | undefined> {
	const env: Record<string, string | undefined> = { ...process.env };
	const home = homedir();

	if (!env.JAVA_HOME) {
		for (const candidate of JAVA_HOME_CANDIDATES) {
			if (existsSync(candidate)) {
				env.JAVA_HOME = candidate;
				break;
			}
		}
	}

	if (!env.ANDROID_HOME || !env.ANDROID_SDK_ROOT) {
		const androidCandidates = [
			readLocalPropertiesSdkDir(projectRoot),
			join(home, "Library", "Android", "sdk"),
			join(home, "Android", "Sdk"),
			"/opt/homebrew/share/android-commandlinetools",
		];
		for (const candidate of androidCandidates) {
			if (candidate && existsSync(candidate)) {
				if (!env.ANDROID_HOME) env.ANDROID_HOME = candidate;
				if (!env.ANDROID_SDK_ROOT) env.ANDROID_SDK_ROOT = candidate;
				break;
			}
		}
	}

	if (!env.GOPATH && existsSync(join(home, "go"))) {
		env.GOPATH = join(home, "go");
	}
	if (!env.CARGO_HOME && existsSync(join(home, ".cargo"))) {
		env.CARGO_HOME = join(home, ".cargo");
	}
	if (!env.RUSTUP_HOME && existsSync(join(home, ".rustup"))) {
		env.RUSTUP_HOME = join(home, ".rustup");
	}

	const venvDirs = [".venv", "venv", ".conda", "env"];
	const roots = projectRoot === workspaceRoot ? [projectRoot] : [projectRoot, workspaceRoot];
	for (const root of roots) {
		let found = false;
		for (const venvName of venvDirs) {
			const venvPath = join(root, venvName);
			const venvBin = join(venvPath, "bin");
			if (existsSync(join(venvBin, "python")) || existsSync(join(venvBin, "python3"))) {
				if (!env.VIRTUAL_ENV) env.VIRTUAL_ENV = venvPath;
				env.PATH = env.PATH ? `${venvBin}:${env.PATH}` : venvBin;
				found = true;
				break;
			}
		}
		if (found) break;
	}

	return env;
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
	private readonly diagnosticsByUri = new Map<string, EditorDiagnostic[]>();
	private readonly diagnosticsReceivedUris = new Set<string>();
	private readonly diagnosticWaiters = new Map<string, Set<() => void>>();
	private readonly docContent = new Map<string, { languageId: string; text: string }>();
	private nextId = 1;
	private buffer = Buffer.alloc(0);
	private ready = false;
	private readyPromise: Promise<void> | null = null;
	private idleTimer: ReturnType<typeof setTimeout> | null = null;
	private closed = false;
	private readonly rootUri: string;
	private readonly workspaceRoot: string;
	private readonly sandbox: LspSandboxContext | undefined;
	private readonly onDispose: () => void;

	constructor(
		cmd: string[],
		rootUri: string,
		workspaceRoot: string,
		sandbox: LspSandboxContext | undefined,
		onDispose: () => void,
	) {
		this.rootUri = rootUri;
		this.workspaceRoot = workspaceRoot;
		this.sandbox = sandbox;
		this.onDispose = onDispose;
		const cwd = new URL(rootUri).pathname;
		this.proc = Bun.spawn(lspSpawnCommand(cmd, rootUri, sandbox), {
			cwd,
			...(sandbox ? {} : { env: buildLspEnv(cwd, workspaceRoot) }),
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
				params?: unknown;
			};
			if (
				msg.method === "textDocument/publishDiagnostics" &&
				msg.params &&
				typeof msg.params === "object"
			) {
				this.handlePublishDiagnostics(msg.params as { uri?: unknown; diagnostics?: unknown[] });
				return;
			}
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

	private handlePublishDiagnostics(params: { uri?: unknown; diagnostics?: unknown[] }): void {
		if (typeof params.uri !== "string" || !Array.isArray(params.diagnostics)) return;
		const items: EditorDiagnostic[] = [];
		for (const raw of params.diagnostics) {
			if (!raw || typeof raw !== "object") continue;
			const diag = raw as {
				range?: {
					start?: { line?: number; character?: number };
					end?: { line?: number; character?: number };
				};
				message?: unknown;
				severity?: number;
				source?: unknown;
				code?: unknown;
			};
			if (typeof diag.message !== "string") continue;
			const startLine = Math.max(1, (diag.range?.start?.line ?? 0) + 1);
			const startColumn = Math.max(1, (diag.range?.start?.character ?? 0) + 1);
			const endLine = Math.max(startLine, (diag.range?.end?.line ?? 0) + 1);
			const endColumn = Math.max(
				startLine === endLine ? startColumn + 1 : 1,
				(diag.range?.end?.character ?? 0) + 1,
			);
			const severity: EditorDiagnostic["severity"] =
				diag.severity === 2
					? "warning"
					: diag.severity === 3
						? "info"
						: diag.severity === 4
							? "hint"
							: "error";
			items.push({
				startLine,
				startColumn,
				endLine,
				endColumn,
				message: diag.message,
				severity,
				...(typeof diag.source === "string" ? { source: diag.source } : {}),
				...(typeof diag.code === "string" || typeof diag.code === "number"
					? { code: String(diag.code) }
					: {}),
			});
		}
		const sanitized = sanitizeLspDiagnostics(items);
		this.diagnosticsByUri.set(params.uri, sanitized);
		this.diagnosticsReceivedUris.add(params.uri);
		const waiters = this.diagnosticWaiters.get(params.uri);
		if (waiters) {
			this.diagnosticWaiters.delete(params.uri);
			for (const wake of waiters) wake();
		}
		if (diagnosticsPublisher && params.uri.startsWith("file://")) {
			const publisher = diagnosticsPublisher;
			const uri = params.uri;
			try {
				const abs = fileURLToPath(uri);
				const rel = relative(this.workspaceRoot, abs).replace(/\\/g, "/");
				if (rel && !rel.startsWith("..")) {
					const doc = this.docContent.get(uri);
					if (doc) {
						void mergeWithTreeSitterSyntax(doc.languageId, doc.text, sanitized)
							.then((merged) => {
								if (this.closed || this.diagnosticsByUri.get(uri) !== sanitized) {
									return;
								}
								publisher({
									workspaceRoot: this.workspaceRoot,
									path: rel,
									diagnostics: merged,
								});
							})
							.catch(() => {});
					} else {
						publisher({
							workspaceRoot: this.workspaceRoot,
							path: rel,
							diagnostics: sanitized,
						});
					}
				}
			} catch {}
		}
	}

	getCachedDiagnostics(uri: string): EditorDiagnostic[] | undefined {
		return this.diagnosticsByUri.get(uri);
	}

	hasPublishedDiagnostics(uri: string): boolean {
		return this.diagnosticsReceivedUris.has(uri);
	}

	async waitForDiagnostics(uri: string, timeoutMs: number): Promise<EditorDiagnostic[]> {
		return new Promise((resolve) => {
			let settled = false;
			const finish = () => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				const waiters = this.diagnosticWaiters.get(uri);
				if (waiters) {
					waiters.delete(finish);
					if (waiters.size === 0) this.diagnosticWaiters.delete(uri);
				}
				resolve(this.diagnosticsByUri.get(uri) ?? []);
			};
			const timer = setTimeout(finish, timeoutMs);
			let waiters = this.diagnosticWaiters.get(uri);
			if (!waiters) {
				waiters = new Set();
				this.diagnosticWaiters.set(uri, waiters);
			}
			waiters.add(finish);
		});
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
			this.ready = true;
		})().catch((error: unknown) => {
			this.ready = false;
			this.readyPromise = null;
			throw error;
		});
		return this.readyPromise;
	}

	isReady(): boolean {
		return this.ready && !this.closed;
	}

	syncDocument(uri: string, languageId: string, text: string): void {
		this.docContent.set(uri, { languageId, text });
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
		this.docContent.clear();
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

function resolveProjectRoot(
	workspaceRoot: string,
	filePath: string,
	markers?: readonly string[],
): string {
	if (!markers || markers.length === 0) return workspaceRoot;
	const rootNorm = resolve(workspaceRoot);
	const absFile = resolve(rootNorm, filePath);
	const startDir = dirname(absFile);
	if (startDir !== rootNorm && !startDir.startsWith(`${rootNorm}/`)) {
		return workspaceRoot;
	}
	for (const marker of markers) {
		let dir = startDir;
		while (true) {
			if (existsSync(join(dir, marker))) {
				return dir;
			}
			if (dir === rootNorm) break;
			const parent = dirname(dir);
			if (parent === dir) break;
			dir = parent;
		}
	}
	return workspaceRoot;
}

function getOrStartLsp(
	workspaceRoot: string,
	projectRoot: string,
	spec: LspSpec,
	sandbox: LspSandboxContext | undefined,
): LspProcess | null {
	const key = `${projectRoot}::${spec.serverKey}::${sandbox?.container ?? "host"}`;
	const existing = processes.get(key);
	if (existing) {
		touchProcess(key);
		return existing;
	}
	const cmd = resolveCommand(projectRoot, spec, sandbox);
	if (!cmd) return null;
	evictOldest();
	const rootUri = pathToFileURL(projectRoot).toString();
	const proc = new LspProcess(cmd, rootUri, workspaceRoot, sandbox, () => {
		if (processes.get(key) === proc) {
			processes.delete(key);
			startedAt.delete(key);
		}
	});
	processes.set(key, proc);
	touchProcess(key);
	return proc;
}

async function withDocument(
	input: NavigationInput,
	run: (proc: LspProcess, uri: string, spec: LspSpec) => Promise<unknown>,
): Promise<unknown> {
	const spec = resolveLanguageSpec(input.path);
	if (!spec) return null;
	const projectRoot = resolveProjectRoot(input.workspaceRoot, input.path, spec.rootMarkers);
	const proc = getOrStartLsp(input.workspaceRoot, projectRoot, spec, input.sandbox);
	if (!proc) return null;
	await proc.ensureReady();
	const fileUri = pathToFileURL(join(input.workspaceRoot, input.path)).toString();
	proc.syncDocument(fileUri, spec.languageId, input.text);
	return run(proc, fileUri, spec);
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
	const spec = resolveLanguageSpec(input.path);
	const languageId = spec?.languageId ?? "plaintext";

	const fallbackPromise = fallbackCompletions({
		workspaceRoot: input.workspaceRoot,
		languageId,
		path: input.path,
		text: input.text,
		line: input.line,
		character: input.character,
	});

	let lspItems: EditorCompletionItem[] = [];
	if (spec) {
		const projectRoot = resolveProjectRoot(input.workspaceRoot, input.path, spec.rootMarkers);
		const proc = getOrStartLsp(input.workspaceRoot, projectRoot, spec, input.sandbox);
		if (proc) {
			const fileUri = pathToFileURL(join(input.workspaceRoot, input.path)).toString();
			if (proc.isReady()) {
				try {
					proc.syncDocument(fileUri, spec.languageId, input.text);
					lspItems = await proc.complete(
						fileUri,
						input.line,
						input.character,
						input.triggerCharacter,
					);
				} catch {}
			} else {
				// Never block completion UI on cold LSP startup (can take 10–45s on .NET/JVM/Rust)
				void proc
					.ensureReady()
					.then(() => proc.syncDocument(fileUri, spec.languageId, input.text))
					.catch(() => {});
			}
		}
	}

	const fallbackItems = await fallbackPromise;
	if (lspItems.length === 0) return fallbackItems;
	const seen = new Set<string>();
	const merged: EditorCompletionItem[] = [];
	for (const item of lspItems) {
		if (seen.has(item.label)) continue;
		seen.add(item.label);
		merged.push({
			...item,
			sortText: `0_${item.sortText ?? item.label.toLowerCase()}`,
		});
		if (merged.length >= MAX_COMPLETION_ITEMS) return merged;
	}
	for (const item of fallbackItems) {
		if (merged.length >= MAX_COMPLETION_ITEMS) break;
		if (seen.has(item.label)) continue;
		seen.add(item.label);
		merged.push({
			...item,
			sortText: `1_${item.sortText ?? item.label.toLowerCase()}`,
		});
	}
	return merged;
}

async function mergeWithTreeSitterSyntax(
	languageId: string,
	text: string,
	lspDiags: EditorDiagnostic[],
): Promise<EditorDiagnostic[]> {
	const tsDiags = await treeSitterDiagnostics(languageId, text);
	if (!tsDiags || tsDiags.length === 0) return lspDiags;
	const existingLines = new Set(lspDiags.map((d) => d.startLine));
	const merged = [...lspDiags];
	for (const d of tsDiags) {
		if (!existingLines.has(d.startLine)) {
			merged.push(d);
		}
	}
	return merged;
}

async function mergeWithSemanticDiagnostics(
	syntaxDiags: EditorDiagnostic[],
	input: { workspaceRoot: string; path: string; text: string },
): Promise<EditorDiagnostic[]> {
	try {
		const semanticDiags = await semanticFallbackDiagnostics(input);
		if (semanticDiags.length === 0) return syntaxDiags;
		const syntaxLines = new Set(syntaxDiags.map((d) => d.startLine));
		const merged = [...syntaxDiags];
		for (const d of semanticDiags) {
			if (!syntaxLines.has(d.startLine)) merged.push(d);
		}
		return merged;
	} catch {
		return syntaxDiags;
	}
}

export async function diagnoseEditorCode(input: {
	workspaceRoot: string;
	path: string;
	text: string;
	sandbox?: LspSandboxContext;
}): Promise<EditorDiagnostic[]> {
	const spec = resolveLanguageSpec(input.path);
	const languageId = spec?.languageId ?? "plaintext";

	if (spec) {
		const projectRoot = resolveProjectRoot(input.workspaceRoot, input.path, spec.rootMarkers);
		const proc = getOrStartLsp(input.workspaceRoot, projectRoot, spec, input.sandbox);
		if (proc) {
			const fileUri = pathToFileURL(join(input.workspaceRoot, input.path)).toString();
			if (proc.isReady()) {
				try {
					proc.syncDocument(fileUri, spec.languageId, input.text);
					const lspDiags = await proc.waitForDiagnostics(fileUri, 1200);
					if (proc.hasPublishedDiagnostics(fileUri)) {
						return mergeWithTreeSitterSyntax(languageId, input.text, lspDiags);
					}
					const cached = proc.getCachedDiagnostics(fileUri);
					if (cached) {
						return mergeWithTreeSitterSyntax(languageId, input.text, cached);
					}
				} catch {}
			} else {
				void proc
					.ensureReady()
					.then(() => proc.syncDocument(fileUri, spec.languageId, input.text))
					.catch(() => {});
			}
		}
	}

	const tsDiags = await treeSitterDiagnostics(languageId, input.text);
	if (tsDiags !== null) {
		if (
			tsDiags.length === 0 &&
			(languageId === "html" ||
				languageId === "blade" ||
				languageId === "vue" ||
				languageId === "svelte" ||
				languageId === "xml")
		) {
			return fallbackDiagnostics(languageId, input.text);
		}
		return mergeWithSemanticDiagnostics(tsDiags, input);
	}
	return mergeWithSemanticDiagnostics(fallbackDiagnostics(languageId, input.text), input);
}

export async function findEditorDefinition(input: NavigationInput): Promise<IdeLocations> {
	const symbol = indexedSymbol(input);
	if (!symbol) return { locations: [], source: "index" };
	const spec = resolveLanguageSpec(input.path);
	const languageId = spec?.languageId ?? "plaintext";
	return navigate("textDocument/definition", input, async () => {
		const smart = await resolveSymbolDefinition({
			workspaceRoot: input.workspaceRoot,
			languageId,
			path: input.path,
			text: input.text,
			line: input.line - 1,
			character: input.column - 1,
		});
		if (smart.length > 0) return smart;
		return findWorkspaceDefinition(input.workspaceRoot, symbol, input.path);
	});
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
	const spec = resolveLanguageSpec(input.path);
	const languageId = spec?.languageId ?? "plaintext";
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
	const rich = await resolveSymbolHover({
		workspaceRoot: input.workspaceRoot,
		languageId,
		path: input.path,
		text: input.text,
		line: input.line - 1,
		character: input.column - 1,
	});
	if (rich) return rich;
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
