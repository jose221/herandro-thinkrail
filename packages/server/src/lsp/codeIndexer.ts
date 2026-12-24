import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import type { CodeIndexStatus, CodeIndexUsageSnapshot } from "@thinkrail/contracts";
import { gitAsync } from "../git";
import {
	clearAllCodeIndexes,
	collectCodeIndexUsage,
	deleteProjectIndexByKey,
	deleteProjectIndexDb,
	getLibraryIndexStore,
	getProjectIndexStore,
	pruneOrphanLibraryIndexes,
} from "./codeIndexDb";
import { discoverDirectDependencies, indexDependencyIntoSharedDb } from "./depIndexers";
import {
	extractFileDeclarations,
	type FunctionDecl,
	type TypeDecl,
	type TypeMember,
} from "./workspaceTypes";

const MAX_PROJECT_FILES = 3500;
const MAX_PROJECT_FILE_BYTES = 256 * 1024;
const BATCH_SIZE = 20;
const STATUS_THROTTLE_MS = 250;

const SKIP_DIRS = new Set([
	".git",
	"node_modules",
	"target",
	"dist",
	"build",
	".next",
	".nuxt",
	".svelte-kit",
	".venv",
	"venv",
	"__pycache__",
	"bin",
	"obj",
	"vendor",
	"coverage",
	".gradle",
	".idea",
	".vscode",
	".thinkrail",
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
	".cs",
	".csx",
	".cake",
	".razor",
	".cshtml",
	".java",
	".kt",
	".kts",
	".scala",
	".py",
	".go",
	".rs",
	".php",
	".rb",
	".swift",
	".dart",
	".lua",
	".c",
	".h",
	".cpp",
	".cc",
	".cxx",
	".hpp",
	".hxx",
	".zig",
	".ex",
	".exs",
	".vue",
	".svelte",
	".astro",
]);

type StatusPublisher = (status: CodeIndexStatus) => void;
let statusPublisher: StatusPublisher | null = null;

export function setCodeIndexStatusPublisher(publisher: StatusPublisher | null): void {
	statusPublisher = publisher;
}

const activeJobs = new Map<string, Promise<void>>();
const jobStatuses = new Map<string, CodeIndexStatus>();
const lastEmitAt = new Map<string, number>();

function yieldTick(): Promise<void> {
	return new Promise((done) => setImmediate(done));
}

function emitStatus(status: CodeIndexStatus, force = false): void {
	jobStatuses.set(status.workspaceRoot, status);
	if (!statusPublisher) return;
	const now = Date.now();
	const prev = lastEmitAt.get(status.workspaceRoot) ?? 0;
	if (!force && now - prev < STATUS_THROTTLE_MS) return;
	lastEmitAt.set(status.workspaceRoot, now);
	statusPublisher(status);
}

export function getCodeIndexStatus(workspaceRoot: string): CodeIndexStatus {
	const root = resolve(workspaceRoot);
	const cached = jobStatuses.get(root);
	if (cached) return cached;
	try {
		const store = getProjectIndexStore(root);
		const c = store.counts();
		return {
			workspaceRoot: root,
			phase: c.files > 0 ? "ready" : "idle",
			filesIndexed: c.files,
			filesTotal: c.files,
			typesCount: c.types,
			membersCount: c.members,
			depsIndexed: c.deps,
			depsTotal: c.deps,
			sizeBytes: store.sizeBytes(),
			updatedAt: Number(store.getMeta("updated_at") ?? "0") || 0,
		};
	} catch {
		return {
			workspaceRoot: root,
			phase: "idle",
			filesIndexed: 0,
			filesTotal: 0,
			typesCount: 0,
			membersCount: 0,
			depsIndexed: 0,
			depsTotal: 0,
			sizeBytes: 0,
			updatedAt: 0,
		};
	}
}

