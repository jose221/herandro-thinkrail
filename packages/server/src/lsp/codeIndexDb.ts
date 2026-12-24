import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import type {
	CodeIndexLibraryUsage,
	CodeIndexProjectUsage,
	CodeIndexUsageSnapshot,
} from "@thinkrail/contracts";
import type { FunctionDecl, TypeDecl, TypeMember } from "./workspaceTypes";

const SCHEMA_VERSION = "1";
const MAX_DOC_CHARS = 180;
const MAX_SIG_CHARS = 140;
const MAX_OPEN_DBS = 4;
const IDLE_CLOSE_MS = 5 * 60_000;
export const MAX_PROJECT_INDEX_BYTES = 32 * 1024 * 1024;
export const MAX_LIBRARY_INDEX_BYTES = 16 * 1024 * 1024;

export function codeIndexRootDir(): string {
	return process.env.THINKRAIL_CODE_INDEX_DIR
		? resolve(process.env.THINKRAIL_CODE_INDEX_DIR)
		: join(homedir(), ".thinkrail", "code-index");
}

function projectsDir(): string {
	return join(codeIndexRootDir(), "projects");
}

function libsDir(): string {
	return join(codeIndexRootDir(), "libs");
}

function canonicalWorkspaceRoot(workspaceRoot: string): string {
	const abs = resolve(workspaceRoot);
	try {
		return realpathSync(abs);
	} catch {
		return abs;
	}
}

export function projectIndexKey(workspaceRoot: string): string {
	const canon = canonicalWorkspaceRoot(workspaceRoot);
	return createHash("sha256").update(canon).digest("hex").slice(0, 16);
}

export function libraryIndexKey(ecosystem: string, packageName: string, version: string): string {
	const raw = `${ecosystem}__${packageName}__${version}`.toLowerCase();
	const safe = raw.replace(/[^a-z0-9._-]+/g, "_").slice(0, 80);
	const hash = createHash("sha256").update(raw).digest("hex").slice(0, 8);
	return `${safe}_${hash}`;
}

export function computeInitials(name: string): string {
	const out: string[] = [];
	for (let i = 0; i < name.length; i++) {
		const ch = name[i] ?? "";
		const prev = name[i - 1] ?? "";
		if (
			i === 0 ||
			prev === "_" ||
			prev === "-" ||
			(ch >= "A" && ch <= "Z" && !(prev >= "A" && prev <= "Z"))
		) {
			out.push(ch.toLowerCase());
		}
	}
	return out.join("");
}

function dbDiskBytes(dbPath: string): number {
	let total = 0;
	for (const suffix of ["", "-wal", "-shm"]) {
		try {
			total += statSync(`${dbPath}${suffix}`).size;
		} catch {}
	}
	return total;
}

function removeDbFiles(dbPath: string): void {
	for (const suffix of ["", "-wal", "-shm"]) {
		try {
			rmSync(`${dbPath}${suffix}`, { force: true });
		} catch {}
	}
}

