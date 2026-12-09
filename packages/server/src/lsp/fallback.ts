import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { EditorCompletionItem } from "@thinkrail/contracts";

// LSP CompletionItemKind numeric constants
const KIND = {
	Method: 2,
	Function: 3,
	Field: 5,
	Variable: 6,
	Class: 7,
	Interface: 8,
	Module: 9,
	Property: 10,
	Keyword: 14,
	Snippet: 15,
	Struct: 22,
} as const;

interface ManifestCacheEntry {
	at: number;
	libsByLang: Map<string, string[]>;
}

const MANIFEST_TTL_MS = 15_000;
const manifestCache = new Map<string, ManifestCacheEntry>();

const LANGUAGE_DEFAULTS: Record<
	string,
	readonly { label: string; kind: number; detail?: string }[]
> = {
	rust: [
		{ label: "fn", kind: KIND.Keyword, detail: "Rust function" },
		{ label: "pub", kind: KIND.Keyword },
		{ label: "struct", kind: KIND.Keyword },
		{ label: "enum", kind: KIND.Keyword },
		{ label: "impl", kind: KIND.Keyword },
		{ label: "trait", kind: KIND.Keyword },
		{ label: "match", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "let mut", kind: KIND.Snippet, detail: "Mutable binding" },
		{ label: "println!", kind: KIND.Function, detail: "std::println!" },
		{ label: "format!", kind: KIND.Function, detail: "std::format!" },
		{ label: "vec!", kind: KIND.Function, detail: "std::vec!" },
		{ label: "Result", kind: KIND.Struct, detail: "std::result::Result<T, E>" },
		{ label: "Option", kind: KIND.Struct, detail: "std::option::Option<T>" },
		{ label: "Vec", kind: KIND.Struct, detail: "std::vec::Vec<T>" },
		{ label: "String", kind: KIND.Struct, detail: "std::string::String" },
		{ label: "HashMap", kind: KIND.Struct, detail: "std::collections::HashMap<K, V>" },
		{ label: "Arc", kind: KIND.Struct, detail: "std::sync::Arc<T>" },
		{ label: "Mutex", kind: KIND.Struct, detail: "std::sync::Mutex<T>" },
	],
	python: [
		{ label: "def", kind: KIND.Keyword },
		{ label: "async def", kind: KIND.Snippet },
		{ label: "class", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "from", kind: KIND.Keyword },
		{ label: "return", kind: KIND.Keyword },
		{ label: "print", kind: KIND.Function, detail: "builtins.print" },
		{ label: "len", kind: KIND.Function, detail: "builtins.len" },
		{ label: "isinstance", kind: KIND.Function, detail: "builtins.isinstance" },
		{ label: "enumerate", kind: KIND.Function, detail: "builtins.enumerate" },
		{ label: "dataclass", kind: KIND.Function, detail: "dataclasses.dataclass" },
		{ label: "Optional", kind: KIND.Interface, detail: "typing.Optional" },
		{ label: "Dict", kind: KIND.Interface, detail: "typing.Dict" },
		{ label: "List", kind: KIND.Interface, detail: "typing.List" },
		{ label: "Path", kind: KIND.Class, detail: "pathlib.Path" },
	],
	java: [
		{ label: "public", kind: KIND.Keyword },
		{ label: "private", kind: KIND.Keyword },
		{ label: "class", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "record", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "return", kind: KIND.Keyword },
		{ label: "System.out.println", kind: KIND.Method, detail: "java.io.PrintStream" },
		{ label: "List", kind: KIND.Interface, detail: "java.util.List" },
		{ label: "ArrayList", kind: KIND.Class, detail: "java.util.ArrayList" },
		{ label: "Map", kind: KIND.Interface, detail: "java.util.Map" },
		{ label: "HashMap", kind: KIND.Class, detail: "java.util.HashMap" },
		{ label: "Optional", kind: KIND.Class, detail: "java.util.Optional" },
		{
			label: "CompletableFuture",
			kind: KIND.Class,
			detail: "java.util.concurrent.CompletableFuture",
		},
		{ label: "Override", kind: KIND.Interface, detail: "@Override" },
	],
	csharp: [
		{ label: "namespace", kind: KIND.Keyword },
		{ label: "public", kind: KIND.Keyword },
		{ label: "private", kind: KIND.Keyword },
		{ label: "class", kind: KIND.Keyword },
		{ label: "record", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "using", kind: KIND.Keyword },
		{ label: "Console.WriteLine", kind: KIND.Method, detail: "System.Console" },
		{ label: "Task", kind: KIND.Class, detail: "System.Threading.Tasks.Task" },
		{ label: "List", kind: KIND.Class, detail: "System.Collections.Generic.List<T>" },
		{
			label: "Dictionary",
			kind: KIND.Class,
			detail: "System.Collections.Generic.Dictionary<K, V>",
		},
		{
			label: "IEnumerable",
			kind: KIND.Interface,
			detail: "System.Collections.Generic.IEnumerable<T>",
		},
		{ label: "CancellationToken", kind: KIND.Struct, detail: "System.Threading.CancellationToken" },
	],
	go: [
		{ label: "func", kind: KIND.Keyword },
		{ label: "type", kind: KIND.Keyword },
		{ label: "struct", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "return", kind: KIND.Keyword },
		{ label: "defer", kind: KIND.Keyword },
		{ label: "context.Context", kind: KIND.Interface, detail: "context" },
		{ label: "fmt.Println", kind: KIND.Function, detail: "fmt" },
		{ label: "fmt.Errorf", kind: KIND.Function, detail: "fmt" },
		{ label: "errors.New", kind: KIND.Function, detail: "errors" },
	],
	typescript: [
		{ label: "export", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "interface", kind: KIND.Keyword },
		{ label: "type", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "Promise", kind: KIND.Class, detail: "ES2022" },
		{ label: "Record", kind: KIND.Interface, detail: "TypeScript utility" },
		{ label: "Partial", kind: KIND.Interface, detail: "TypeScript utility" },
	],
	javascript: [
		{ label: "export", kind: KIND.Keyword },
		{ label: "import", kind: KIND.Keyword },
		{ label: "async", kind: KIND.Keyword },
		{ label: "await", kind: KIND.Keyword },
		{ label: "Promise", kind: KIND.Class, detail: "ES2022" },
		{ label: "console.log", kind: KIND.Method, detail: "Console" },
	],
	html: [
		{ label: "div", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "section", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "button", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "input", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "form", kind: KIND.Keyword, detail: "HTML element" },
		{ label: "script", kind: KIND.Keyword, detail: "HTML element" },
	],
	css: [
		{ label: "display", kind: KIND.Property, detail: "CSS property" },
		{ label: "flex-direction", kind: KIND.Property, detail: "CSS property" },
		{ label: "grid-template-columns", kind: KIND.Property, detail: "CSS property" },
		{ label: "align-items", kind: KIND.Property, detail: "CSS property" },
		{ label: "justify-content", kind: KIND.Property, detail: "CSS property" },
		{ label: "gap", kind: KIND.Property, detail: "CSS property" },
	],
};

