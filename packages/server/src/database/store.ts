import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	DB_DEFAULT_PORTS,
	type DbConnectionInput,
	type DbConnectionMode,
	type DbConnectionProfile,
	type DbEngine,
	type DbEnvironment,
} from "@thinkrail/contracts";
import { dataDir } from "../persistence";
import { findSshHost } from "../ssh";
import { dbSecretStore } from "./secrets";

function connectionsPath(): string {
	return join(dataDir(), "database", "connections.json");
}

function isDbEngine(value: unknown): value is DbEngine {
	return (
		value === "postgres" ||
		value === "mysql" ||
		value === "mssql" ||
		value === "sqlite" ||
		value === "redis"
	);
}

function isDbMode(value: unknown): value is DbConnectionMode {
	return value === "localhost" || value === "direct" || value === "ssh";
}

function isDbEnvironment(value: unknown): value is DbEnvironment {
	return value === "local" || value === "dev" || value === "staging" || value === "prod";
}

function readRaw(): DbConnectionProfile[] {
	const path = connectionsPath();
	if (!existsSync(path)) return [];
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(item): item is DbConnectionProfile =>
				typeof item === "object" &&
				item !== null &&
				typeof (item as DbConnectionProfile).id === "string" &&
				typeof (item as DbConnectionProfile).name === "string" &&
				isDbEngine((item as DbConnectionProfile).engine) &&
				isDbMode((item as DbConnectionProfile).mode),
		);
	} catch {
		return [];
	}
}

function writeRaw(profiles: DbConnectionProfile[]): void {
	const path = connectionsPath();
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify(profiles, null, 2), { mode: 0o600 });
}

function enrichProfile(profile: DbConnectionProfile): DbConnectionProfile {
	if (profile.mode === "ssh" && profile.sshHostId) {
		const host = findSshHost(profile.sshHostId);
		return {
			...profile,
			...(host ? { sshHostAlias: host.alias } : {}),
		};
	}
	return profile;
}

/** Strip credentials from URLs before persisting or exposing to UI/agent. */
export function redactDbUrl(rawUrl: string | undefined): string | undefined {
	if (!rawUrl) return undefined;
	try {
		const parsed = new URL(rawUrl);
		if (parsed.password) {
			parsed.password = "";
		}
		return parsed.toString();
	} catch {
		return rawUrl.replace(/(:\/\/[^:@/]+):[^@/]+@/, "$1@");
	}
}

function extractUrlPassword(rawUrl: string | undefined): string | null {
	if (!rawUrl) return null;
	try {
		const parsed = new URL(rawUrl);
		return parsed.password ? decodeURIComponent(parsed.password) : null;
	} catch {
		return null;
	}
}

export function listDbConnections(): DbConnectionProfile[] {
	return readRaw()
		.map(enrichProfile)
		.sort((a, b) => a.name.localeCompare(b.name));
}

export function findDbConnection(id: string): DbConnectionProfile | undefined {
	const match = readRaw().find((item) => item.id === id);
	return match ? enrichProfile(match) : undefined;
}

export function requireDbConnection(id: string): DbConnectionProfile {
	const match = findDbConnection(id);
	if (!match) {
		throw new Error(`Database connection not found: ${id}`);
	}
	return match;
}