function initSchema(db: Database): void {
	db.exec("PRAGMA journal_mode = WAL;");
	db.exec("PRAGMA synchronous = NORMAL;");
	// Strict low-RAM budget: max ~2 MB page cache, zero mmap inflation
	db.exec("PRAGMA cache_size = -2000;");
	db.exec("PRAGMA mmap_size = 0;");
	db.exec("PRAGMA auto_vacuum = INCREMENTAL;");
	db.exec("PRAGMA busy_timeout = 3000;");
	db.exec("PRAGMA foreign_keys = ON;");

	db.exec(`
		CREATE TABLE IF NOT EXISTS meta (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS files (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			path TEXT NOT NULL UNIQUE,
			mtime_ms REAL NOT NULL,
			size INTEGER NOT NULL,
			lang TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS types (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			name_lower TEXT NOT NULL,
			initials TEXT NOT NULL,
			kind INTEGER NOT NULL,
			namespace TEXT,
			parents_json TEXT NOT NULL,
			line INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS members (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			type_id INTEGER NOT NULL REFERENCES types(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			name_lower TEXT NOT NULL,
			kind INTEGER NOT NULL,
			raw_type TEXT,
			type_name TEXT,
			signature TEXT NOT NULL,
			doc TEXT,
			is_static INTEGER NOT NULL DEFAULT 0,
			line INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS functions (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			name_lower TEXT NOT NULL,
			initials TEXT NOT NULL,
			return_type TEXT,
			raw_return_type TEXT,
			signature TEXT NOT NULL,
			doc TEXT,
			is_static INTEGER NOT NULL DEFAULT 0,
			line INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS deps (
			lib_key TEXT PRIMARY KEY,
			ecosystem TEXT NOT NULL,
			package_name TEXT NOT NULL,
			version TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_types_name_lower ON types(name_lower);
		CREATE INDEX IF NOT EXISTS idx_types_name ON types(name);
		CREATE INDEX IF NOT EXISTS idx_types_initials ON types(initials);
		CREATE INDEX IF NOT EXISTS idx_types_file_id ON types(file_id);
		CREATE INDEX IF NOT EXISTS idx_members_type_id ON members(type_id);
		CREATE INDEX IF NOT EXISTS idx_members_name_lower ON members(name_lower);
		CREATE INDEX IF NOT EXISTS idx_functions_name_lower ON functions(name_lower);
		CREATE INDEX IF NOT EXISTS idx_functions_name ON functions(name);
		CREATE INDEX IF NOT EXISTS idx_functions_initials ON functions(initials);
		CREATE INDEX IF NOT EXISTS idx_functions_file_id ON functions(file_id);
	`);

	const row = db.query("SELECT value FROM meta WHERE key = 'schema_version'").get() as {
		value: string;
	} | null;
	if (row && row.value !== SCHEMA_VERSION) {
		db.exec(
			"DELETE FROM members; DELETE FROM types; DELETE FROM functions; DELETE FROM files; DELETE FROM deps;",
		);
	}
	db.query("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(
		SCHEMA_VERSION,
	);
}

interface OpenDbEntry {
	db: Database;
	path: string;
	lastUsedAt: number;
	idleTimer: ReturnType<typeof setTimeout>;
}

const openDbs = new Map<string, OpenDbEntry>();

function closeDbKey(dbPath: string): void {
	const entry = openDbs.get(dbPath);
	if (!entry) return;
	clearTimeout(entry.idleTimer);
	openDbs.delete(dbPath);
	try {
		entry.db.close();
	} catch {}
}

function evictOldestDbIfNeeded(): void {
	if (openDbs.size < MAX_OPEN_DBS) return;
	let oldestPath: string | null = null;
	let oldestTime = Number.POSITIVE_INFINITY;
	for (const [p, entry] of openDbs.entries()) {
		if (entry.lastUsedAt < oldestTime) {
			oldestTime = entry.lastUsedAt;
			oldestPath = p;
		}
	}
	if (oldestPath) closeDbKey(oldestPath);
}

function openIndexDb(dbPath: string): Database {
	const existing = openDbs.get(dbPath);
	if (existing) {
		existing.lastUsedAt = Date.now();
		clearTimeout(existing.idleTimer);
		existing.idleTimer = setTimeout(() => closeDbKey(dbPath), IDLE_CLOSE_MS);
		existing.idleTimer.unref();
		return existing.db;
	}
	evictOldestDbIfNeeded();
	mkdirSync(join(dbPath, ".."), { recursive: true });
	const db = new Database(dbPath, { create: true });
	initSchema(db);
	const timer = setTimeout(() => closeDbKey(dbPath), IDLE_CLOSE_MS);
	timer.unref();
	openDbs.set(dbPath, { db, path: dbPath, lastUsedAt: Date.now(), idleTimer: timer });
	return db;
}

export function closeAllIndexDbs(): void {
	for (const key of [...openDbs.keys()]) {
		closeDbKey(key);
	}
}

export interface StoredFileMeta {
	path: string;
	mtimeMs: number;
	size: number;
	lang: string;
}

export interface IndexedTypeHit {
	name: string;
	kind: number;
	namespace?: string | undefined;
	path: string;
	line: number;
	packageName?: string | undefined;
	isExternal: boolean;
}

