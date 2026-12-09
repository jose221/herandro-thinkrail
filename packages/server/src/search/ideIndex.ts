import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import type { IdeLocation, IdeReferenceItem, IdeSymbolItem } from "@thinkrail/contracts";
import { gitAsync } from "../git";

interface IndexedFile {
	mtimeMs: number;
	symbols: IdeSymbolItem[];
}

interface WorkspaceIndex {
	files: string[];
	byPath: Map<string, IndexedFile>;
}

const SKIP_DIRS = new Set([
	".git",
	"node_modules",
	"target",
	"dist",
	"build",
	".next",
	".venv",
	"venv",
	"__pycache__",
	"bin",
	"obj",
]);

const SOURCE_EXTS = new Set([
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".go",
	".py",
	".rs",
	".java",
	".cs",
	".php",
	".rb",
	".kt",
	".kts",
	".swift",
	".dart",
	".lua",
	".c",
	".h",
	".cpp",
	".cc",
	".hpp",
	".css",
	".scss",
	".less",
	".html",
	".vue",
	".svelte",
]);

const STYLE_EXTS = new Set([".css", ".scss", ".less"]);
const MARKUP_EXTS = new Set([".html", ".vue", ".svelte"]);
const JS_EXTS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const RESOLVE_EXTS = [".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const MAX_INDEXED_FILES = 4000;
const MAX_FILE_BYTES = 256 * 1024;

const RE_TS =
	/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:declare\s+)?(async\s+function|function|class|interface|type|enum|const)\s+([A-Za-z_$][\w$]*)/;
const RE_GO = /^(func(?:\s*\([^)]+\))?|type|const|var)\s+([A-Za-z_]\w*)/;
const RE_PY = /^\s*(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/;
const RE_RS =
	/^\s*(?:pub(?:\([^)]+\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|type|const|mod|impl)\s+([A-Za-z_]\w*)/;
const RE_JAVA_CS =
	/^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|async|override)\s+)*(class|interface|enum|record|struct)\s+([A-Za-z_]\w*)/;
const RE_JAVA_METHOD =
	/^\s*(?:(?:public|private|protected|internal|static|final|abstract|async|override)\s+)+(?:[\w<>[\], ?]+)\s+([A-Za-z_]\w*)\s*\(/;
const RE_KT =
	/^\s*(?:(?:public|private|protected|internal|open|abstract|sealed|data|enum|inner|override|suspend|inline|operator)\s+)*(fun|class|interface|object|typealias|val|var)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/;
const RE_SWIFT =
	/^\s*(?:(?:public|private|fileprivate|internal|open|final|static)\s+)*(func|class|struct|enum|protocol|extension|typealias)\s+([A-Za-z_]\w*)/;
const RE_RUBY = /^\s*(def|class|module)\s+([A-Za-z_][\w?!]*)/;
const RE_PHP =
	/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*(function|class|interface|trait|enum)\s+([A-Za-z_]\w*)/;
const RE_C_FAMILY =
	/^\s*(?:template\s*<[^>]*>\s*)?(?:(?:static|inline|extern|virtual|constexpr|unsigned|signed|const)\s+)*(class|struct|enum|namespace|union)\s+([A-Za-z_]\w*)/;
const RE_STYLE = /^[\s&]*([.#])([A-Za-z_][\w-]*)\b/;
const RE_MARKUP_DECL = /^\s*<([a-zA-Z][\w-]*)[\s>]/;

const workspaceCache = new Map<string, WorkspaceIndex>();

function normalizeKind(raw: string): string {
	const r = raw.toLowerCase();
	if (r.includes("class")) return "class";
	if (r.includes("interface") || r.includes("protocol")) return "interface";
	if (r.includes("struct")) return "struct";
	if (r.includes("trait")) return "trait";
	if (r.includes("enum")) return "enum";
	if (r.includes("type") || r === "record") return "type";
	if (r.includes("func") || r === "fn" || r === "def") return "function";
	if (r === "const" || r === "val" || r === "var" || r === "let") return "const";
	if (r === "module" || r === "namespace" || r === "object") return "module";
	if (r === "extension" || r === "impl") return "type";
	return "symbol";
}

const CLASS_KINDS = new Set(["class", "interface", "struct", "trait", "enum", "type"]);

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function listWorkspaceSourceFiles(
	root: string,
	limit = MAX_INDEXED_FILES,
): Promise<string[]> {
	const resolved = resolve(root);
	if (!existsSync(resolved)) return [];
	try {
		const res = await gitAsync(resolved, [
			"ls-files",
			"--cached",
			"--others",
			"--exclude-standard",
		]);
		if (res.ok && res.out.trim()) {
			const out: string[] = [];
			for (const rel of res.out.split(/\r?\n/)) {
				const trimmed = rel.trim();
				if (!trimmed || !SOURCE_EXTS.has(extname(trimmed).toLowerCase())) continue;
				out.push(trimmed);
				if (out.length >= limit) break;
			}
			return out;
		}
	} catch {}

	const out: string[] = [];
	const walk = (dir: string) => {
		if (out.length >= limit) return;
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= limit) return;
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
			} else if (entry.isFile() && SOURCE_EXTS.has(extname(entry.name).toLowerCase())) {
				out.push(relative(resolved, join(dir, entry.name)));
			}
		}
	};
	walk(resolved);
	return out;
}