async function listWorkspaceSourceFiles(root: string): Promise<string[]> {
	if (!existsSync(root)) return [];
	try {
		const res = await gitAsync(root, ["ls-files", "--cached", "--others", "--exclude-standard"]);
		if (res.ok && res.out.trim()) {
			const out: string[] = [];
			for (const rel of res.out.split(/\r?\n/)) {
				const trimmed = rel.trim();
				if (!trimmed || !SOURCE_EXTS.has(extname(trimmed).toLowerCase())) continue;
				out.push(trimmed);
				if (out.length >= MAX_PROJECT_FILES) break;
			}
			return out;
		}
	} catch {}

	const out: string[] = [];
	const walk = (dir: string) => {
		if (out.length >= MAX_PROJECT_FILES) return;
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= MAX_PROJECT_FILES) return;
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
			} else if (entry.isFile() && SOURCE_EXTS.has(extname(entry.name).toLowerCase())) {
				out.push(relative(root, join(dir, entry.name)).replace(/\\/g, "/"));
			}
		}
	};
	walk(root);
	return out;
}

export function extractNamespace(text: string): string | undefined {
	const ns = /^\s*(?:namespace|package)\s+([A-Za-z_][\w.:\\]*)/m.exec(text);
	return ns?.[1];
}

export async function runWorkspaceIndex(
	workspaceRoot: string,
	options?: { force?: boolean },
): Promise<void> {
	const root = resolve(workspaceRoot);
	if (!existsSync(root)) return;
	if (activeJobs.has(root)) {
		if (!options?.force) return activeJobs.get(root);
		await activeJobs.get(root);
	}

	const job = (async () => {
		const store = getProjectIndexStore(root);
		if (options?.force) store.clearAll();

		const files = await listWorkspaceSourceFiles(root);
		const existing = store.listFiles();
		const liveSet = new Set(files);

		// Remove deleted files
		for (const oldPath of existing.keys()) {
			if (!liveSet.has(oldPath)) store.deleteFile(oldPath);
		}

		let filesIndexed = 0;
		const statusBase: CodeIndexStatus = {
			workspaceRoot: root,
			phase: "indexing-project",
			filesIndexed: 0,
			filesTotal: files.length,
			typesCount: 0,
			membersCount: 0,
			depsIndexed: 0,
			depsTotal: 0,
			sizeBytes: store.sizeBytes(),
			updatedAt: Date.now(),
		};
		emitStatus(statusBase, true);

		let inBatch = 0;
		for (const relPath of files) {
			try {
				const full = join(root, relPath);
				const st = statSync(full);
				if (st.isFile() && st.size <= MAX_PROJECT_FILE_BYTES) {
					const prev = existing.get(relPath);
					if (!prev || prev.mtimeMs !== st.mtimeMs || prev.size !== st.size) {
						const text = readFileSync(full, "utf8");
						const decl = extractFileDeclarations(relPath, text);
						const ns = extractNamespace(text);
						store.upsertFile(
							{
								path: relPath,
								mtimeMs: st.mtimeMs,
								size: st.size,
								lang: extname(relPath).slice(1).toLowerCase(),
							},
							decl.types,
							decl.functions,
							ns,
						);
						inBatch++;
					}
				}
			} catch {}
			filesIndexed++;
			if (inBatch >= BATCH_SIZE || filesIndexed === files.length) {
				inBatch = 0;
				emitStatus({
					...statusBase,
					filesIndexed,
					filesTotal: files.length,
					sizeBytes: store.sizeBytes(),
					updatedAt: Date.now(),
				});
				await yieldTick();
			}
		}

		// Direct installed libraries (deduplicated across projects via libs/*.db)
		const deps = discoverDirectDependencies(root);
		store.replaceDeps(
			deps.map((d) => ({
				libKey: d.libKey,
				ecosystem: d.ecosystem,
				packageName: d.packageName,
				version: d.version,
			})),
		);
		let depsIndexed = 0;
		for (const dep of deps) {
			emitStatus({
				...statusBase,
				phase: "indexing-deps",
				filesIndexed: files.length,
				depsIndexed,
				depsTotal: deps.length,
				sizeBytes: store.sizeBytes(),
				updatedAt: Date.now(),
			});
			try {
				await indexDependencyIntoSharedDb(dep);
			} catch {}
			depsIndexed++;
			await yieldTick();
		}

		const now = Date.now();
		store.setMeta("updated_at", String(now));
		const finalCounts = store.counts();
		emitStatus(
			{
				workspaceRoot: root,
				phase: "ready",
				filesIndexed: finalCounts.files,
				filesTotal: files.length,
				typesCount: finalCounts.types,
				membersCount: finalCounts.members,
				depsIndexed,
				depsTotal: deps.length,
				sizeBytes: store.sizeBytes(),
				updatedAt: now,
			},
			true,
		);
	})()
		.catch(() => {
			emitStatus(
				{
					...getCodeIndexStatus(root),
					phase: "error",
					updatedAt: Date.now(),
				},
				true,
			);
		})
		.finally(() => {
			activeJobs.delete(root);
		});

	activeJobs.set(root, job);
	return job;
}

