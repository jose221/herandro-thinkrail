import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import {
	type CodeIndexStore,
	getLibraryIndexStore,
	hasLibraryIndex,
	libraryIndexKey,
} from "./codeIndexDb";
import {
	cleanTypeName,
	extractFileDeclarations,
	type FunctionDecl,
	LSP_KIND,
	type TypeDecl,
	type TypeMember,
} from "./workspaceTypes";

const MAX_FILES_PER_LIB = 80;
const MAX_LIB_FILE_BYTES = 192 * 1024;
const MAX_DIRECT_LIBS = 60;
const MAX_WALK_DEPTH = 4;

export interface DiscoveredDependency {
	libKey: string;
	ecosystem: "nuget" | "npm" | "python" | "go" | "cargo" | "composer";
	packageName: string;
	version: string;
	sourcePath: string;
}

function yieldTick(): Promise<void> {
	return new Promise((done) => setImmediate(done));
}

function readJsonSafe(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

function walkLimited(
	root: string,
	accept: (fullPath: string, name: string) => boolean,
	limit = MAX_FILES_PER_LIB,
): string[] {
	const out: string[] = [];
	const visit = (dir: string, depth: number) => {
		if (depth > MAX_WALK_DEPTH || out.length >= limit) return;
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= limit) return;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (
					entry.name === "node_modules" ||
					entry.name === ".git" ||
					entry.name === "test" ||
					entry.name === "tests" ||
					entry.name === "__pycache__"
				) {
					continue;
				}
				visit(full, depth + 1);
			} else if (entry.isFile() && accept(full, entry.name)) {
				out.push(full);
			}
		}
	};
	visit(root, 0);
	return out;
}

function findSubDirsWithFile(root: string, targetFile: string, maxDepth = 2): string[] {
	const out: string[] = [];
	const visit = (dir: string, depth: number) => {
		if (existsSync(join(dir, targetFile))) out.push(dir);
		if (depth >= maxDepth) return;
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;
			if (
				entry.name === ".git" ||
				entry.name === "node_modules" ||
				entry.name === "bin" ||
				entry.name === "obj" ||
				entry.name === "target" ||
				entry.name === "vendor" ||
				entry.name === ".venv"
			) {
				continue;
			}
			visit(join(dir, entry.name), depth + 1);
		}
	};
	visit(root, 0);
	return out;
}

/**
 * Parses NuGet XML documentation files (ships alongside .dll inside ~/.nuget/packages)
 * into TypeDecl[] with real classes, methods, properties, fields, and enum members.
 */