async function readIfExists(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return null;
	}
}

function parseCargoDeps(toml: string): string[] {
	const deps: string[] = [];
	let inDeps = false;
	for (const rawLine of toml.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line.startsWith("[")) {
			inDeps = /^\[(dependencies|dev-dependencies|build-dependencies)\]/i.test(line);
			continue;
		}
		if (!inDeps || line.startsWith("#") || !line) continue;
		const match = /^([A-Za-z0-9_-]+)\s*=/.exec(line);
		if (match?.[1]) deps.push(match[1].replace(/-/g, "_"));
	}
	return deps;
}

function parsePythonDeps(content: string): string[] {
	const deps: string[] = [];
	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#") || line.startsWith("[")) continue;
		const match = /^["']?([A-Za-z0-9_.-]+)(?:\s*[>=<~!]|["']|$)/.exec(line);
		if (match?.[1]) deps.push(match[1].replace(/-/g, "_"));
	}
	return deps;
}

function parseGoModDeps(content: string): string[] {
	const deps: string[] = [];
	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		const match = /^([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+v/i.exec(line);
		if (match?.[1]) deps.push(match[1]);
	}
	return deps;
}

function parseXmlTagValues(content: string, regex: RegExp): string[] {
	const out: string[] = [];
	for (const match of content.matchAll(regex)) {
		if (match[1]) out.push(match[1].trim());
	}
	return out;
}

async function readWorkspaceLibraries(workspaceRoot: string): Promise<Map<string, string[]>> {
	const cached = manifestCache.get(workspaceRoot);
	if (cached && Date.now() - cached.at < MANIFEST_TTL_MS) {
		return cached.libsByLang;
	}
	const libsByLang = new Map<string, string[]>();

	const [pkgRaw, cargoRaw, pyprojectRaw, reqRaw, goModRaw, pomRaw, entries] = await Promise.all([
		readIfExists(join(workspaceRoot, "package.json")),
		readIfExists(join(workspaceRoot, "Cargo.toml")),
		readIfExists(join(workspaceRoot, "pyproject.toml")),
		readIfExists(join(workspaceRoot, "requirements.txt")),
		readIfExists(join(workspaceRoot, "go.mod")),
		readIfExists(join(workspaceRoot, "pom.xml")),
		readdir(workspaceRoot).catch(() => [] as string[]),
	]);

	if (pkgRaw) {
		try {
			const pkg = JSON.parse(pkgRaw) as {
				dependencies?: Record<string, string>;
				devDependencies?: Record<string, string>;
			};
			const jsDeps = [
				...Object.keys(pkg.dependencies ?? {}),
				...Object.keys(pkg.devDependencies ?? {}),
			];
			libsByLang.set("typescript", jsDeps);
			libsByLang.set("javascript", jsDeps);
		} catch {}
	}
	if (cargoRaw) libsByLang.set("rust", parseCargoDeps(cargoRaw));
	const pyDeps = [
		...(pyprojectRaw ? parsePythonDeps(pyprojectRaw) : []),
		...(reqRaw ? parsePythonDeps(reqRaw) : []),
	];
	if (pyDeps.length > 0) libsByLang.set("python", [...new Set(pyDeps)]);
	if (goModRaw) libsByLang.set("go", parseGoModDeps(goModRaw));
	if (pomRaw) {
		libsByLang.set("java", parseXmlTagValues(pomRaw, /<artifactId>([^<]+)<\/artifactId>/g));
	}
	for (const name of entries) {
		if (extname(name).toLowerCase() === ".csproj") {
			const csproj = await readIfExists(join(workspaceRoot, name));
			if (csproj) {
				const pkgs = parseXmlTagValues(csproj, /<PackageReference\s+Include="([^"]+)"/g);
				libsByLang.set("csharp", pkgs);
			}
		}
	}

	manifestCache.set(workspaceRoot, { at: Date.now(), libsByLang });
	return libsByLang;
}