function readSourceFile(root: string, relPath: string): string | null {
	try {
		const st = statSync(join(root, relPath));
		if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
		return readFileSync(join(root, relPath), "utf8");
	} catch {
		return null;
	}
}

function extractSymbolsFromText(relPath: string, content: string): IdeSymbolItem[] {
	const ext = extname(relPath).toLowerCase();
	const symbols: IdeSymbolItem[] = [];
	const lines = content.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*"))
			continue;

		let kind = "";
		let name = "";
		const read = (re: RegExp) => {
			const m = re.exec(line);
			if (m?.[1] && m[2]) {
				kind = normalizeKind(m[1]);
				name = m[2];
				return true;
			}
			return false;
		};

		if (JS_EXTS.has(ext)) {
			read(RE_TS);
		} else if (ext === ".go") {
			read(RE_GO);
		} else if (ext === ".py") {
			read(RE_PY);
		} else if (ext === ".rs") {
			read(RE_RS);
		} else if (ext === ".java" || ext === ".cs") {
			if (!read(RE_JAVA_CS)) {
				const m = RE_JAVA_METHOD.exec(line);
				if (m?.[1]) {
					kind = "method";
					name = m[1];
				}
			}
		} else if (ext === ".kt" || ext === ".kts") {
			read(RE_KT);
		} else if (ext === ".swift") {
			read(RE_SWIFT);
		} else if (ext === ".rb") {
			read(RE_RUBY);
		} else if (ext === ".php") {
			read(RE_PHP);
		} else if (ext === ".c" || ext === ".h" || ext === ".cpp" || ext === ".cc" || ext === ".hpp") {
			read(RE_C_FAMILY);
		} else if (STYLE_EXTS.has(ext)) {
			const m = RE_STYLE.exec(line);
			if (m?.[2]) {
				kind = "selector";
				name = m[2];
			}
		} else if (MARKUP_EXTS.has(ext)) {
			const m = RE_MARKUP_DECL.exec(line);
			if (m?.[1]) {
				kind = "element";
				name = m[1];
			}
		}

		if (name.length >= 2) {
			symbols.push({
				name,
				kind,
				path: relPath,
				line: i + 1,
				column: Math.max(1, line.indexOf(name) + 1),
				signature: trimmed.slice(0, 120),
			});
		}
	}
	return symbols;
}

async function loadIndex(root: string): Promise<WorkspaceIndex> {
	const files = await listWorkspaceSourceFiles(root);
	let index = workspaceCache.get(root);
	if (!index) {
		index = { files: [], byPath: new Map() };
		workspaceCache.set(root, index);
	}
	index.files = files;
	const live = new Set(files);
	for (const key of index.byPath.keys()) {
		if (!live.has(key)) index.byPath.delete(key);
	}
	for (const relPath of files) {
		try {
			const mtimeMs = statSync(join(root, relPath)).mtimeMs;
			const prev = index.byPath.get(relPath);
			if (prev && prev.mtimeMs === mtimeMs) continue;
			const content = readSourceFile(root, relPath);
			index.byPath.set(relPath, {
				mtimeMs,
				symbols: content ? extractSymbolsFromText(relPath, content) : [],
			});
		} catch {}
	}
	return index;
}

function indexLocation(symbol: IdeSymbolItem): IdeLocation {
	return {
		path: symbol.path,
		line: symbol.line,
		column: symbol.column ?? 1,
		preview: symbol.signature ?? symbol.name,
	};
}

function rankSymbol(
	symbol: IdeSymbolItem,
	query: string,
	fromPath: string | undefined,
	preferClass: boolean,
): number {
	let score = CLASS_KINDS.has(symbol.kind) === preferClass ? 0 : 5;
	score += symbol.name === query ? 0 : 20;
	if (fromPath) {
		if (symbol.path === fromPath) score -= 1;
		else if (dirname(symbol.path) === dirname(fromPath)) score -= 2;
	}
	const depth = symbol.path.split("/").length;
	return score * 100 + depth * 2 + (symbol.path.length % 97);
}