export function ensureWorkspaceIndexed(workspaceRoot: string): void {
	const root = resolve(workspaceRoot);
	if (activeJobs.has(root)) return;
	const status = jobStatuses.get(root);
	if (
		status &&
		(status.phase === "ready" ||
			status.phase === "indexing-project" ||
			status.phase === "indexing-deps")
	) {
		return;
	}
	void runWorkspaceIndex(root);
}

export function reindexWorkspaceFile(workspaceRoot: string, relPath: string): void {
	const root = resolve(workspaceRoot);
	const clean = relPath.replace(/\\/g, "/");
	if (!SOURCE_EXTS.has(extname(clean).toLowerCase())) return;
	try {
		const store = getProjectIndexStore(root);
		const full = join(root, clean);
		if (!existsSync(full)) {
			store.deleteFile(clean);
			return;
		}
		const st = statSync(full);
		if (!st.isFile() || st.size > MAX_PROJECT_FILE_BYTES) return;
		const text = readFileSync(full, "utf8");
		const decl = extractFileDeclarations(clean, text);
		store.upsertFile(
			{
				path: clean,
				mtimeMs: st.mtimeMs,
				size: st.size,
				lang: extname(clean).slice(1).toLowerCase(),
			},
			decl.types,
			decl.functions,
			extractNamespace(text),
		);
		store.setMeta("updated_at", String(Date.now()));
	} catch {}
}

export function removeProjectFromCodeIndex(workspaceRoot: string): void {
	const root = resolve(workspaceRoot);
	jobStatuses.delete(root);
	lastEmitAt.delete(root);
	deleteProjectIndexDb(root);
	pruneOrphanLibraryIndexes();
}

export function getCodeIndexUsage(): CodeIndexUsageSnapshot {
	return collectCodeIndexUsage();
}

export function clearCodeIndex(
	scope: "project" | "orphans" | "all",
	workspaceRoot?: string,
	projectKey?: string,
): CodeIndexUsageSnapshot {
	if (scope === "all") {
		jobStatuses.clear();
		lastEmitAt.clear();
		clearAllCodeIndexes();
	} else if (scope === "orphans") {
		pruneOrphanLibraryIndexes();
	} else if (scope === "project") {
		if (workspaceRoot) removeProjectFromCodeIndex(workspaceRoot);
		else if (projectKey) {
			deleteProjectIndexByKey(projectKey);
			pruneOrphanLibraryIndexes();
		}
	}
	return collectCodeIndexUsage();
}

export function startAllProjectsIndexing(workspaceRoots: readonly string[]): void {
	const unique = [...new Set(workspaceRoots.map((p) => resolve(p)).filter((p) => existsSync(p)))];
	// Sequential background queue so startup stays ultra-light on CPU and RAM
	void (async () => {
		for (const root of unique) {
			await runWorkspaceIndex(root);
			await yieldTick();
		}
	})();
}

/**
 * Fast SQLite lookup across the project index AND its referenced shared library DBs.
 */
