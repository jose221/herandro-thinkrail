import type {
	DbConnectionInput,
	DbConnectionListItem,
	DbConnectionProfile,
	DbConnectionStatus,
	DbExplainResult,
	DbQueryResult,
	DbSchemaInfo,
	DbTestResult,
} from "@thinkrail/contracts";
import { listTunnelStatus, requireSshHost, startTunnel } from "../ssh";
import { connectMssql } from "./drivers/mssql";
import { connectMysql } from "./drivers/mysql";
import { connectPostgres } from "./drivers/postgres";
import { connectRedis } from "./drivers/redis";
import { connectSqlite } from "./drivers/sqlite";
import {
	clampLimit,
	clampOffset,
	type DbDriverSession,
	type DbResolvedConfig,
} from "./drivers/types";
import { isMutatingDbCommand, redactSensitiveRow } from "./helpers";
import { appendDbHistory } from "./history";
import { dbSecretStore } from "./secrets";
import { buildProfileFromInput, listDbConnections, requireDbConnection } from "./store";

interface PoolEntry {
	session: DbDriverSession;
	status: DbConnectionStatus;
}

const activePools = new Map<string, PoolEntry>();
const connecting = new Map<string, Promise<PoolEntry>>();
const lastStatus = new Map<string, DbConnectionStatus>();

function disconnectedStatus(id: string, lastError?: string): DbConnectionStatus {
	return {
		connectionId: id,
		state: lastError ? "error" : "disconnected",
		...(lastError ? { lastError } : {}),
	};
}

function redactError(message: string, password?: string): string {
	let cleaned = message;
	if (password && password.length > 0) {
		cleaned = cleaned.split(password).join("••••");
	}
	return cleaned.replace(/(:\/\/[^:@/]+):[^@/]+@/g, "$1:••••@");
}

async function resolveConnectionConfig(
	profile: DbConnectionProfile,
	overridePassword?: string,
	ensureTunnel = true,
): Promise<DbResolvedConfig> {
	const password =
		overridePassword !== undefined && overridePassword.length > 0
			? overridePassword
			: profile.hasPassword
				? ((await dbSecretStore().get(profile.id)) ?? undefined)
				: undefined;

	let host = profile.host;
	let port = profile.port;

	if (profile.mode === "ssh") {
		if (!profile.sshHostId) {
			throw new Error("SSH bridge connection is missing sshHostId.");
		}
		const sshHost = requireSshHost(profile.sshHostId);
		const matchingForward =
			(profile.sshLocalPort
				? sshHost.forwards.find((f) => f.localPort === profile.sshLocalPort)
				: undefined) ?? sshHost.forwards[0];

		if (!matchingForward) {
			throw new Error(
				`SSH host "${sshHost.alias}" has no local port forward configured for this database.`,
			);
		}
		if (ensureTunnel) {
			const statuses = listTunnelStatus();
			const existing = statuses.find((s) => s.hostId === sshHost.id);
			if (existing?.state !== "running") {
				await startTunnel(sshHost.id, "user");
			}
		}
		host = "127.0.0.1";
		port = matchingForward.localPort;
	} else if (profile.mode === "localhost") {
		host = "127.0.0.1";
	}

	return {
		profile,
		host,
		port,
		...(password ? { password } : {}),
		...(profile.useUrl && profile.url ? { url: profile.url } : {}),
	};
}

async function openDriver(config: DbResolvedConfig): Promise<DbDriverSession> {
	switch (config.profile.engine) {
		case "sqlite":
			return connectSqlite(config);
		case "postgres":
			return connectPostgres(config);
		case "mysql":
			return connectMysql(config);
		case "mssql":
			return connectMssql(config);
		case "redis":
			return connectRedis(config);
	}
}

export function listDbConnectionItems(): DbConnectionListItem[] {
	const tunnels = new Map(listTunnelStatus().map((t) => [t.hostId, t.state === "running"]));
	return listDbConnections().map((profile) => {
		const active = activePools.get(profile.id);
		const status: DbConnectionStatus =
			active?.status ?? lastStatus.get(profile.id) ?? disconnectedStatus(profile.id);
		return {
			profile,
			status: {
				...status,
				...(profile.mode === "ssh" && profile.sshHostId
					? { sshTunnelActive: Boolean(tunnels.get(profile.sshHostId)) }
					: {}),
			},
		};
	});
}