export async function findWorkspaceDefinition(
	workspaceRoot: string,
	symbol: string,
	fromPath?: string,
): Promise<IdeLocation[]> {
	const trimmed = symbol.trim();
	if (!trimmed) return [];

	const imported = await resolveImportedSymbol(workspaceRoot, trimmed, fromPath);
	if (imported) return [imported];

	const index = await loadIndex(workspaceRoot);
	const preferClass = /^[A-Z]/.test(trimmed);
	const matches: IdeSymbolItem[] = [];
	for (const entry of index.byPath.values()) {
		for (const candidate of entry.symbols) {
			if (candidate.name !== trimmed) continue;
			matches.push(candidate);
		}
	}
	if (matches.length === 0) {
		for (const entry of index.byPath.values()) {
			for (const candidate of entry.symbols) {
				if (candidate.name.toLowerCase() !== trimmed.toLowerCase()) continue;
				matches.push(candidate);
			}
		}
	}
	if (matches.length > 0) {
		matches.sort(
			(a, b) =>
				rankSymbol(a, trimmed, fromPath, preferClass) -
				rankSymbol(b, trimmed, fromPath, preferClass),
		);
		return matches.slice(0, 20).map(indexLocation);
	}

	const styled = await findStyleDefinition(workspaceRoot, trimmed, fromPath);
	return styled ? [styled] : [];
}

async function findStyleDefinition(
	workspaceRoot: string,
	symbol: string,
	fromPath: string | undefined,
): Promise<IdeLocation | null> {
	if (!fromPath) return null;
	const fromExt = extname(fromPath).toLowerCase();
	if (!MARKUP_EXTS.has(fromExt) && !JS_EXTS.has(fromExt)) return null;
	if (!/^[A-Za-z_][\w-]*$/.test(symbol)) return null;
	const index = await loadIndex(workspaceRoot);
	const selector = new RegExp(`^\\s*[.#]${escapeRegExp(symbol)}\\b`);
	for (const relPath of index.files) {
		if (!STYLE_EXTS.has(extname(relPath).toLowerCase())) continue;
		const content = readSourceFile(workspaceRoot, relPath);
		if (!content?.includes(symbol)) continue;
		const lines = content.split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			if (!selector.test(lines[i] ?? "")) continue;
			return {
				path: relPath,
				line: i + 1,
				column: 1,
				preview: (lines[i] ?? "").trim().slice(0, 140),
			};
		}
	}
	return null;
}

