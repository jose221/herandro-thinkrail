import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import type { IdeDocumentLink } from "@thinkrail/contracts";

const MAX_LINKS = 250;

const JS_EXTS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const JS_RESOLVE_EXTS = [
	".ts",
	".tsx",
	".d.ts",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".json",
	".vue",
	".svelte",
	".astro",
	".css",
	".scss",
	".less",
];
const MARKUP_EXTS = new Set([
	".html",
	".htm",
	".blade.php",
	".vue",
	".svelte",
	".astro",
	".razor",
	".cshtml",
]);
const STYLE_EXTS = new Set([".css", ".scss", ".less"]);
const XML_PROJECT_EXTS = new Set([".csproj", ".props", ".targets", ".sln", ".xml"]);
const C_EXTS = new Set([".c", ".h", ".cpp", ".cc", ".cxx", ".hpp", ".hh"]);

const EXTERNAL_SCHEME = /^(?:https?:|mailto:|tel:|data:|blob:|javascript:|about:|#|\{\{|\$)/i;

interface LineIndex {
	lineStarts: number[];
}

function buildLineIndex(text: string): LineIndex {
	const lineStarts = [0];
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
	}
	return { lineStarts };
}

function offsetToPos(index: LineIndex, offset: number): { line: number; column: number } {
	const starts = index.lineStarts;
	let lo = 0;
	let hi = starts.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if ((starts[mid] ?? 0) <= offset) lo = mid + 1;
		else hi = mid - 1;
	}
	const lineIdx = Math.max(0, hi);
	return { line: lineIdx + 1, column: offset - (starts[lineIdx] ?? 0) + 1 };
}

function toSafeRelPath(workspaceRoot: string, candidate: string): string | null {
	const root = resolve(workspaceRoot);
	const abs = resolve(candidate);
	try {
		if (!existsSync(abs) || !statSync(abs).isFile()) return null;
	} catch {
		return null;
	}
	const rel = relative(root, abs);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
	return rel.split("\\").join("/");
}

function firstExistingFile(workspaceRoot: string, candidates: string[]): string | null {
	for (const candidate of candidates) {
		const rel = toSafeRelPath(workspaceRoot, candidate);
		if (rel) return rel;
	}
	return null;
}

function findNearestFileUp(
	workspaceRoot: string,
	fromDir: string,
	fileName: string,
): string | null {
	const root = resolve(workspaceRoot);
	let dir = resolve(fromDir);
	while (true) {
		const candidate = join(dir, fileName);
		if (existsSync(candidate)) return candidate;
		if (dir === root) return null;
		const parent = dirname(dir);
		if (parent === dir || !parent.startsWith(root)) return null;
		dir = parent;
	}
}

function readJsonIfExists(filePath: string): Record<string, unknown> | null {
	try {
		const raw = readFileSync(filePath, "utf8");
		const stripped = raw
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.replace(/(^|[^:])\/\/.*$/gm, "$1")
			.replace(/,(\s*[}\]])/g, "$1");
		const parsed = JSON.parse(stripped) as unknown;
		return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

function expandJsCandidates(base: string): string[] {
	const out = [base];
	for (const ext of JS_RESOLVE_EXTS) out.push(`${base}${ext}`);
	for (const ext of JS_RESOLVE_EXTS) out.push(join(base, `index${ext}`));
	return out;
}

