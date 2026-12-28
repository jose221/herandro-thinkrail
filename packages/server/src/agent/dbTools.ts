import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	deleteDbConnection,
	disconnectDb,
	explainDbQuery,
	inspectDbSchema,
	listDbConnectionItems,
	listDbHistory,
	runDbQuery,
	saveDbConnection,
	testDbConnection,
} from "../database";
import { listSshHosts } from "../ssh";
import { publishToolReveal } from "./toolReveal";
import { workspaceIdAt } from "./workspaceTools";

const EngineSchema = Type.Union([
	Type.Literal("postgres"),
	Type.Literal("mysql"),
	Type.Literal("mssql"),
	Type.Literal("sqlite"),
	Type.Literal("redis"),
]);

const ModeSchema = Type.Union([
	Type.Literal("localhost"),
	Type.Literal("direct"),
	Type.Literal("ssh"),
]);

const EmptySchema = Type.Object({});

const IdSchema = Type.Object({
	connectionId: Type.String({
		minLength: 1,
		description: "Global database connection id from db_list_connections.",
	}),
});

const CreateSchema = Type.Object({
	id: Type.Optional(Type.String({ description: "Existing connection id to update." })),
	name: Type.String({ minLength: 1, maxLength: 120 }),
	engine: EngineSchema,
	mode: ModeSchema,
	useUrl: Type.Optional(Type.Boolean()),
	url: Type.Optional(Type.String()),
	host: Type.Optional(Type.String()),
	port: Type.Optional(Type.Integer({ minimum: 1, maximum: 65_535 })),
	database: Type.Optional(Type.String()),
	username: Type.Optional(Type.String()),
	password: Type.Optional(
		Type.String({ description: "Stored write-only in the host secret store." }),
	),
	ssl: Type.Optional(Type.Boolean()),
	filePath: Type.Optional(Type.String({ description: "SQLite file path." })),
	sshHostAlias: Type.Optional(
		Type.String({ description: "Existing SSH host alias (from ssh_list_hosts) for mode='ssh'." }),
	),
	sshLocalPort: Type.Optional(Type.Integer({ minimum: 1, maximum: 65_535 })),
	comment: Type.Optional(Type.String()),
});

const InspectSchema = Type.Object({
	connectionId: Type.String({ minLength: 1 }),
	schema: Type.Optional(Type.String({ description: "Optional schema/database filter." })),
});

const QuerySchema = Type.Object({
	connectionId: Type.String({ minLength: 1 }),
	sql: Type.String({
		minLength: 1,
		maxLength: 20_000,
		description: "SQL query (or Redis command like 'SCAN *' / 'GET mykey').",
	}),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 1_000 })),
	offset: Type.Optional(Type.Integer({ minimum: 0 })),
});

const ExplainSchema = Type.Object({
	connectionId: Type.String({ minLength: 1 }),
	sql: Type.String({ minLength: 1, maxLength: 20_000 }),
	analyze: Type.Optional(Type.Boolean({ description: "Run EXPLAIN ANALYZE when supported." })),
});

const HistorySchema = Type.Object({
	connectionId: Type.Optional(
		Type.String({ description: "Optional global connection id filter." }),
	),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
});

function json(data: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
		details: data,
	};
}

function revealDatabase(cwd: string): void {
	try {
		publishToolReveal({ tool: "database", workspaceId: workspaceIdAt(cwd) });
	} catch {
		// Database connections are host-global; allow calls outside a worktree.
	}
}