function resolveModuleFile(workspaceRoot: string, fromPath: string, spec: string): string[] {
	const candidates: string[] = [];
	const push = (base: string) => {
		candidates.push(base);
		for (const ext of RESOLVE_EXTS) candidates.push(`${base}${ext}`);
		for (const ext of RESOLVE_EXTS) candidates.push(join(base, `index${ext}`));
	};
	if (spec.startsWith(".")) {
		push(resolve(workspaceRoot, dirname(fromPath), spec));
		return candidates;
	}
	const root = spec.split("/");
	const pkg = spec.startsWith("@") ? root.slice(0, 2).join("/") : (root[0] ?? spec);
	const pkgDir = join(workspaceRoot, "node_modules", pkg);
	candidates.push(join(pkgDir, "index.d.ts"), join(pkgDir, "index.ts"));
	try {
		const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as Record<
			string,
			unknown
		>;
		for (const key of ["types", "typings", "typesVersions", "module", "main"] as const) {
			const value = manifest[key];
			if (typeof value === "string") push(join(pkgDir, value.replace(/^\.\//, "")));
		}
	} catch {}
	push(join(pkgDir, spec.slice(pkg.length + 1) || "index"));
	candidates.push(join(workspaceRoot, "node_modules", "@types", pkg, "index.d.ts"));
	return candidates;
}

async function resolveImportedSymbol(
	workspaceRoot: string,
	symbol: string,
	fromPath: string | undefined,
): Promise<IdeLocation | null> {
	if (!fromPath || !JS_EXTS.has(extname(fromPath).toLowerCase())) return null;
	const content = readSourceFile(workspaceRoot, fromPath);
	if (!content?.includes(symbol)) return null;
	const escaped = escapeRegExp(symbol);
	const specifiers: string[] = [];
	const importRe = /(?:from|require\()\s*["']([^"']+)["']/g;
	const lines = content.split(/\r?\n/);
	for (const line of lines) {
		if (!line.includes(symbol) && !/^\s*(?:import|export)\b[^;]*\*/.test(line)) continue;
		importRe.lastIndex = 0;
		let match = importRe.exec(line);
		while (match) {
			if (match[1]) specifiers.push(match[1]);
			match = importRe.exec(line);
		}
	}
	if (specifiers.length === 0) return null;
	const declaration = new RegExp(
		`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:abstract\\s+)?(?:(?:public|private|protected|static|readonly|const)\\s+)*(?:class|interface|type|enum|function|const|let|var|namespace)\\s+${escaped}\\b`,
	);
	const loose = new RegExp(`\\b${escaped}\\b`);
	for (const spec of specifiers) {
		for (const candidate of resolveModuleFile(workspaceRoot, fromPath, spec)) {
			if (!existsSync(candidate)) continue;
			let text: string;
			try {
				const st = statSync(candidate);
				if (!st.isFile() || st.size > 4 * MAX_FILE_BYTES) continue;
				text = readFileSync(candidate, "utf8");
			} catch {
				continue;
			}
			const candidateLines = text.split(/\r?\n/);
			let fallbackLine = 0;
			for (let i = 0; i < candidateLines.length; i++) {
				const line = candidateLines[i] ?? "";
				if (!loose.test(line)) continue;
				if (declaration.test(line)) {
					return {
						path: relative(workspaceRoot, candidate).split("\\").join("/"),
						line: i + 1,
						column: Math.max(1, line.indexOf(symbol) + 1),
						preview: line.trim().slice(0, 140),
					};
				}
				if (!fallbackLine) fallbackLine = i + 1;
			}
			if (fallbackLine) {
				return {
					path: relative(workspaceRoot, candidate).split("\\").join("/"),
					line: fallbackLine,
					column: 1,
					preview: (candidateLines[fallbackLine - 1] ?? "").trim().slice(0, 140),
				};
			}
		}
	}
	return null;
}

export async function searchWorkspaceSymbols(
	workspaceRoot: string,
	query: string,
	kind: "all" | "classes" = "all",
	limit = 80,
): Promise<IdeSymbolItem[]> {
	const index = await loadIndex(workspaceRoot);
	const q = query.trim().toLowerCase();
	const out: IdeSymbolItem[] = [];
	for (const entry of index.byPath.values()) {
		for (const sym of entry.symbols) {
			if (kind === "classes" && !CLASS_KINDS.has(sym.kind)) continue;
			if (q && !sym.name.toLowerCase().includes(q) && !sym.path.toLowerCase().includes(q)) continue;
			out.push(sym);
		}
	}

	out.sort((a, b) => {
		const al = a.name.toLowerCase();
		const bl = b.name.toLowerCase();
		if (q) {
			const ap = al.startsWith(q);
			const bp = bl.startsWith(q);
			if (ap !== bp) return ap ? -1 : 1;
		}
		return al === bl ? a.path.localeCompare(b.path) : al.localeCompare(bl);
	});
	return out.slice(0, Math.max(1, Math.min(200, limit)));
}

export async function findWorkspaceUsages(
	workspaceRoot: string,
	symbol: string,
	mode: "all" | "definition" | "implementations" = "all",
	limit = 150,
): Promise<IdeReferenceItem[]> {
	const trimmed = symbol.trim();
	if (!trimmed) return [];
	const escaped = escapeRegExp(trimmed);
	const wordRe = new RegExp(`\\b${escaped}\\b`);
	const implRe = new RegExp(
		`(?:implements|extends|:\\s*(?:pub\\s+)?|\\bimpl\\b[^\\{]*\\bfor|\\bimpl)\\s+${escaped}\\b`,
		"i",
	);
	const defRe = new RegExp(
		`^\\s*(?:export\\s+)?(?:default\\s+)?(?:pub(?:\\([^)]+\\))?\\s+)?(?:declare\\s+)?(?:public|private|protected|internal|abstract|static|async|final|open|suspend|override)?\\s*(?:async\\s+)?(?:function|fn|def|fun|func(?:\\s*\\([^)]+\\))?|class|interface|struct|trait|enum|type|const|val|var|object|protocol|module)\\s+${escaped}\\b`,
	);

	const files = await listWorkspaceSourceFiles(workspaceRoot);
	const out: IdeReferenceItem[] = [];
	for (const relPath of files) {
		const content = readSourceFile(workspaceRoot, relPath);
		if (!content?.includes(trimmed)) continue;
		const lines = content.split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? "";
			const m = wordRe.exec(line);
			if (!m) continue;
			const kind: IdeReferenceItem["kind"] = defRe.test(line)
				? "definition"
				: implRe.test(line)
					? "implementation"
					: "usage";
			if (mode === "definition" && kind !== "definition") continue;
			if (mode === "implementations" && kind !== "implementation") continue;
			out.push({
				path: relPath,
				line: i + 1,
				column: m.index + 1,
				preview: line.trim().slice(0, 140),
				kind,
			});
			if (out.length >= limit) break;
		}
		if (out.length >= limit) break;
	}

	const rank = (kind: IdeReferenceItem["kind"]) =>
		kind === "definition" ? 0 : kind === "implementation" ? 1 : 2;
	out.sort((a, b) => {
		const d = rank(a.kind) - rank(b.kind);
		if (d !== 0) return d;
		return a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path);
	});
	return out;
}