export interface IndexedFunctionHit {
	name: string;
	returnType?: string | undefined;
	rawReturnType?: string | undefined;
	signature: string;
	doc?: string | undefined;
	path: string;
	line: number;
	isStatic: boolean;
	packageName?: string | undefined;
	isExternal: boolean;
}

export interface IndexedMemberHit extends TypeMember {
	doc?: string | undefined;
	packageName?: string | undefined;
	isExternal?: boolean | undefined;
}

export class CodeIndexStore {
	readonly dbPath: string;
	readonly isLibrary: boolean;
	readonly packageName?: string | undefined;

	constructor(dbPath: string, options?: { isLibrary?: boolean; packageName?: string | undefined }) {
		this.dbPath = dbPath;
		this.isLibrary = options?.isLibrary ?? false;
		this.packageName = options?.packageName;
	}

	private db(): Database {
		return openIndexDb(this.dbPath);
	}

	setMeta(key: string, value: string): void {
		this.db().query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(key, value);
	}

	getMeta(key: string): string | null {
		const row = this.db().query("SELECT value FROM meta WHERE key = ?").get(key) as {
			value: string;
		} | null;
		return row?.value ?? null;
	}

	sizeBytes(): number {
		return dbDiskBytes(this.dbPath);
	}

	listFiles(): Map<string, { id: number; mtimeMs: number; size: number }> {
		const rows = this.db().query("SELECT id, path, mtime_ms, size FROM files").all() as {
			id: number;
			path: string;
			mtime_ms: number;
			size: number;
		}[];
		const map = new Map<string, { id: number; mtimeMs: number; size: number }>();
		for (const r of rows) {
			map.set(r.path, { id: r.id, mtimeMs: r.mtime_ms, size: r.size });
		}
		return map;
	}

	counts(): { files: number; types: number; members: number; functions: number; deps: number } {
		const db = this.db();
		const files = (db.query("SELECT COUNT(*) AS c FROM files").get() as { c: number }).c;
		const types = (db.query("SELECT COUNT(*) AS c FROM types").get() as { c: number }).c;
		const members = (db.query("SELECT COUNT(*) AS c FROM members").get() as { c: number }).c;
		const functions = (db.query("SELECT COUNT(*) AS c FROM functions").get() as { c: number }).c;
		const deps = (db.query("SELECT COUNT(*) AS c FROM deps").get() as { c: number }).c;
		return { files, types, members, functions, deps };
	}

	deleteFile(relPath: string): void {
		this.db().query("DELETE FROM files WHERE path = ?").run(relPath);
	}