function resolveJsModule(workspaceRoot: string, fromPath: string, spec: string): string | null {
	const clean = spec.split(/[?#]/)[0] ?? "";
	if (!clean || EXTERNAL_SCHEME.test(clean)) return null;
	const fromDir = resolve(workspaceRoot, dirname(fromPath));

	if (clean.startsWith(".")) {
		return firstExistingFile(workspaceRoot, expandJsCandidates(resolve(fromDir, clean)));
	}
	if (clean.startsWith("/")) {
		const rel = clean.slice(1);
		return firstExistingFile(workspaceRoot, [
			...expandJsCandidates(join(workspaceRoot, rel)),
			...expandJsCandidates(join(workspaceRoot, "public", rel)),
		]);
	}

	const tsconfigPath =
		findNearestFileUp(workspaceRoot, fromDir, "tsconfig.json") ??
		findNearestFileUp(workspaceRoot, fromDir, "jsconfig.json");
	if (tsconfigPath) {
		const tsconfigDir = dirname(tsconfigPath);
		const config = readJsonIfExists(tsconfigPath);
		const compilerOptions =
			config?.compilerOptions && typeof config.compilerOptions === "object"
				? (config.compilerOptions as Record<string, unknown>)
				: undefined;
		const baseUrl =
			typeof compilerOptions?.baseUrl === "string"
				? resolve(tsconfigDir, compilerOptions.baseUrl)
				: tsconfigDir;
		const paths =
			compilerOptions?.paths && typeof compilerOptions.paths === "object"
				? (compilerOptions.paths as Record<string, unknown>)
				: undefined;
		if (paths) {
			for (const [pattern, targets] of Object.entries(paths)) {
				if (!Array.isArray(targets)) continue;
				const starIdx = pattern.indexOf("*");
				let matchedSub: string | null = null;
				if (starIdx >= 0) {
					const prefix = pattern.slice(0, starIdx);
					const suffix = pattern.slice(starIdx + 1);
					if (clean.startsWith(prefix) && clean.endsWith(suffix)) {
						matchedSub = clean.slice(prefix.length, clean.length - suffix.length);
					}
				} else if (clean === pattern) {
					matchedSub = "";
				}
				if (matchedSub === null) continue;
				for (const target of targets) {
					if (typeof target !== "string") continue;
					const resolved = target.includes("*") ? target.replace("*", matchedSub) : target;
					const hit = firstExistingFile(
						workspaceRoot,
						expandJsCandidates(resolve(baseUrl, resolved)),
					);
					if (hit) return hit;
				}
			}
		}
		if (typeof compilerOptions?.baseUrl === "string") {
			const hit = firstExistingFile(workspaceRoot, expandJsCandidates(resolve(baseUrl, clean)));
			if (hit) return hit;
		}
	}

	const parts = clean.split("/");
	const pkg = clean.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? clean);
	const pkgDir = join(workspaceRoot, "node_modules", pkg);
	if (existsSync(pkgDir)) {
		const sub = clean.slice(pkg.length + 1);
		if (sub) {
			const hit = firstExistingFile(workspaceRoot, expandJsCandidates(join(pkgDir, sub)));
			if (hit) return hit;
		}
		const manifest = readJsonIfExists(join(pkgDir, "package.json"));
		const candidates: string[] = [];
		for (const key of ["types", "typings", "module", "main"] as const) {
			const value = manifest?.[key];
			if (typeof value === "string") {
				candidates.push(...expandJsCandidates(join(pkgDir, value.replace(/^\.\//, ""))));
			}
		}
		candidates.push(join(pkgDir, "index.d.ts"), join(pkgDir, "index.ts"), join(pkgDir, "index.js"));
		return firstExistingFile(workspaceRoot, candidates);
	}
	return null;
}

function resolveMarkupAsset(
	workspaceRoot: string,
	fromPath: string,
	rawRef: string,
): string | null {
	const clean = rawRef.trim().split(/[?#]/)[0] ?? "";
	if (!clean || EXTERNAL_SCHEME.test(clean)) return null;
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	const stripped = clean.startsWith("/") ? clean.slice(1) : clean;
	const candidates: string[] = [];
	if (clean.startsWith("/")) {
		candidates.push(
			join(workspaceRoot, stripped),
			join(workspaceRoot, "public", stripped),
			join(workspaceRoot, "wwwroot", stripped),
			join(workspaceRoot, "static", stripped),
			join(workspaceRoot, "src", stripped),
			join(fromDir, stripped),
		);
	} else {
		candidates.push(
			resolve(fromDir, clean),
			join(workspaceRoot, "public", clean),
			join(workspaceRoot, "wwwroot", clean),
			join(workspaceRoot, "static", clean),
			join(workspaceRoot, clean),
		);
	}
	return firstExistingFile(workspaceRoot, [
		...candidates,
		...candidates.flatMap((c) => [join(c, "index.html"), `${c}.html`]),
	]);
}

function resolveStyleAsset(workspaceRoot: string, fromPath: string, rawRef: string): string | null {
	const clean = rawRef.trim().split(/[?#]/)[0] ?? "";
	if (!clean || EXTERNAL_SCHEME.test(clean)) return null;
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	const base = clean.startsWith("/")
		? [join(workspaceRoot, clean.slice(1)), join(workspaceRoot, "public", clean.slice(1))]
		: [resolve(fromDir, clean), join(workspaceRoot, "public", clean)];
	const candidates: string[] = [];
	for (const b of base) {
		candidates.push(b, `${b}.css`, `${b}.scss`, `${b}.less`);
		const dir = dirname(b);
		const name = b.slice(dir.length + 1);
		if (name && !name.startsWith("_")) {
			candidates.push(join(dir, `_${name}.scss`), join(dir, `_${name}.less`));
		}
	}
	return firstExistingFile(workspaceRoot, candidates);
}

function resolvePythonModule(
	workspaceRoot: string,
	fromPath: string,
	modPath: string,
	leadingDots: number,
): string | null {
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	const relParts = modPath ? modPath.split(".").filter(Boolean) : [];
	const roots: string[] = [];
	if (leadingDots > 0) {
		let base = fromDir;
		for (let i = 1; i < leadingDots; i++) base = dirname(base);
		roots.push(base);
	} else {
		roots.push(fromDir, workspaceRoot, join(workspaceRoot, "src"));
		const pyRoot =
			findNearestFileUp(workspaceRoot, fromDir, "pyproject.toml") ??
			findNearestFileUp(workspaceRoot, fromDir, "setup.py");
		if (pyRoot) {
			const dir = dirname(pyRoot);
			roots.push(dir, join(dir, "src"));
		}
	}
	const candidates: string[] = [];
	for (const r of roots) {
		const target = join(r, ...relParts);
		candidates.push(`${target}.py`, join(target, "__init__.py"));
	}
	return firstExistingFile(workspaceRoot, candidates);
}

function parseGoMod(
	goModPath: string,
): { modulePath: string; replaces: Map<string, string> } | null {
	try {
		const content = readFileSync(goModPath, "utf8");
		const modMatch = /^module\s+(\S+)/m.exec(content);
		if (!modMatch?.[1]) return null;
		const replaces = new Map<string, string>();
		for (const match of content.matchAll(/^\s*replace\s+(\S+)\s+=>\s+(\S+)/gm)) {
			if (match[1] && match[2] && (match[2].startsWith(".") || match[2].startsWith("/"))) {
				replaces.set(match[1], resolve(dirname(goModPath), match[2]));
			}
		}
		return { modulePath: modMatch[1], replaces };
	} catch {
		return null;
	}
}

function resolveGoImport(
	workspaceRoot: string,
	fromPath: string,
	importSpec: string,
): string | null {
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	const goModPath = findNearestFileUp(workspaceRoot, fromDir, "go.mod");
	if (!goModPath) return null;
	const info = parseGoMod(goModPath);
	if (!info) return null;
	const goModDir = dirname(goModPath);
	let targetDir: string | null = null;
	if (importSpec === info.modulePath) {
		targetDir = goModDir;
	} else if (importSpec.startsWith(`${info.modulePath}/`)) {
		targetDir = join(goModDir, importSpec.slice(info.modulePath.length + 1));
	} else {
		for (const [mod, localDir] of info.replaces) {
			if (importSpec === mod) targetDir = localDir;
			else if (importSpec.startsWith(`${mod}/`)) {
				targetDir = join(localDir, importSpec.slice(mod.length + 1));
			}
		}
	}
	if (!targetDir || !existsSync(targetDir)) return null;
	const baseName = targetDir.split("/").pop() ?? "main";
	return firstExistingFile(workspaceRoot, [
		join(targetDir, `${baseName}.go`),
		join(targetDir, "main.go"),
		join(targetDir, "doc.go"),
		join(targetDir, "mod.go"),
	]);
}

function resolveRustPath(
	workspaceRoot: string,
	fromPath: string,
	raw: string,
	isMod: boolean,
): string | null {
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	if (isMod) {
		return firstExistingFile(workspaceRoot, [
			join(fromDir, `${raw}.rs`),
			join(fromDir, raw, "mod.rs"),
		]);
	}
	const cargoPath = findNearestFileUp(workspaceRoot, fromDir, "Cargo.toml");
	const srcRoot = cargoPath ? join(dirname(cargoPath), "src") : join(workspaceRoot, "src");
	const parts = raw
		.replace(/^crate::/, "")
		.split("::")
		.filter((p) => p && p !== "*" && p !== "self");
	const candidates: string[] = [];
	for (let len = parts.length; len >= 1; len--) {
		const slice = parts.slice(0, len);
		const target = join(srcRoot, ...slice);
		candidates.push(`${target}.rs`, join(target, "mod.rs"));
	}
	return firstExistingFile(workspaceRoot, candidates);
}

function resolveJavaOrKotlinImport(
	workspaceRoot: string,
	fromPath: string,
	qualified: string,
): string | null {
	const clean = qualified.replace(/\.\*$/, "").trim();
	if (!clean) return null;
	const rel = clean.split(".").join("/");
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	const roots = [
		join(workspaceRoot, "src", "main", "kotlin"),
		join(workspaceRoot, "src", "main", "java"),
		join(workspaceRoot, "app", "src", "main", "kotlin"),
		join(workspaceRoot, "app", "src", "main", "java"),
		join(workspaceRoot, "src", "test", "kotlin"),
		join(workspaceRoot, "src", "test", "java"),
		fromDir,
		workspaceRoot,
	];
	const candidates: string[] = [];
	for (const r of roots) {
		candidates.push(join(r, `${rel}.kt`), join(r, `${rel}.java`));
	}
	return firstExistingFile(workspaceRoot, candidates);
}

function resolveCSharpUsing(workspaceRoot: string, fromPath: string, ns: string): string | null {
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	const csprojDir = dirname(findNearestFileUp(workspaceRoot, fromDir, "Program.cs") ?? fromDir);
	const parts = ns.split(".").filter(Boolean);
	const candidates: string[] = [];
	for (const base of [csprojDir, workspaceRoot]) {
		const full = join(base, ...parts);
		candidates.push(`${full}.cs`);
		if (parts.length > 1) {
			candidates.push(join(base, ...parts.slice(1)).concat(".cs"));
		}
	}
	return firstExistingFile(workspaceRoot, candidates);
}

function resolvePhpNamespace(workspaceRoot: string, fromPath: string, fqcn: string): string | null {
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	const composerPath = findNearestFileUp(workspaceRoot, fromDir, "composer.json");
	if (!composerPath) return null;
	const composer = readJsonIfExists(composerPath);
	const baseDir = dirname(composerPath);
	const autoload = composer?.autoload as
		| { "psr-4"?: Record<string, string | string[]> }
		| undefined;
	const autoloadDev = composer?.["autoload-dev"] as
		| { "psr-4"?: Record<string, string | string[]> }
		| undefined;
	const map: Record<string, string | string[]> = {
		...(autoload?.["psr-4"] ?? {}),
		...(autoloadDev?.["psr-4"] ?? {}),
	};
	const clean = fqcn.replace(/^\\+/, "");
	for (const [prefix, target] of Object.entries(map)) {
		if (!clean.startsWith(prefix)) continue;
		const rest = clean.slice(prefix.length).replace(/\\/g, "/");
		const dirs = Array.isArray(target) ? target : [target];
		for (const d of dirs) {
			const hit = firstExistingFile(workspaceRoot, [join(baseDir, d, `${rest}.php`)]);
			if (hit) return hit;
		}
	}
	return null;
}

function resolveCInclude(workspaceRoot: string, fromPath: string, inc: string): string | null {
	const fromDir = resolve(workspaceRoot, dirname(fromPath));
	return firstExistingFile(workspaceRoot, [
		resolve(fromDir, inc),
		join(workspaceRoot, "include", inc),
		join(workspaceRoot, "src", inc),
		join(workspaceRoot, inc),
	]);
}

function pushLink(
	out: IdeDocumentLink[],
	seen: Set<string>,
	index: LineIndex,
	startOffset: number,
	endOffset: number,
	targetPath: string | null,
): void {
	if (!targetPath || out.length >= MAX_LINKS) return;
	const key = `${startOffset}:${endOffset}:${targetPath}`;
	if (seen.has(key)) return;
	seen.add(key);
	const start = offsetToPos(index, startOffset);
	const end = offsetToPos(index, endOffset);
	out.push({
		startLine: start.line,
		startColumn: start.column,
		endLine: end.line,
		endColumn: end.column,
		targetPath,
		tooltip: targetPath,
	});
}

function scanMatches(
	text: string,
	regex: RegExp,
	groupIndex: number,
	onMatch: (value: string, startOffset: number, endOffset: number) => void,
): void {
	regex.lastIndex = 0;
	for (const match of text.matchAll(regex)) {
		const value = match[groupIndex];
		if (!value) continue;
		const fullStart = match.index ?? 0;
		const relativeOffset = match[0].lastIndexOf(value);
		if (relativeOffset < 0) continue;
		const startOffset = fullStart + relativeOffset;
		onMatch(value, startOffset, startOffset + value.length);
	}
}

export function resolveDocumentLinks(
	workspaceRoot: string,
	relPath: string,
	text: string,
): IdeDocumentLink[] {
	const lower = relPath.toLowerCase();
	const ext = lower.endsWith(".blade.php") ? ".blade.php" : extname(lower);
	const index = buildLineIndex(text);
	const out: IdeDocumentLink[] = [];
	const seen = new Set<string>();

	const add = (start: number, end: number, target: string | null) =>
		pushLink(out, seen, index, start, end, target);

	if (JS_EXTS.has(ext) || ext === ".vue" || ext === ".svelte" || ext === ".astro") {
		const jsRe =
			/(?:\b(?:from|import|export)\s*(?:[^"'`;]*?\s+from\s+)?|\brequire\s*\(\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;
		scanMatches(text, jsRe, 1, (value, start, end) =>
			add(start, end, resolveJsModule(workspaceRoot, relPath, value)),
		);
	}

	if (MARKUP_EXTS.has(ext)) {
		const attrRe = /\b(?:href|src|action|poster)\s*=\s*["']([^"']+)["']/gi;
		scanMatches(text, attrRe, 1, (value, start, end) =>
			add(start, end, resolveMarkupAsset(workspaceRoot, relPath, value)),
		);
	}

	if (STYLE_EXTS.has(ext) || MARKUP_EXTS.has(ext)) {
		const importRe = /@(?:import|use|forward)\s+["']([^"']+)["']/gi;
		scanMatches(text, importRe, 1, (value, start, end) =>
			add(start, end, resolveStyleAsset(workspaceRoot, relPath, value)),
		);
		const urlRe = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
		scanMatches(text, urlRe, 1, (value, start, end) =>
			add(start, end, resolveStyleAsset(workspaceRoot, relPath, value)),
		);
	}

	if (XML_PROJECT_EXTS.has(ext)) {
		const projRefRe =
			/<(?:ProjectReference|Compile|Content|None)\b[^>]*\bInclude\s*=\s*["']([^"']+)["']/gi;
		scanMatches(text, projRefRe, 1, (value, start, end) => {
			const normalized = value.replace(/\\/g, "/");
			const target = firstExistingFile(workspaceRoot, [
				resolve(workspaceRoot, dirname(relPath), normalized),
			]);
			add(start, end, target);
		});
	}

	if (ext === ".py") {
		const fromRe = /^\s*from\s+(\.*)([A-Za-z_][\w.]*)\s+import\b/gm;
		fromRe.lastIndex = 0;
		for (const match of text.matchAll(fromRe)) {
			const dots = match[1]?.length ?? 0;
			const mod = match[2] ?? "";
			const full = `${match[1] ?? ""}${mod}`;
			const relIdx = match[0].indexOf(full);
			if (relIdx < 0) continue;
			const start = (match.index ?? 0) + relIdx;
			add(start, start + full.length, resolvePythonModule(workspaceRoot, relPath, mod, dots));
		}
		const impRe = /^\s*import\s+([A-Za-z_][\w.]*)/gm;
		scanMatches(text, impRe, 1, (value, start, end) =>
			add(start, end, resolvePythonModule(workspaceRoot, relPath, value, 0)),
		);
	}

	if (ext === ".go") {
		const goSingleRe = /^\s*import\s+(?:[A-Za-z_.]\w*\s+)?"([^"]+)"/gm;
		scanMatches(text, goSingleRe, 1, (value, start, end) =>
			add(start, end, resolveGoImport(workspaceRoot, relPath, value)),
		);
		const goBlockRe = /^\s*import\s*\(([\s\S]*?)\)/gm;
		for (const block of text.matchAll(goBlockRe)) {
			const body = block[1] ?? "";
			const baseOffset = (block.index ?? 0) + block[0].indexOf(body);
			const entryRe = /"([^"]+)"/g;
			for (const entry of body.matchAll(entryRe)) {
				const value = entry[1];
				if (!value) continue;
				const start = baseOffset + (entry.index ?? 0) + 1;
				add(start, start + value.length, resolveGoImport(workspaceRoot, relPath, value));
			}
		}
	}

	if (ext === ".rs") {
		const modRe = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/gm;
		scanMatches(text, modRe, 1, (value, start, end) =>
			add(start, end, resolveRustPath(workspaceRoot, relPath, value, true)),
		);
		const useRe = /^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+(crate::[A-Za-z0-9_:]+)/gm;
		scanMatches(text, useRe, 1, (value, start, end) =>
			add(start, end, resolveRustPath(workspaceRoot, relPath, value, false)),
		);
	}

	if (ext === ".java" || ext === ".kt" || ext === ".kts") {
		const jvmRe = /^\s*import\s+(?:static\s+)?([A-Za-z_][\w.]*)/gm;
		scanMatches(text, jvmRe, 1, (value, start, end) =>
			add(start, end, resolveJavaOrKotlinImport(workspaceRoot, relPath, value)),
		);
	}

	if (ext === ".cs") {
		const csRe = /^\s*(?:global\s+)?using\s+(?:static\s+)?([A-Za-z_][\w.]*)\s*;/gm;
		scanMatches(text, csRe, 1, (value, start, end) =>
			add(start, end, resolveCSharpUsing(workspaceRoot, relPath, value)),
		);
	}

	if (ext === ".php" || ext === ".blade.php") {
		const reqRe = /\b(?:require|include)(?:_once)?\s*(?:\(\s*)?["']([^"']+)["']/gi;
		scanMatches(text, reqRe, 1, (value, start, end) =>
			add(
				start,
				end,
				firstExistingFile(workspaceRoot, [resolve(workspaceRoot, dirname(relPath), value)]),
			),
		);
		const useRe = /^\s*use\s+([A-Za-z_][A-Za-z0-9_\\]*)\s*;/gm;
		scanMatches(text, useRe, 1, (value, start, end) =>
			add(start, end, resolvePhpNamespace(workspaceRoot, relPath, value)),
		);
	}

	if (C_EXTS.has(ext)) {
		const incRe = /^\s*#include\s*"([^"]+)"/gm;
		scanMatches(text, incRe, 1, (value, start, end) =>
			add(start, end, resolveCInclude(workspaceRoot, relPath, value)),
		);
	}

	return out;
}