export function queryIndexedTypeMembers(
	workspaceRoot: string,
	typeName: string,
	activeSnapshot: { path: string; types: TypeDecl[] },
): (TypeMember & { namespace?: string; packageName?: string; isExternal?: boolean })[] {
	const root = resolve(workspaceRoot);
	const visited = new Set<string>();
	const seenMembers = new Set<string>();
	const out: (TypeMember & { namespace?: string; packageName?: string; isExternal?: boolean })[] =
		[];

	let projectStore: ReturnType<typeof getProjectIndexStore> | null = null;
	let libStores: ReturnType<typeof getLibraryIndexStore>[] = [];
	try {
		projectStore = getProjectIndexStore(root);
		libStores = projectStore.listDeps().map((d) => getLibraryIndexStore(d.libKey, d.packageName));
	} catch {}

	const visit = (name: string, depth: number, inheritedFrom?: string) => {
		if (depth > 3 || visited.has(name)) return;
		visited.add(name);

		const decls: { decl: TypeDecl; packageName?: string | undefined; isExternal: boolean }[] = [];
		for (const t of activeSnapshot.types) {
			if (t.name === name) decls.push({ decl: t, isExternal: false });
		}
		if (projectStore) {
			for (const d of projectStore.getTypeDecls(name)) {
				if (d.path === activeSnapshot.path) continue;
				decls.push({ decl: d, isExternal: false });
			}
		}
		for (const ls of libStores) {
			for (const d of ls.getTypeDecls(name)) {
				decls.push({ decl: d, packageName: ls.packageName, isExternal: true });
			}
		}

		const parents: string[] = [];
		for (const entry of decls) {
			for (const m of entry.decl.members) {
				if (seenMembers.has(m.name)) continue;
				seenMembers.add(m.name);
				out.push({
					...m,
					...(entry.decl.namespace ? { namespace: entry.decl.namespace } : {}),
					...(inheritedFrom ? { inheritedFrom } : {}),
					...(entry.packageName ? { packageName: entry.packageName } : {}),
					...(entry.isExternal ? { isExternal: true } : {}),
				});
			}
			for (const parent of entry.decl.parents) {
				if (!parents.includes(parent)) parents.push(parent);
			}
		}
		for (const parent of parents) {
			visit(parent, depth + 1, parent);
		}
	};

	visit(typeName, 0);
	return out;
}

export function queryIndexedSymbols(
	workspaceRoot: string,
	prefix: string,
	limit = 60,
): {
	name: string;
	kind: number;
	detail: string;
	importHint?: string | undefined;
	isExternal: boolean;
}[] {
	const root = resolve(workspaceRoot);
	const out: {
		name: string;
		kind: number;
		detail: string;
		importHint?: string | undefined;
		isExternal: boolean;
	}[] = [];
	const seen = new Set<string>();

	try {
		const projectStore = getProjectIndexStore(root);
		for (const t of projectStore.queryTypesByPrefix(prefix, limit)) {
			if (seen.has(t.name)) continue;
			seen.add(t.name);
			out.push({
				name: t.name,
				kind: t.kind,
				detail: t.namespace ? `${t.namespace} · ${t.path}` : t.path,
				...(t.namespace ? { importHint: t.namespace } : {}),
				isExternal: false,
			});
		}
		for (const f of projectStore.queryFunctionsByPrefix(prefix, Math.floor(limit / 2))) {
			if (seen.has(f.name)) continue;
			seen.add(f.name);
			out.push({
				name: f.name,
				kind: 3,
				detail: f.returnType ? `${f.returnType} · ${f.path}` : f.path,
				isExternal: false,
			});
		}

		// Installed shared libraries
		for (const d of projectStore.listDeps()) {
			if (out.length >= limit) break;
			const ls = getLibraryIndexStore(d.libKey, d.packageName);
			for (const t of ls.queryTypesByPrefix(prefix, 15)) {
				if (seen.has(t.name)) continue;
				seen.add(t.name);
				out.push({
					name: t.name,
					kind: t.kind,
					detail: `${d.packageName} (${d.ecosystem})`,
					importHint: t.namespace ?? d.packageName,
					isExternal: true,
				});
				if (out.length >= limit) break;
			}
		}
	} catch {}

	return out;
}

export function hasIndexedType(workspaceRoot: string, typeName: string): boolean {
	try {
		const projectStore = getProjectIndexStore(workspaceRoot);
		if (projectStore.hasType(typeName)) return true;
		for (const d of projectStore.listDeps()) {
			if (getLibraryIndexStore(d.libKey, d.packageName).hasType(typeName)) return true;
		}
	} catch {}
	return false;
}

export function findIndexedReturnType(
	workspaceRoot: string,
	funcName: string,
): { typeName?: string; rawType?: string } | null {
	try {
		const projectStore = getProjectIndexStore(workspaceRoot);
		const hits = projectStore.queryFunctionsByPrefix(funcName, 10);
		const exact = hits.find((h) => h.name === funcName && (h.returnType || h.rawReturnType));
		if (exact) {
			return {
				...(exact.returnType ? { typeName: exact.returnType } : {}),
				...(exact.rawReturnType ? { rawType: exact.rawReturnType } : {}),
			};
		}
	} catch {}
	return null;
}

export type { FunctionDecl };
