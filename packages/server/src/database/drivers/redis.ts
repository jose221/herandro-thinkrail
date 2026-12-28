import type {
	DbExplainResult,
	DbQueryResult,
	DbSchemaInfo,
	DbTableInfo,
} from "@thinkrail/contracts";
import { type DbDriverSession, type DbResolvedConfig, injectUrlPassword } from "./types";

function parseRedisCommand(input: string): string[] {
	const parts: string[] = [];
	const re = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|\S+/g;
	let match = re.exec(input);
	while (match !== null) {
		parts.push(match[1] ?? match[2] ?? match[0]);
		match = re.exec(input);
	}
	return parts;
}

export async function connectRedis(config: DbResolvedConfig): Promise<DbDriverSession> {
	const { default: Redis } = await import("ioredis");
	const dbIndex = Number.parseInt(config.profile.database || "0", 10);
	const client = config.url
		? new Redis(injectUrlPassword(config.url, config.password), {
				lazyConnect: true,
				maxRetriesPerRequest: 2,
				connectTimeout: 10_000,
			})
		: new Redis({
				host: config.host,
				port: config.port,
				username: config.profile.username || undefined,
				password: config.password,
				db: Number.isFinite(dbIndex) && dbIndex >= 0 ? dbIndex : 0,
				lazyConnect: true,
				maxRetriesPerRequest: 2,
				connectTimeout: 10_000,
				...(config.profile.ssl ? { tls: { rejectUnauthorized: false } } : {}),
			});

	await client.connect();
	let serverVersion: string | undefined;
	try {
		const info = await client.info("server");
		const match = /redis_version:([^\r\n]+)/.exec(info);
		serverVersion = match?.[1] ? `Redis ${match[1]}` : "Redis";
	} catch (error) {
		client.disconnect();
		throw error;
	}

	return {
		serverVersion,
		async ping() {
			const start = performance.now();
			await client.ping();
			return Math.round(performance.now() - start);
		},
		async inspectSchema(): Promise<DbSchemaInfo> {
			const start = performance.now();
			const [, keys] = await client.scan("0", "COUNT", 100);
			const prefixCounts = new Map<string, number>();
			for (const key of keys) {
				const prefix = key.includes(":") ? `${key.split(":")[0]}:*` : key;
				prefixCounts.set(prefix, (prefixCounts.get(prefix) ?? 0) + 1);
			}
			const tables: DbTableInfo[] = [...prefixCounts.entries()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([pattern, count]) => ({
					schema: `db${Number.isFinite(dbIndex) ? dbIndex : 0}`,
					name: pattern,
					kind: "redis-keyspace",
					rowCount: count,
					columns: [
						{
							name: "key",
							type: "string",
							nullable: false,
							isPrimaryKey: true,
							isForeignKey: false,
						},
						{
							name: "type",
							type: "string",
							nullable: false,
							isPrimaryKey: false,
							isForeignKey: false,
						},
						{
							name: "ttl",
							type: "integer",
							nullable: false,
							isPrimaryKey: false,
							isForeignKey: false,
						},
						{
							name: "value",
							type: "any",
							nullable: true,
							isPrimaryKey: false,
							isForeignKey: false,
						},
					],
					foreignKeys: [],
					indexes: [],
				}));

			return {
				connectionId: config.profile.id,
				engine: "redis",
				database: `db${Number.isFinite(dbIndex) ? dbIndex : 0}`,
				schemas: [`db${Number.isFinite(dbIndex) ? dbIndex : 0}`],
				tables,
				foreignKeys: [],
				inspectedAt: Date.now(),
				durationMs: Math.round(performance.now() - start),
			};
		},
		async query(rawCommand, limit, offset): Promise<DbQueryResult> {
			const start = performance.now();
			const tokens = parseRedisCommand(rawCommand.trim());
			const cmd = (tokens[0] ?? "PING").toUpperCase();
			const args = tokens.slice(1);

			if (cmd === "SCAN" || cmd === "KEYS") {
				const pattern = args[0] && cmd === "KEYS" ? args[0] : "*";
				const allKeys = await client.keys(pattern);
				const slice = allKeys.slice(offset, offset + limit);
				const rows = await Promise.all(
					slice.map(async (key) => {
						const [type, ttl] = await Promise.all([client.type(key), client.ttl(key)]);
						return { key, type, ttl };
					}),
				);
				return {
					connectionId: config.profile.id,
					engine: "redis",
					sql: rawCommand.trim(),
					columns: [{ name: "key" }, { name: "type" }, { name: "ttl" }],
					rows,
					rowCount: rows.length,
					limit,
					offset,
					hasMore: allKeys.length > offset + limit,
					durationMs: Math.round(performance.now() - start),
					command: cmd,
				};
			}

			const rawResult = await client.call(cmd, ...args);
			let rows: Array<Record<string, unknown>>;
			let columns: Array<{ name: string }>;

			if (Array.isArray(rawResult)) {
				columns = [{ name: "index" }, { name: "value" }];
				rows = rawResult.slice(offset, offset + limit).map((value, i) => ({
					index: offset + i,
					value: typeof value === "object" ? JSON.stringify(value) : String(value ?? ""),
				}));
			} else if (rawResult && typeof rawResult === "object") {
				columns = [{ name: "field" }, { name: "value" }];
				rows = Object.entries(rawResult as Record<string, unknown>)
					.slice(offset, offset + limit)
					.map(([field, value]) => ({ field, value: String(value ?? "") }));
			} else {
				columns = [{ name: "result" }];
				rows = [{ result: rawResult === null ? null : String(rawResult) }];
			}

			return {
				connectionId: config.profile.id,
				engine: "redis",
				sql: rawCommand.trim(),
				columns,
				rows,
				rowCount: rows.length,
				limit,
				offset,
				hasMore: Array.isArray(rawResult) && rawResult.length > offset + limit,
				durationMs: Math.round(performance.now() - start),
				command: cmd,
			};
		},
		async explain(rawCommand): Promise<DbExplainResult> {
			const start = performance.now();
			const info = await client.info("stats");
			const latency = await client.call("LATENCY", "LATEST").catch(() => []);
			const pingMs = await (async () => {
				const p0 = performance.now();
				await client.ping();
				return Math.round(performance.now() - p0);
			})();
			const planText = [
				`Command: ${rawCommand.trim()}`,
				`Round-trip PING: ${pingMs} ms`,
				"",
				info.trim().split("\r\n").slice(0, 12).join("\n"),
			].join("\n");
			return {
				connectionId: config.profile.id,
				engine: "redis",
				sql: rawCommand.trim(),
				planText,
				planJson: { pingMs, latency },
				durationMs: Math.round(performance.now() - start),
			};
		},
		async close() {
			await client.quit().catch(() => client.disconnect());
		},
	};
}