function extractDocumentSymbols(text: string): EditorCompletionItem[] {
	const seen = new Set<string>();
	const items: EditorCompletionItem[] = [];
	const push = (label: string, kind: number, detail: string) => {
		if (!label || label.length < 2 || seen.has(label)) return;
		seen.add(label);
		items.push({ label, kind, detail });
	};

	const patterns: { regex: RegExp; kind: number; detail: string }[] = [
		{
			regex: /\b(?:export\s+)?(?:async\s+)?(?:function|fn|def|func)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
			kind: KIND.Function,
			detail: "Current file",
		},
		{
			regex: /\b(?:class|struct|enum|interface|trait|record|type)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
			kind: KIND.Class,
			detail: "Current file",
		},
		{
			regex: /\b(?:const|let|var|val|static)\s+(?:mut\s+)?([A-Za-z_][A-Za-z0-9_]*)/g,
			kind: KIND.Variable,
			detail: "Current file",
		},
		{
			regex: /\b(?:import|use|from|using)\s+([A-Za-z_][A-Za-z0-9_.:/]*)/g,
			kind: KIND.Module,
			detail: "Import",
		},
	];

	for (const { regex, kind, detail } of patterns) {
		for (const match of text.matchAll(regex)) {
			if (match[1]) push(match[1], kind, detail);
		}
	}
	return items;
}

function prefixAtCursor(text: string, line: number, character: number): string {
	const lines = text.split(/\r?\n/);
	const lineText = lines[line] ?? "";
	const before = lineText.slice(0, Math.max(0, character));
	const match = /([A-Za-z0-9_@./:-]+)$/.exec(before);
	return (match?.[1] ?? "").toLowerCase();
}

export async function fallbackCompletions(input: {
	workspaceRoot: string;
	languageId: string;
	text: string;
	line: number;
	character: number;
}): Promise<EditorCompletionItem[]> {
	const libsByLang = await readWorkspaceLibraries(input.workspaceRoot);
	const libs = libsByLang.get(input.languageId) ?? [];
	const defaults = LANGUAGE_DEFAULTS[input.languageId] ?? [];
	const docSymbols = extractDocumentSymbols(input.text);
	const prefix = prefixAtCursor(input.text, input.line, input.character);

	const merged: EditorCompletionItem[] = [
		...docSymbols,
		...libs.map((lib) => ({
			label: lib,
			kind: KIND.Module,
			detail: "Workspace dependency",
		})),
		...defaults.map((item) => ({
			label: item.label,
			kind: item.kind,
			...(item.detail ? { detail: item.detail } : {}),
		})),
	];

	const deduped = new Map<string, EditorCompletionItem>();
	for (const item of merged) {
		if (deduped.has(item.label)) continue;
		if (prefix && !item.label.toLowerCase().includes(prefix)) continue;
		deduped.set(item.label, item);
		if (deduped.size >= 60) break;
	}
	return [...deduped.values()];
}