	upsertFile(
		meta: StoredFileMeta,
		types: readonly TypeDecl[],
		functions: readonly FunctionDecl[],
		namespace?: string,
	): void {
		const db = this.db();
		const maxBytes = this.isLibrary ? MAX_LIBRARY_INDEX_BYTES : MAX_PROJECT_INDEX_BYTES;
		if (dbDiskBytes(this.dbPath) > maxBytes) return;

		const tx = db.transaction(() => {
			db.query("DELETE FROM files WHERE path = ?").run(meta.path);
			const fileRes = db
				.query("INSERT INTO files (path, mtime_ms, size, lang) VALUES (?, ?, ?, ?)")
				.run(meta.path, meta.mtimeMs, meta.size, meta.lang);
			const fileId = Number(fileRes.lastInsertRowid);

			const insertType = db.query(
				"INSERT INTO types (file_id, name, name_lower, initials, kind, namespace, parents_json, line) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
			);
			const insertMember = db.query(
				"INSERT INTO members (type_id, name, name_lower, kind, raw_type, type_name, signature, doc, is_static, line) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			);
			const insertFunc = db.query(
				"INSERT INTO functions (file_id, name, name_lower, initials, return_type, raw_return_type, signature, doc, is_static, line) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			);

			for (const t of types) {
				if (!t.name) continue;
				const typeRes = insertType.run(
					fileId,
					t.name,
					t.name.toLowerCase(),
					computeInitials(t.name),
					t.kind,
					t.namespace ?? namespace ?? null,
					JSON.stringify(t.parents),
					t.line,
				);
				const typeId = Number(typeRes.lastInsertRowid);
				for (const m of t.members) {
					if (!m.name) continue;
					insertMember.run(
						typeId,
						m.name,
						m.name.toLowerCase(),
						m.kind,
						m.rawType ?? null,
						m.typeName ?? null,
						m.signature.slice(0, MAX_SIG_CHARS),
						(m.doc ?? m.signature).slice(0, MAX_DOC_CHARS),
						m.isStatic ? 1 : 0,
						m.line,
					);
				}
			}

			for (const f of functions) {
				if (!f.name) continue;
				insertFunc.run(
					fileId,
					f.name,
					f.name.toLowerCase(),
					computeInitials(f.name),
					f.returnType ?? null,
					f.rawReturnType ?? null,
					f.signature.slice(0, MAX_SIG_CHARS),
					f.signature.slice(0, MAX_DOC_CHARS),
					f.isStatic ? 1 : 0,
					f.line,
				);
			}
		});
		tx();
	}

	replaceDeps(
		deps: readonly { libKey: string; ecosystem: string; packageName: string; version: string }[],
	): void {
		const db = this.db();
		const tx = db.transaction(() => {
			db.exec("DELETE FROM deps;");
			const insert = db.query(
				"INSERT OR REPLACE INTO deps (lib_key, ecosystem, package_name, version) VALUES (?, ?, ?, ?)",
			);
			for (const d of deps) {
				insert.run(d.libKey, d.ecosystem, d.packageName, d.version);
			}
		});
		tx();
	}

	listDeps(): { libKey: string; ecosystem: string; packageName: string; version: string }[] {
		const rows = this.db()
			.query("SELECT lib_key, ecosystem, package_name, version FROM deps")
			.all() as {
			lib_key: string;
			ecosystem: string;
			package_name: string;
			version: string;
		}[];
		return rows.map((r) => ({
			libKey: r.lib_key,
			ecosystem: r.ecosystem,
			packageName: r.package_name,
			version: r.version,
		}));
	}

	hasType(typeName: string): boolean {
		const row = this.db()
			.query("SELECT 1 AS ok FROM types WHERE name = ? LIMIT 1")
			.get(typeName) as { ok: number } | null;
		return row !== null;
	}

	getTypeDecls(typeName: string): TypeDecl[] {
		const db = this.db();
		const rows = db
			.query(
				"SELECT t.id, t.name, t.kind, t.namespace, t.parents_json, t.line, f.path FROM types t JOIN files f ON f.id = t.file_id WHERE t.name = ?",
			)
			.all(typeName) as {
			id: number;
			name: string;
			kind: number;
			namespace: string | null;
			parents_json: string;
			line: number;
			path: string;
		}[];
		const out: TypeDecl[] = [];
		const memberQuery = db.query(
			"SELECT name, kind, raw_type, type_name, signature, doc, is_static, line FROM members WHERE type_id = ?",
		);
		for (const r of rows) {
			let parents: string[] = [];
			try {
				parents = JSON.parse(r.parents_json) as string[];
			} catch {}
			const mRows = memberQuery.all(r.id) as {
				name: string;
				kind: number;
				raw_type: string | null;
				type_name: string | null;
				signature: string;
				doc: string | null;
				is_static: number;
				line: number;
			}[];
			out.push({
				name: r.name,
				kind: r.kind,
				...(r.namespace ? { namespace: r.namespace } : {}),
				parents,
				path: r.path,
				line: r.line,
				members: mRows.map((m) => ({
					name: m.name,
					kind: m.kind,
					...(m.raw_type ? { rawType: m.raw_type } : {}),
					...(m.type_name ? { typeName: m.type_name } : {}),
					signature: m.signature,
					...(m.doc && m.doc !== m.signature ? { doc: m.doc } : {}),
					isStatic: m.is_static === 1,
					line: m.line,
					path: r.path,
				})),
			});
		}
		return out;
	}

	queryTypesByPrefix(prefix: string, limit = 40): IndexedTypeHit[] {
		const p = prefix.trim().toLowerCase();
		const rows = p
			? (this.db()
					.query(
						`SELECT t.name, t.kind, t.namespace, t.line, f.path
						 FROM types t JOIN files f ON f.id = t.file_id
						 WHERE t.name_lower LIKE ? OR t.initials LIKE ? OR t.name_lower LIKE ?
						 ORDER BY
						   CASE
						     WHEN t.name_lower LIKE ? THEN 0
						     WHEN t.initials LIKE ? THEN 1
						     ELSE 2
						   END,
						   length(t.name) ASC
						 LIMIT ?`,
					)
					.all(`${p}%`, `${p}%`, `%${p}%`, `${p}%`, `${p}%`, limit) as {
					name: string;
					kind: number;
					namespace: string | null;
					line: number;
					path: string;
				}[])
			: (this.db()
					.query(
						`SELECT t.name, t.kind, t.namespace, t.line, f.path
						 FROM types t JOIN files f ON f.id = t.file_id
						 ORDER BY length(t.name) ASC
						 LIMIT ?`,
					)
					.all(limit) as {
					name: string;
					kind: number;
					namespace: string | null;
					line: number;
					path: string;
				}[]);

		return rows.map((r) => ({
			name: r.name,
			kind: r.kind,
			...(r.namespace ? { namespace: r.namespace } : {}),
			path: r.path,
			line: r.line,
			...(this.packageName ? { packageName: this.packageName } : {}),
			isExternal: this.isLibrary,
		}));
	}

	queryFunctionsByPrefix(prefix: string, limit = 30): IndexedFunctionHit[] {
		const p = prefix.trim().toLowerCase();
		const rows = p
			? (this.db()
					.query(
						`SELECT fn.name, fn.return_type, fn.raw_return_type, fn.signature, fn.doc, fn.is_static, fn.line, f.path
						 FROM functions fn JOIN files f ON f.id = fn.file_id
						 WHERE fn.name_lower LIKE ? OR fn.initials LIKE ? OR fn.name_lower LIKE ?
						 ORDER BY
						   CASE
						     WHEN fn.name_lower LIKE ? THEN 0
						     WHEN fn.initials LIKE ? THEN 1
						     ELSE 2
						   END,
						   length(fn.name) ASC
						 LIMIT ?`,
					)
					.all(`${p}%`, `${p}%`, `%${p}%`, `${p}%`, `${p}%`, limit) as {
					name: string;
					return_type: string | null;
					raw_return_type: string | null;
					signature: string;
					doc: string | null;
					is_static: number;
					line: number;
					path: string;
				}[])
			: (this.db()
					.query(
						`SELECT fn.name, fn.return_type, fn.raw_return_type, fn.signature, fn.doc, fn.is_static, fn.line, f.path
						 FROM functions fn JOIN files f ON f.id = fn.file_id
						 LIMIT ?`,
					)
					.all(limit) as {
					name: string;
					return_type: string | null;
					raw_return_type: string | null;
					signature: string;
					doc: string | null;
					is_static: number;
					line: number;
					path: string;
				}[]);

		return rows.map((r) => ({
			name: r.name,
			...(r.return_type ? { returnType: r.return_type } : {}),
			...(r.raw_return_type ? { rawReturnType: r.raw_return_type } : {}),
			signature: r.signature,
			...(r.doc ? { doc: r.doc } : {}),
			path: r.path,
			line: r.line,
			isStatic: r.is_static === 1,
			...(this.packageName ? { packageName: this.packageName } : {}),
			isExternal: this.isLibrary,
		}));
	}

	vacuum(): void {
		try {
			this.db().exec("PRAGMA incremental_vacuum;");
			this.db().exec("VACUUM;");
		} catch {}
	}

	clearAll(): void {
		const db = this.db();
		db.exec(
			"DELETE FROM members; DELETE FROM types; DELETE FROM functions; DELETE FROM files; DELETE FROM deps;",
		);
		this.vacuum();
	}
}

export function getProjectIndexStore(workspaceRoot: string): CodeIndexStore {
	const key = projectIndexKey(workspaceRoot);
	const dbPath = join(projectsDir(), `${key}.db`);
	const store = new CodeIndexStore(dbPath, { isLibrary: false });
	store.setMeta("workspace_root", canonicalWorkspaceRoot(workspaceRoot));
	return store;
}

export function getLibraryIndexStore(libKey: string, packageName?: string): CodeIndexStore {
	const dbPath = join(libsDir(), `${libKey}.db`);
	return new CodeIndexStore(dbPath, { isLibrary: true, packageName });
}

export function hasLibraryIndex(libKey: string): boolean {
	const dbPath = join(libsDir(), `${libKey}.db`);
	return existsSync(dbPath);
}

export function deleteProjectIndexDb(workspaceRoot: string): void {
	const key = projectIndexKey(workspaceRoot);
	const dbPath = join(projectsDir(), `${key}.db`);
	closeDbKey(dbPath);
	removeDbFiles(dbPath);
}

export function deleteProjectIndexByKey(key: string): void {
	const dbPath = join(projectsDir(), `${key}.db`);
	closeDbKey(dbPath);
	removeDbFiles(dbPath);
}

export function collectCodeIndexUsage(): CodeIndexUsageSnapshot {
	const rootDir = codeIndexRootDir();
	const pDir = projectsDir();
	const lDir = libsDir();

	const projects: CodeIndexProjectUsage[] = [];
	const refCounts = new Map<string, number>();
	let projectsBytes = 0;

	if (existsSync(pDir)) {
		for (const file of readdirSync(pDir)) {
			if (!file.endsWith(".db")) continue;
			const dbPath = join(pDir, file);
			const key = basename(file, ".db");
			const sizeBytes = dbDiskBytes(dbPath);
			projectsBytes += sizeBytes;
			try {
				const store = new CodeIndexStore(dbPath, { isLibrary: false });
				const c = store.counts();
				const wsRoot = store.getMeta("workspace_root") ?? key;
				const updatedAt = Number(store.getMeta("updated_at") ?? "0") || 0;
				for (const d of store.listDeps()) {
					refCounts.set(d.libKey, (refCounts.get(d.libKey) ?? 0) + 1);
				}
				projects.push({
					key,
					workspaceRoot: wsRoot,
					sizeBytes,
					filesCount: c.files,
					typesCount: c.types,
					membersCount: c.members,
					depsCount: c.deps,
					updatedAt,
				});
			} catch {}
		}
	}

	const libraries: CodeIndexLibraryUsage[] = [];
	let librariesBytes = 0;
	let orphanLibrariesCount = 0;
	let orphanLibrariesBytes = 0;

	if (existsSync(lDir)) {
		for (const file of readdirSync(lDir)) {
			if (!file.endsWith(".db")) continue;
			const dbPath = join(lDir, file);
			const key = basename(file, ".db");
			const sizeBytes = dbDiskBytes(dbPath);
			librariesBytes += sizeBytes;
			const referencedBy = refCounts.get(key) ?? 0;
			if (referencedBy === 0) {
				orphanLibrariesCount++;
				orphanLibrariesBytes += sizeBytes;
			}
			try {
				const store = new CodeIndexStore(dbPath, { isLibrary: true });
				const c = store.counts();
				libraries.push({
					key,
					ecosystem: store.getMeta("ecosystem") ?? "unknown",
					packageName: store.getMeta("package_name") ?? key,
					version: store.getMeta("version") ?? "",
					sizeBytes,
					typesCount: c.types,
					membersCount: c.members,
					referencedBy,
					updatedAt: Number(store.getMeta("updated_at") ?? "0") || 0,
				});
			} catch {}
		}
	}

	projects.sort((a, b) => b.sizeBytes - a.sizeBytes);
	libraries.sort((a, b) => b.sizeBytes - a.sizeBytes);

	return {
		rootDir,
		totalBytes: projectsBytes + librariesBytes,
		projectsBytes,
		librariesBytes,
		orphanLibrariesCount,
		orphanLibrariesBytes,
		projects,
		libraries,
	};
}

export function pruneOrphanLibraryIndexes(): number {
	const usage = collectCodeIndexUsage();
	let removed = 0;
	for (const lib of usage.libraries) {
		if (lib.referencedBy > 0) continue;
		const dbPath = join(libsDir(), `${lib.key}.db`);
		closeDbKey(dbPath);
		removeDbFiles(dbPath);
		removed++;
	}
	return removed;
}

export function clearAllCodeIndexes(): void {
	closeAllIndexDbs();
	try {
		rmSync(codeIndexRootDir(), { recursive: true, force: true });
	} catch {}
}