export function parseNugetXmlDoc(
	xmlText: string,
	relPath: string,
): { types: TypeDecl[]; functions: FunctionDecl[] } {
	const typeMap = new Map<string, TypeDecl>();
	const ensureType = (fullName: string): TypeDecl => {
		const cleaned = fullName.replace(/`\d+/g, "");
		const lastDot = cleaned.lastIndexOf(".");
		const shortName = lastDot >= 0 ? cleaned.slice(lastDot + 1) : cleaned;
		const namespace = lastDot > 0 ? cleaned.slice(0, lastDot) : undefined;
		let decl = typeMap.get(shortName);
		if (!decl) {
			decl = {
				name: shortName,
				kind: /^I[A-Z]/.test(shortName) ? LSP_KIND.Interface : LSP_KIND.Class,
				...(namespace ? { namespace } : {}),
				parents: [],
				members: [],
				path: relPath,
				line: 1,
			};
			typeMap.set(shortName, decl);
		}
		return decl;
	};

	const memberRe = /<member\s+name="([TMPFE]):([^"]+)"[^>]*>([\s\S]*?)<\/member>/g;
	for (const match of xmlText.matchAll(memberRe)) {
		const tag = match[1];
		const rawName = match[2] ?? "";
		const body = match[3] ?? "";
		const summaryMatch = /<summary>([\s\S]*?)<\/summary>/.exec(body);
		const summary = summaryMatch?.[1]
			?.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ")
			.trim();

		if (tag === "T") {
			ensureType(rawName);
			continue;
		}
		const parenIdx = rawName.indexOf("(");
		const beforeParen = parenIdx >= 0 ? rawName.slice(0, parenIdx) : rawName;
		const paramsPart = parenIdx >= 0 ? rawName.slice(parenIdx).replace(/`\d+/g, "") : "";
		const lastDot = beforeParen.lastIndexOf(".");
		if (lastDot <= 0) continue;
		const ownerFull = beforeParen.slice(0, lastDot);
		const memberName = beforeParen.slice(lastDot + 1).replace(/`\d+/g, "");
		if (!memberName || memberName === "#ctor" || memberName === "#cctor") continue;

		const owner = ensureType(ownerFull);
		if (owner.members.some((m) => m.name === memberName)) continue;

		const kind =
			tag === "M"
				? LSP_KIND.Method
				: tag === "P"
					? LSP_KIND.Property
					: tag === "E"
						? LSP_KIND.Event
						: LSP_KIND.Field;

		const signature = `${memberName}${paramsPart}`;

		const member: TypeMember = {
			name: memberName,
			kind,
			signature: signature.slice(0, 140),
			...(summary ? { doc: summary.slice(0, 180) } : {}),
			line: 1,
			path: relPath,
		};
		owner.members.push(member);
	}

	return { types: [...typeMap.values()], functions: [] };
}

function discoverNugetDeps(workspaceRoot: string): DiscoveredDependency[] {
	const out: DiscoveredDependency[] = [];
	const seen = new Set<string>();
	const nugetRoot = process.env.NUGET_PACKAGES ?? join(homedir(), ".nuget", "packages");
	if (!existsSync(nugetRoot)) return out;

	const objDirs = findSubDirsWithFile(workspaceRoot, join("obj", "project.assets.json"), 2);
	for (const projectDir of objDirs) {
		const assets = readJsonSafe(join(projectDir, "obj", "project.assets.json")) as {
			project?: {
				frameworks?: Record<string, { dependencies?: Record<string, { target?: string }> }>;
			};
			libraries?: Record<string, { type?: string; path?: string }>;
		} | null;
		if (!assets?.project?.frameworks || !assets.libraries) continue;

		const directNames = new Set<string>();
		for (const fw of Object.values(assets.project.frameworks)) {
			for (const name of Object.keys(fw.dependencies ?? {})) {
				directNames.add(name.toLowerCase());
			}
		}

		for (const [libId, meta] of Object.entries(assets.libraries)) {
			if (meta.type !== "package" || !meta.path) continue;
			const slash = libId.indexOf("/");
			if (slash <= 0) continue;
			const pkgName = libId.slice(0, slash);
			const version = libId.slice(slash + 1);
			if (!directNames.has(pkgName.toLowerCase())) continue;
			const libKey = libraryIndexKey("nuget", pkgName, version);
			if (seen.has(libKey)) continue;
			const pkgDir = join(nugetRoot, meta.path);
			if (!existsSync(pkgDir)) continue;
			seen.add(libKey);
			out.push({
				libKey,
				ecosystem: "nuget",
				packageName: pkgName,
				version,
				sourcePath: pkgDir,
			});
			if (out.length >= MAX_DIRECT_LIBS) return out;
		}
	}
	return out;
}

function discoverNpmDeps(workspaceRoot: string): DiscoveredDependency[] {
	const out: DiscoveredDependency[] = [];
	const seen = new Set<string>();
	const pkgDirs = findSubDirsWithFile(workspaceRoot, "package.json", 2);

	for (const dir of pkgDirs) {
		const pkg = readJsonSafe(join(dir, "package.json")) as {
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		} | null;
		if (!pkg) continue;
		const deps = {
			...(pkg.dependencies ?? {}),
			...(pkg.devDependencies ?? {}),
		};
		for (const name of Object.keys(deps)) {
			const candidateDirs = [
				join(dir, "node_modules", name),
				join(workspaceRoot, "node_modules", name),
				join(workspaceRoot, "node_modules", "@types", name.replace(/^@/, "").replace("/", "__")),
			];
			const foundDir = candidateDirs.find((d) => existsSync(d));
			if (!foundDir) continue;
			const meta = readJsonSafe(join(foundDir, "package.json")) as { version?: string } | null;
			const version = meta?.version ?? "0";
			const libKey = libraryIndexKey("npm", name, version);
			if (seen.has(libKey)) continue;
			seen.add(libKey);
			out.push({
				libKey,
				ecosystem: "npm",
				packageName: name,
				version,
				sourcePath: foundDir,
			});
			if (out.length >= MAX_DIRECT_LIBS) return out;
		}
	}
	return out;
}

function discoverPythonDeps(workspaceRoot: string): DiscoveredDependency[] {
	const out: DiscoveredDependency[] = [];
	const seen = new Set<string>();
	const venvRoots = [
		...(process.env.VIRTUAL_ENV ? [process.env.VIRTUAL_ENV] : []),
		join(workspaceRoot, ".venv"),
		join(workspaceRoot, "venv"),
	];

	let sitePackages: string | null = null;
	for (const vr of venvRoots) {
		if (!existsSync(vr)) continue;
		const directWin = join(vr, "Lib", "site-packages");
		if (existsSync(directWin)) {
			sitePackages = directWin;
			break;
		}
		const libDir = join(vr, "lib");
		if (existsSync(libDir)) {
			const pyDirs = readdirSync(libDir).filter((n) => n.startsWith("python"));
			for (const pd of pyDirs) {
				const candidate = join(libDir, pd, "site-packages");
				if (existsSync(candidate)) {
					sitePackages = candidate;
					break;
				}
			}
		}
		if (sitePackages) break;
	}
	if (!sitePackages) return out;

	// Collect direct dependency names from requirements.txt / pyproject.toml
	const wanted = new Set<string>();
	const reqPath = join(workspaceRoot, "requirements.txt");
	if (existsSync(reqPath)) {
		try {
			for (const line of readFileSync(reqPath, "utf8").split(/\r?\n/)) {
				const m = /^([A-Za-z0-9_.-]+)/.exec(line.trim());
				if (m?.[1]) wanted.add(m[1].toLowerCase().replace(/-/g, "_"));
			}
		} catch {}
	}
	const pyprojectPath = join(workspaceRoot, "pyproject.toml");
	if (existsSync(pyprojectPath)) {
		try {
			const content = readFileSync(pyprojectPath, "utf8");
			for (const m of content.matchAll(/"([A-Za-z0-9_.-]+)(?:\s*[>=<~!]|")/g)) {
				if (m[1]) wanted.add(m[1].toLowerCase().replace(/-/g, "_"));
			}
		} catch {}
	}

	let entries: Dirent[];
	try {
		entries = readdirSync(sitePackages, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.endsWith(".dist-info") || entry.name.startsWith("_")) {
			continue;
		}
		const norm = entry.name.toLowerCase().replace(/-/g, "_");
		if (wanted.size > 0 && !wanted.has(norm)) continue;
		const libKey = libraryIndexKey("python", entry.name, "venv");
		if (seen.has(libKey)) continue;
		seen.add(libKey);
		out.push({
			libKey,
			ecosystem: "python",
			packageName: entry.name,
			version: "venv",
			sourcePath: join(sitePackages, entry.name),
		});
		if (out.length >= MAX_DIRECT_LIBS) return out;
	}
	return out;
}

function discoverGoDeps(workspaceRoot: string): DiscoveredDependency[] {
	const goModPath = join(workspaceRoot, "go.mod");
	if (!existsSync(goModPath)) return [];
	const modCache = process.env.GOMODCACHE ?? join(homedir(), "go", "pkg", "mod");
	if (!existsSync(modCache)) return [];

	const out: DiscoveredDependency[] = [];
	try {
		const text = readFileSync(goModPath, "utf8");
		for (const rawLine of text.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith("//") || line.includes("// indirect")) continue;
			const match = /^([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+(v[^\s]+)/i.exec(line);
			if (!match?.[1] || !match[2]) continue;
			const modName = match[1];
			const version = match[2];
			const modDir = join(modCache, `${modName}@${version}`);
			if (!existsSync(modDir)) continue;
			out.push({
				libKey: libraryIndexKey("go", modName, version),
				ecosystem: "go",
				packageName: modName,
				version,
				sourcePath: modDir,
			});
			if (out.length >= MAX_DIRECT_LIBS) break;
		}
	} catch {}
	return out;
}

function discoverCargoDeps(workspaceRoot: string): DiscoveredDependency[] {
	const cargoTomlPath = join(workspaceRoot, "Cargo.toml");
	if (!existsSync(cargoTomlPath)) return [];
	const regRoot = join(homedir(), ".cargo", "registry", "src");
	if (!existsSync(regRoot)) return [];

	const direct = new Set<string>();
	try {
		let inDeps = false;
		for (const rawLine of readFileSync(cargoTomlPath, "utf8").split(/\r?\n/)) {
			const line = rawLine.trim();
			if (line.startsWith("[")) {
				inDeps = /^\[(dependencies|dev-dependencies)\]/i.test(line);
				continue;
			}
			if (!inDeps || line.startsWith("#")) continue;
			const m = /^([A-Za-z0-9_-]+)\s*=/.exec(line);
			if (m?.[1]) direct.add(m[1]);
		}
	} catch {}
	if (direct.size === 0) return [];

	const out: DiscoveredDependency[] = [];
	const seen = new Set<string>();
	try {
		for (const indexDir of readdirSync(regRoot)) {
			const fullIndex = join(regRoot, indexDir);
			for (const crateEntry of readdirSync(fullIndex)) {
				for (const dep of direct) {
					if (!crateEntry.startsWith(`${dep}-`)) continue;
					const version = crateEntry.slice(dep.length + 1);
					if (!/^\d/.test(version)) continue;
					const libKey = libraryIndexKey("cargo", dep, version);
					if (seen.has(libKey)) continue;
					seen.add(libKey);
					out.push({
						libKey,
						ecosystem: "cargo",
						packageName: dep,
						version,
						sourcePath: join(fullIndex, crateEntry),
					});
					if (out.length >= MAX_DIRECT_LIBS) return out;
				}
			}
		}
	} catch {}
	return out;
}

function discoverComposerDeps(workspaceRoot: string): DiscoveredDependency[] {
	const composerPath = join(workspaceRoot, "composer.json");
	if (!existsSync(composerPath)) return [];
	const composer = readJsonSafe(composerPath) as {
		require?: Record<string, string>;
	} | null;
	if (!composer?.require) return [];

	const out: DiscoveredDependency[] = [];
	for (const [pkgName, version] of Object.entries(composer.require)) {
		if (!pkgName.includes("/")) continue;
		const vendorDir = join(workspaceRoot, "vendor", pkgName);
		if (!existsSync(vendorDir)) continue;
		out.push({
			libKey: libraryIndexKey("composer", pkgName, version),
			ecosystem: "composer",
			packageName: pkgName,
			version,
			sourcePath: vendorDir,
		});
		if (out.length >= MAX_DIRECT_LIBS) break;
	}
	return out;
}

export function discoverDirectDependencies(workspaceRoot: string): DiscoveredDependency[] {
	const root = resolve(workspaceRoot);
	return [
		...discoverNugetDeps(root),
		...discoverNpmDeps(root),
		...discoverPythonDeps(root),
		...discoverGoDeps(root),
		...discoverCargoDeps(root),
		...discoverComposerDeps(root),
	];
}

function parsePhpOrGenericFiles(
	dep: DiscoveredDependency,
	accept: (fullPath: string, name: string) => boolean,
): string[] {
	return walkLimited(dep.sourcePath, accept, MAX_FILES_PER_LIB);
}

export async function indexDependencyIntoSharedDb(
	dep: DiscoveredDependency,
): Promise<CodeIndexStore> {
	const store = getLibraryIndexStore(dep.libKey, dep.packageName);
	if (hasLibraryIndex(dep.libKey) && store.getMeta("indexed_ok") === "1") {
		return store;
	}

	store.setMeta("ecosystem", dep.ecosystem);
	store.setMeta("package_name", dep.packageName);
	store.setMeta("version", dep.version);

	let files: string[] = [];
	if (dep.ecosystem === "nuget") {
		// Prefer XML doc files shipped alongside DLLs in lib/
		const xmlFiles = walkLimited(
			join(dep.sourcePath, "lib"),
			(_full, name) => name.toLowerCase().endsWith(".xml"),
			16,
		);
		// Keep at most one XML per assembly name (highest TFM folder)
		const byAsm = new Map<string, string>();
		for (const f of xmlFiles.sort()) {
			const base = dirname(f).split("/").pop() ?? "";
			const key = `${f.split("/").pop() ?? f}`.toLowerCase();
			if (!byAsm.has(key) || base.startsWith("net")) byAsm.set(key, f);
		}
		for (const xmlPath of byAsm.values()) {
			try {
				const st = statSync(xmlPath);
				if (st.size > 4 * 1024 * 1024) continue;
				const rel = relative(dep.sourcePath, xmlPath).replace(/\\/g, "/");
				const parsed = parseNugetXmlDoc(readFileSync(xmlPath, "utf8"), `${dep.packageName}/${rel}`);
				if (parsed.types.length > 0) {
					store.upsertFile(
						{
							path: `${dep.packageName}/${rel}`,
							mtimeMs: st.mtimeMs,
							size: st.size,
							lang: "csharp",
						},
						parsed.types,
						parsed.functions,
					);
				}
			} catch {}
			await yieldTick();
		}
	} else {
		if (dep.ecosystem === "npm") {
			files = parsePhpOrGenericFiles(
				dep,
				(_full, name) => name.endsWith(".d.ts") && !name.endsWith(".test.d.ts"),
			);
		} else if (dep.ecosystem === "python") {
			const pyi = parsePhpOrGenericFiles(dep, (_full, name) => name.endsWith(".pyi"));
			files =
				pyi.length > 0
					? pyi
					: parsePhpOrGenericFiles(
							dep,
							(_full, name) => name.endsWith(".py") && !name.startsWith("test_"),
						);
		} else if (dep.ecosystem === "go") {
			files = parsePhpOrGenericFiles(
				dep,
				(_full, name) => name.endsWith(".go") && !name.endsWith("_test.go"),
			);
		} else if (dep.ecosystem === "cargo") {
			files = parsePhpOrGenericFiles(dep, (_full, name) => name.endsWith(".rs"));
		} else if (dep.ecosystem === "composer") {
			files = parsePhpOrGenericFiles(dep, (_full, name) => name.endsWith(".php"));
		}

		for (const fullPath of files) {
			try {
				const st = statSync(fullPath);
				if (!st.isFile() || st.size > MAX_LIB_FILE_BYTES) continue;
				const rel = `${dep.packageName}/${relative(dep.sourcePath, fullPath).replace(/\\/g, "/")}`;
				const ext = extname(fullPath).toLowerCase();
				const text = readFileSync(fullPath, "utf8");
				// For Go/Rust/Python libraries, keep exported symbols only to stay compact
				const parsed = extractFileDeclarations(fullPath, text);
				const types =
					dep.ecosystem === "go"
						? parsed.types.filter((t) => /^[A-Z]/.test(t.name))
						: dep.ecosystem === "python"
							? parsed.types.filter((t) => !t.name.startsWith("_"))
							: parsed.types;
				const funcs =
					dep.ecosystem === "go"
						? parsed.functions.filter((f) => /^[A-Z]/.test(f.name))
						: dep.ecosystem === "python"
							? parsed.functions.filter((f) => !f.name.startsWith("_"))
							: parsed.functions;

				const cleanedTypes = types.map((t) => ({
					...t,
					members: t.members.filter((m) =>
						dep.ecosystem === "python" ? !m.name.startsWith("_") : true,
					),
					path: rel,
				}));
				if (cleanedTypes.length > 0 || funcs.length > 0) {
					store.upsertFile(
						{
							path: rel,
							mtimeMs: st.mtimeMs,
							size: st.size,
							lang: ext.slice(1) || dep.ecosystem,
						},
						cleanedTypes,
						funcs.map((f) => ({ ...f, path: rel })),
						cleanTypeName(dep.packageName),
					);
				}
			} catch {}
			await yieldTick();
		}
	}

	store.setMeta("indexed_ok", "1");
	store.setMeta("updated_at", String(Date.now()));
	return store;
}