export function buildProfileFromInput(
	input: DbConnectionInput,
	existing?: DbConnectionProfile,
): { profile: DbConnectionProfile; passwordToStore?: string; clearPassword: boolean } {
	const name = input.name.trim();
	if (!name) throw new Error("Connection name is required.");
	const engine = input.engine;
	const mode = input.mode;
	if (!isDbEngine(engine)) throw new Error(`Unsupported database engine: ${String(engine)}`);
	if (!isDbMode(mode)) throw new Error(`Unsupported connection mode: ${String(mode)}`);

	const now = Date.now();
	const id = input.id?.trim() || existing?.id || `db_${randomUUID().slice(0, 12)}`;
	const useUrl = Boolean(input.useUrl);
	const rawUrl = input.url?.trim() || undefined;
	const urlPassword = extractUrlPassword(rawUrl);
	const redactedUrl = redactDbUrl(rawUrl);

	const defaultHost = mode === "localhost" || mode === "ssh" ? "127.0.0.1" : "";
	const host = (input.host ?? existing?.host ?? defaultHost).trim() || defaultHost;
	const port =
		typeof input.port === "number" && Number.isFinite(input.port) && input.port > 0
			? Math.trunc(input.port)
			: DB_DEFAULT_PORTS[engine];

	const database = (
		input.database ??
		existing?.database ??
		(engine === "postgres" ? "postgres" : engine === "redis" ? "0" : "")
	).trim();
	const username = (input.username ?? existing?.username ?? "").trim();
	const filePath = (input.filePath ?? existing?.filePath ?? "").trim() || undefined;
	const sshHostId =
		mode === "ssh" ? (input.sshHostId ?? existing?.sshHostId ?? "").trim() || undefined : undefined;
	const sshLocalPort =
		mode === "ssh"
			? typeof input.sshLocalPort === "number" && input.sshLocalPort > 0
				? Math.trunc(input.sshLocalPort)
				: existing?.sshLocalPort
			: undefined;

	if (engine === "sqlite" && !filePath) {
		throw new Error("SQLite requires a database file path.");
	}
	if (mode === "ssh" && !sshHostId) {
		throw new Error("SSH bridge mode requires selecting an SSH host.");
	}
	if (engine !== "sqlite" && useUrl && !rawUrl) {
		throw new Error("Connection URL is required when URL mode is enabled.");
	}
	if (engine !== "sqlite" && !useUrl && mode === "direct" && !host) {
		throw new Error("Host is required for direct connections.");
	}

	const passwordToStore =
		input.password !== undefined && input.password.length > 0
			? input.password
			: urlPassword && urlPassword.length > 0
				? urlPassword
				: undefined;
	const clearPassword = Boolean(input.clearPassword);
	const hasPassword = clearPassword
		? false
		: passwordToStore !== undefined
			? true
			: (existing?.hasPassword ?? false);

	const rawEnv = input.environment ?? existing?.environment;
	const environment: DbEnvironment = isDbEnvironment(rawEnv)
		? rawEnv
		: mode === "localhost"
			? "local"
			: "dev";
	const readOnly = Boolean(input.readOnly ?? existing?.readOnly ?? false);

	const profile: DbConnectionProfile = {
		id,
		name,
		engine,
		mode,
		useUrl,
		...(redactedUrl ? { url: redactedUrl } : {}),
		host: mode === "localhost" || mode === "ssh" ? "127.0.0.1" : host,
		port: mode === "ssh" && sshLocalPort ? sshLocalPort : port,
		database,
		username,
		hasPassword,
		ssl: Boolean(input.ssl ?? existing?.ssl ?? false),
		environment,
		readOnly,
		...(filePath ? { filePath } : {}),
		...(sshHostId ? { sshHostId } : {}),
		...(sshLocalPort ? { sshLocalPort } : {}),
		...(input.color?.trim() ? { color: input.color.trim() } : {}),
		...(input.comment?.trim() ? { comment: input.comment.trim() } : {}),
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};

	return {
		profile: enrichProfile(profile),
		...(passwordToStore !== undefined ? { passwordToStore } : {}),
		clearPassword,
	};
}

export async function saveDbConnection(input: DbConnectionInput): Promise<DbConnectionProfile> {
	const profiles = readRaw();
	const existing = input.id ? profiles.find((item) => item.id === input.id) : undefined;
	const { profile, passwordToStore, clearPassword } = buildProfileFromInput(input, existing);
	const secrets = dbSecretStore();

	if (clearPassword) {
		await secrets.delete(profile.id);
	} else if (passwordToStore !== undefined) {
		await secrets.set(profile.id, passwordToStore);
	}

	const stored: DbConnectionProfile = {
		...profile,
	};
	delete stored.sshHostAlias;

	const idx = profiles.findIndex((item) => item.id === profile.id);
	if (idx >= 0) {
		profiles[idx] = stored;
	} else {
		profiles.push(stored);
	}
	writeRaw(profiles);
	return enrichProfile(stored);
}

export async function deleteDbConnection(id: string): Promise<void> {
	const profiles = readRaw();
	const next = profiles.filter((item) => item.id !== id);
	writeRaw(next);
	await dbSecretStore().delete(id);
}