export async function connectDb(id: string): Promise<DbConnectionStatus> {
	const entry = await ensureConnected(id);
	return entry.status;
}

async function ensureConnected(id: string): Promise<PoolEntry> {
	const existing = activePools.get(id);
	if (existing) return existing;

	const inflight = connecting.get(id);
	if (inflight) return inflight;

	const promise = (async () => {
		const profile = requireDbConnection(id);
		lastStatus.set(id, { connectionId: id, state: "connecting" });
		let resolvedPassword: string | undefined;
		try {
			const config = await resolveConnectionConfig(profile, undefined, true);
			resolvedPassword = config.password;
			const start = performance.now();
			const session = await openDriver(config);
			const latencyMs = await session.ping().catch(() => Math.round(performance.now() - start));
			const status: DbConnectionStatus = {
				connectionId: id,
				state: "connected",
				latencyMs,
				connectedAt: Date.now(),
				...(session.serverVersion ? { serverVersion: session.serverVersion } : {}),
			};
			const entry: PoolEntry = { session, status };
			activePools.set(id, entry);
			lastStatus.set(id, status);
			return entry;
		} catch (error) {
			const message = redactError(
				error instanceof Error ? error.message : String(error),
				resolvedPassword,
			);
			lastStatus.set(id, disconnectedStatus(id, message));
			throw new Error(message);
		} finally {
			connecting.delete(id);
		}
	})();

	connecting.set(id, promise);
	return promise;
}

export async function disconnectDb(id: string): Promise<DbConnectionStatus> {
	const existing = activePools.get(id);
	activePools.delete(id);
	if (existing) {
		await existing.session.close().catch(() => {});
	}
	const status = disconnectedStatus(id);
	lastStatus.set(id, status);
	return status;
}

export async function disconnectAllDatabases(): Promise<void> {
	const entries = [...activePools.entries()];
	activePools.clear();
	await Promise.all(
		entries.map(async ([id, entry]) => {
			await entry.session.close().catch(() => {});
			lastStatus.set(id, disconnectedStatus(id));
		}),
	);
}

export async function testDbConnection(params: {
	id?: string;
	input?: DbConnectionInput;
}): Promise<DbTestResult> {
	const start = performance.now();
	let profile: DbConnectionProfile;
	let overridePassword: string | undefined;

	if (params.input) {
		const existing = params.input.id ? requireDbConnection(params.input.id) : undefined;
		const built = buildProfileFromInput(params.input, existing);
		profile = built.profile;
		overridePassword = built.passwordToStore;
	} else if (params.id) {
		profile = requireDbConnection(params.id);
	} else {
		throw new Error("Either id or input is required to test a database connection.");
	}

	let session: DbDriverSession | null = null;
	try {
		const config = await resolveConnectionConfig(profile, overridePassword, true);
		session = await openDriver(config);
		const latencyMs = await session.ping();
		return {
			ok: true,
			latencyMs,
			...(session.serverVersion ? { serverVersion: session.serverVersion } : {}),
		};
	} catch (error) {
		return {
			ok: false,
			latencyMs: Math.round(performance.now() - start),
			error: redactError(error instanceof Error ? error.message : String(error), overridePassword),
		};
	} finally {
		if (session) await session.close().catch(() => {});
	}
}

export async function inspectDbSchema(id: string, schema?: string): Promise<DbSchemaInfo> {
	const entry = await ensureConnected(id);
	return entry.session.inspectSchema(schema);
}

