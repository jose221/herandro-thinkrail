import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import type { IdeReferenceItem, IdeSymbolItem } from "@thinkrail/contracts";
import { gitAsync } from "../git";

interface IndexedFile {
	mtimeMs: number;
	symbols: IdeSymbolItem[];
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
	".swift",
]);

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

const workspaceCache = new Map<string, Map<string, IndexedFile>>();

function normalizeKind(raw: string): string {
	const r = raw.toLowerCase();
	if (r.includes("class")) return "class";
	if (r.includes("interface")) return "interface";
	if (r.includes("struct")) return "struct";
	if (r.includes("trait")) return "trait";
	if (r.includes("enum")) return "enum";
	if (r.includes("type") || r === "record") return "type";
	if (r.includes("func") || r === "fn" || r === "def") return "function";
	if (r === "const") return "const";
	return "symbol";
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function listWorkspaceSourceFiles(root: string, limit = 4000): Promise<string[]> {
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

function extractSymbolsFromFile(root: string, relPath: string): IdeSymbolItem[] {
	const abs = join(root, relPath);
	let content: string;
	try {
		const st = statSync(abs);
		if (!st.isFile() || st.size > 256 * 1024) return [];
		content = readFileSync(abs, "utf8");
	} catch {
		return [];
	}

	const ext = extname(relPath).toLowerCase();
	const symbols: IdeSymbolItem[] = [];
	const lines = content.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#")) continue;

		let kind = "";
		let name = "";
		if ([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
			const m = RE_TS.exec(line);
			if (m?.[1] && m[2]) {
				kind = normalizeKind(m[1]);
				name = m[2];
			}
		} else if (ext === ".go") {
			const m = RE_GO.exec(line);
			if (m?.[1] && m[2]) {
				kind = normalizeKind(m[1]);
				name = m[2];
			}
		} else if (ext === ".py") {
			const m = RE_PY.exec(line);
			if (m?.[1] && m[2]) {
				kind = normalizeKind(m[1]);
				name = m[2];
			}
		} else if (ext === ".rs") {
			const m = RE_RS.exec(line);
			if (m?.[1] && m[2]) {
				kind = normalizeKind(m[1]);
				name = m[2];
			}
		} else if (ext === ".java" || ext === ".cs") {
			const m = RE_JAVA_CS.exec(line);
			if (m?.[1] && m[2]) {
				kind = normalizeKind(m[1]);
				name = m[2];
			} else {
				const mm = RE_JAVA_METHOD.exec(line);
				if (mm?.[1]) {
					kind = "method";
					name = mm[1];
				}
			}
		}

		if (name.length >= 2) {
			symbols.push({
				name,
				kind,
				path: relPath,
				line: i + 1,
				signature: trimmed.slice(0, 100),
			});
		}
	}
	return symbols;
}

const CLASS_KINDS = new Set(["class", "interface", "struct", "trait", "enum", "type"]);

export async function searchWorkspaceSymbols(
	workspaceRoot: string,
	query: string,
	kind: "all" | "classes" = "all",
	limit = 80,
): Promise<IdeSymbolItem[]> {
	const files = await listWorkspaceSourceFiles(workspaceRoot);
	let cache = workspaceCache.get(workspaceRoot);
	if (!cache) {
		cache = new Map();
		workspaceCache.set(workspaceRoot, cache);
	}

	const live = new Set(files);
	for (const key of cache.keys()) {
		if (!live.has(key)) cache.delete(key);
	}

	for (const relPath of files) {
		try {
			const mtimeMs = statSync(join(workspaceRoot, relPath)).mtimeMs;
			const prev = cache.get(relPath);
			if (prev && prev.mtimeMs === mtimeMs) continue;
			cache.set(relPath, {
				mtimeMs,
				symbols: extractSymbolsFromFile(workspaceRoot, relPath),
			});
		} catch {}
	}

	const q = query.trim().toLowerCase();
	const out: IdeSymbolItem[] = [];
	for (const entry of cache.values()) {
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
		`^\\s*(?:export\\s+)?(?:default\\s+)?(?:pub(?:\\([^)]+\\))?\\s+)?(?:public|private|protected|internal|abstract|static|async|final)?\\s*(?:async\\s+)?(?:function|fn|def|func(?:\\s*\\([^)]+\\))?|class|interface|struct|trait|enum|type|const)\\s+${escaped}\\b`,
	);

	const files = await listWorkspaceSourceFiles(workspaceRoot);
	const out: IdeReferenceItem[] = [];
	for (const relPath of files) {
		const abs = join(workspaceRoot, relPath);
		let content: string;
		try {
			const st = statSync(abs);
			if (!st.isFile() || st.size > 256 * 1024) continue;
			content = readFileSync(abs, "utf8");
		} catch {
			continue;
		}
		if (!content.includes(trimmed)) continue;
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