export function dbToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "db_list_connections",
		label: "List Database Connections",
		description:
			"List shared global database connections across all projects (PostgreSQL, MySQL, SQL Server, SQLite, Redis), their connection mode (localhost / direct / ssh), linked SSH bridge alias, and live connection state. Never returns passwords.",
		parameters: EmptySchema,
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json(
				listDbConnectionItems().map(({ profile, status }) => ({
					id: profile.id,
					name: profile.name,
					engine: profile.engine,
					mode: profile.mode,
					host: profile.host,
					port: profile.port,
					database: profile.database,
					username: profile.username,
					useUrl: profile.useUrl,
					...(profile.url ? { url: profile.url } : {}),
					...(profile.filePath ? { filePath: profile.filePath } : {}),
					...(profile.sshHostAlias ? { sshHostAlias: profile.sshHostAlias } : {}),
					...(profile.sshLocalPort ? { sshLocalPort: profile.sshLocalPort } : {}),
					state: status.state,
					...(status.latencyMs !== undefined ? { latencyMs: status.latencyMs } : {}),
					...(status.serverVersion ? { serverVersion: status.serverVersion } : {}),
					...(status.sshTunnelActive !== undefined
						? { sshTunnelActive: status.sshTunnelActive }
						: {}),
				})),
			);
		},
	});

	pi.registerTool({
		name: "db_create_connection",
		label: "Create Database Connection",
		description:
			"Create or update a shared global database connection (reused by all projects so servers are not saturated). Supports mode='localhost', 'direct' (host/port or URL), or 'ssh' (reusing an existing SSH host alias from ssh_list_hosts). Passwords are stored write-only in the host secret store.",
		parameters: CreateSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			let sshHostId: string | undefined;
			if (params.mode === "ssh") {
				if (!params.sshHostAlias) {
					throw new Error("sshHostAlias is required when mode='ssh'.");
				}
				const match = listSshHosts().find(
					(h) => h.alias === params.sshHostAlias || h.id === params.sshHostAlias,
				);
				if (!match) {
					throw new Error(`SSH host alias not found: ${params.sshHostAlias}`);
				}
				sshHostId = match.id;
			}
			const saved = await saveDbConnection({
				...(params.id ? { id: params.id } : {}),
				name: params.name,
				engine: params.engine,
				mode: params.mode,
				...(params.useUrl !== undefined ? { useUrl: params.useUrl } : {}),
				...(params.url ? { url: params.url } : {}),
				...(params.host ? { host: params.host } : {}),
				...(params.port !== undefined ? { port: params.port } : {}),
				...(params.database !== undefined ? { database: params.database } : {}),
				...(params.username !== undefined ? { username: params.username } : {}),
				...(params.password !== undefined ? { password: params.password } : {}),
				...(params.ssl !== undefined ? { ssl: params.ssl } : {}),
				...(params.filePath ? { filePath: params.filePath } : {}),
				...(sshHostId ? { sshHostId } : {}),
				...(params.sshLocalPort !== undefined ? { sshLocalPort: params.sshLocalPort } : {}),
				...(params.comment ? { comment: params.comment } : {}),
			});
			return json(saved);
		},
	});

	pi.registerTool({
		name: "db_delete_connection",
		label: "Delete Database Connection",
		description: "Disconnect and delete a shared global database connection profile.",
		parameters: IdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			await disconnectDb(params.connectionId);
			await deleteDbConnection(params.connectionId);
			return json({ ok: true, connectionId: params.connectionId });
		},
	});

	pi.registerTool({
		name: "db_test_connection",
		label: "Test Database Connection",
		description: "Test connectivity and round-trip latency (ms) for a saved database connection.",
		parameters: IdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json(await testDbConnection({ id: params.connectionId }));
		},
	});

	pi.registerTool({
		name: "db_inspect_schema",
		label: "Inspect Database Schema",
		description:
			"Lazily connect if needed and inspect schemas, tables, views, columns, primary keys, foreign keys, and indexes (or Redis keyspace prefixes).",
		parameters: InspectSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json(await inspectDbSchema(params.connectionId, params.schema));
		},
	});

	pi.registerTool({
		name: "db_query",
		label: "Query Database",
		description:
			"Run a SQL query or Redis command using the single shared global pool for the connection. Supports limit/offset pagination and returns columns, rows, rowCount, hasMore, and durationMs.",
		parameters: QuerySchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json(
				await runDbQuery({
					id: params.connectionId,
					sql: params.sql,
					...(params.limit !== undefined ? { limit: params.limit } : {}),
					...(params.offset !== undefined ? { offset: params.offset } : {}),
					source: "agent",
				}),
			);
		},
	});

	pi.registerTool({
		name: "db_explain",
		label: "Explain Query Performance",
		description:
			"Run EXPLAIN (or EXPLAIN ANALYZE / Redis latency diagnostics) to measure query performance and execution plans.",
		parameters: ExplainSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json(
				await explainDbQuery({
					id: params.connectionId,
					sql: params.sql,
					...(params.analyze !== undefined ? { analyze: params.analyze } : {}),
				}),
			);
		},
	});

	pi.registerTool({
		name: "db_disconnect",
		label: "Disconnect Database",
		description: "Close the shared connection pool for a database connection to free resources.",
		parameters: IdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json(await disconnectDb(params.connectionId));
		},
	});

	pi.registerTool({
		name: "db_history",
		label: "Database Query History",
		description:
			"List recent SQL/Redis queries executed across the shared global pool (by user or agent), including durationMs, rowCount, ok, and error message.",
		parameters: HistorySchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json(
				listDbHistory({
					...(params.connectionId ? { connectionId: params.connectionId } : {}),
					...(params.limit !== undefined ? { limit: params.limit } : {}),
				}),
			);
		},
	});

	pi.registerTool({
		name: "db_console_output",
		label: "Database Console Output",
		description:
			"Read the latest structured database console output (the same execution log, errors, timings, and row counts shown to the user in the Query Console Output tab).",
		parameters: HistorySchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			const entries = listDbHistory({
				...(params.connectionId ? { connectionId: params.connectionId } : {}),
				...(params.limit !== undefined ? { limit: params.limit } : { limit: 20 }),
			});
			return json({
				count: entries.length,
				lines: entries.map((entry) => ({
					time: new Date(entry.executedAt).toISOString(),
					connection: entry.connectionName,
					engine: entry.engine,
					source: entry.source,
					status: entry.ok ? "OK" : "ERROR",
					durationMs: entry.durationMs,
					rowCount: entry.rowCount,
					sql: entry.sql,
					...(entry.error ? { error: entry.error } : {}),
				})),
			});
		},
	});

	pi.registerTool({
		name: "db_open_panel",
		label: "Open Database Panel",
		description: "Reveal the Database Explorer panel in the active workspace.",
		parameters: EmptySchema,
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			revealDatabase(ctx.cwd);
			return json({ ok: true });
		},
	});
}