export async function runDbQuery(params: {
	id: string;
	sql: string;
	limit?: number;
	offset?: number;
	source?: "user" | "agent";
	dryRun?: boolean;
}): Promise<DbQueryResult> {
	const trimmed = params.sql.trim();
	if (!trimmed) throw new Error("Query cannot be empty.");
	const profile = requireDbConnection(params.id);
	if (profile.readOnly && isMutatingDbCommand(trimmed, profile.engine)) {
		throw new Error(
			`Connection "${profile.name}" is marked Read-Only. Disable Read-Only in connection settings to run mutating statements.`,
		);
	}
	const limit = clampLimit(params.limit);
	const offset = clampOffset(params.offset);
	const start = performance.now();
	try {
		const entry = await ensureConnected(params.id);
		if (params.dryRun && profile.engine !== "redis" && profile.engine !== "mssql") {
			await entry.session.query("BEGIN", 1, 0);
			try {
				const result = await entry.session.query(trimmed, limit, offset);
				await entry.session.query("ROLLBACK", 1, 0).catch(() => {});
				appendDbHistory({
					connectionId: profile.id,
					connectionName: profile.name,
					engine: profile.engine,
					sql: `[DRY-RUN] ${trimmed}`,
					durationMs: result.durationMs,
					rowCount: result.rowCount,
					ok: true,
					source: params.source ?? "user",
				});
				return { ...result, command: `${result.command ?? "QUERY"} (DRY-RUN ROLLED BACK)` };
			} catch (err) {
				await entry.session.query("ROLLBACK", 1, 0).catch(() => {});
				throw err;
			}
		}
		const result = await entry.session.query(trimmed, limit, offset);
		appendDbHistory({
			connectionId: profile.id,
			connectionName: profile.name,
			engine: profile.engine,
			sql: trimmed,
			durationMs: result.durationMs,
			rowCount: result.rowCount,
			ok: true,
			source: params.source ?? "user",
		});
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		appendDbHistory({
			connectionId: profile.id,
			connectionName: profile.name,
			engine: profile.engine,
			sql: trimmed,
			durationMs: Math.round(performance.now() - start),
			rowCount: 0,
			ok: false,
			error: message,
			source: params.source ?? "user",
		});
		throw new Error(message);
	}
}

export async function explainDbQuery(params: {
	id: string;
	sql: string;
	analyze?: boolean;
}): Promise<DbExplainResult> {
	const trimmed = params.sql.trim();
	if (!trimmed) throw new Error("Query cannot be empty.");
	const entry = await ensureConnected(params.id);
	return entry.session.explain(trimmed, Boolean(params.analyze));
}

export async function sampleDbTable(params: {
	id: string;
	schema?: string;
	table: string;
	limit?: number;
}): Promise<{
	connectionId: string;
	schema: string;
	table: string;
	columns: import("@thinkrail/contracts").DbColumnInfo[];
	foreignKeys: import("@thinkrail/contracts").DbForeignKey[];
	rows: Array<Record<string, unknown>>;
	redactedColumns: string[];
}> {
	const profile = requireDbConnection(params.id);
	const schemaInfo = await inspectDbSchema(params.id, params.schema);
	const target = schemaInfo.tables.find(
		(t) =>
			t.name.toLowerCase() === params.table.trim().toLowerCase() &&
			(!params.schema || t.schema.toLowerCase() === params.schema.trim().toLowerCase()),
	);
	if (!target) {
		throw new Error(`Table not found: ${params.schema ? `${params.schema}.` : ""}${params.table}`);
	}
	const sampleLimit = Math.min(Math.max(Math.trunc(params.limit ?? 5), 1), 25);
	const sql =
		profile.engine === "redis"
			? `KEYS ${target.name}`
			: profile.engine === "mssql"
				? `SELECT TOP ${sampleLimit} * FROM [${target.schema}].[${target.name}]`
				: profile.engine === "mysql"
					? `SELECT * FROM \`${target.schema}\`.\`${target.name}\` LIMIT ${sampleLimit}`
					: profile.engine === "sqlite"
						? `SELECT * FROM "${target.name}" LIMIT ${sampleLimit}`
						: `SELECT * FROM "${target.schema}"."${target.name}" LIMIT ${sampleLimit}`;
	const queryRes = await runDbQuery({
		id: params.id,
		sql,
		limit: sampleLimit,
		offset: 0,
		source: "agent",
	});
	const redactedSet = new Set<string>();
	const safeRows = queryRes.rows.map((row) => {
		const { row: safe, redactedKeys } = redactSensitiveRow(row);
		for (const k of redactedKeys) redactedSet.add(k);
		return safe;
	});
	return {
		connectionId: profile.id,
		schema: target.schema,
		table: target.name,
		columns: target.columns,
		foreignKeys: target.foreignKeys,
		rows: safeRows,
		redactedColumns: [...redactedSet].sort(),
	};
}
