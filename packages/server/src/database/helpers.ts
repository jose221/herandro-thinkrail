import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
	DbColumnDiff,
	DbDetectedConfig,
	DbEngine,
	DbSchemaDiffResult,
	DbSchemaInfo,
	DbTableDiff,
	DbTableInfo,
} from "@thinkrail/contracts";

const MUTATING_SQL_RE =
	/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|GRANT|REVOKE|MERGE|VACUUM|SET|FLUSHDB|FLUSHALL|DEL|HSET|LPUSH|RPUSH|SADD|ZADD|EXPIRE)\b/i;

export function isMutatingDbCommand(sql: string, engine: DbEngine): boolean {
	const stripped = sql
		.replace(/--[^\n]*/g, " ")
		.replace(/\/\*[\s\S]*?\*\//g, " ")
		.replace(/'(?:''|[^'])*'/g, "''")
		.trim();
	if (engine === "redis") {
		const cmd = stripped.split(/\s+/)[0]?.toUpperCase() ?? "";
		return !new Set([
			"GET",
			"MGET",
			"HGET",
			"HGETALL",
			"HLEN",
			"LRANGE",
			"LLEN",
			"SMEMBERS",
			"SCARD",
			"ZRANGE",
			"ZCARD",
			"SCAN",
			"KEYS",
			"TYPE",
			"TTL",
			"EXISTS",
			"INFO",
			"DBSIZE",
			"PING",
		]).has(cmd);
	}
	if (/^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|PRAGMA|VALUES)\b/i.test(stripped)) {
		return /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE)\b/i.test(stripped);
	}
	return MUTATING_SQL_RE.test(stripped);
}

const SENSITIVE_COL_RE =
	/(password|passwd|pwd|secret|token|api[_-]?key|hash|salt|credential|ssn|cvv)/i;

export function redactSensitiveRow(row: Record<string, unknown>): {
	row: Record<string, unknown>;
	redactedKeys: string[];
} {
	const out: Record<string, unknown> = {};
	const redactedKeys: string[] = [];
	for (const [key, value] of Object.entries(row)) {
		if (SENSITIVE_COL_RE.test(key) && value !== null && value !== undefined) {
			out[key] = "••••••••";
			redactedKeys.push(key);
		} else {
			out[key] = value;
		}
	}
	return { row: out, redactedKeys };
}

export function compactDbSchema(schema: DbSchemaInfo): unknown {
	return {
		connectionId: schema.connectionId,
		engine: schema.engine,
		database: schema.database,
		schemas: schema.schemas,
		tables: schema.tables.map((t) => ({
			schema: t.schema,
			name: t.name,
			kind: t.kind,
			...(t.rowCount !== undefined ? { rowCount: t.rowCount } : {}),
			columns: t.columns.map(
				(c) =>
					`${c.name}:${c.type}${c.nullable ? "?" : ""}${c.isPrimaryKey ? " PK" : ""}${c.isForeignKey && c.references ? ` -> ${c.references.table}.${c.references.column}` : ""}`,
			),
			indexes: t.indexes.map(
				(i) => `${i.unique ? "UNIQUE " : ""}${i.name}(${i.columns.join(",")})`,
			),
		})),
		durationMs: schema.durationMs,
	};
}

function tableKey(table: DbTableInfo): string {
	return `${table.schema}.${table.name}`.toLowerCase();
}

function quoteIdent(ident: string, engine: DbEngine): string {
	if (engine === "mysql") return `\`${ident.replace(/`/g, "``")}\``;
	if (engine === "mssql") return `[${ident.replace(/]/g, "]]")}]`;
	return `"${ident.replace(/"/g, '""')}"`;
}

function createTableSql(table: DbTableInfo, engine: DbEngine): string {
	const fq = `${quoteIdent(table.schema, engine)}.${quoteIdent(table.name, engine)}`;
	const cols = table.columns.map((c) => {
		const nullClause = c.nullable ? "NULL" : "NOT NULL";
		const pk = c.isPrimaryKey ? " PRIMARY KEY" : "";
		return `  ${quoteIdent(c.name, engine)} ${c.type} ${nullClause}${pk}`;
	});
	return `CREATE TABLE ${fq} (\n${cols.join(",\n")}\n);`;
}

export function compareDbSchemas(params: {
	source: DbSchemaInfo;
	sourceName: string;
	target: DbSchemaInfo;
	targetName: string;
}): DbSchemaDiffResult {
	const srcMap = new Map(params.source.tables.map((t) => [tableKey(t), t] as const));
	const tgtMap = new Map(params.target.tables.map((t) => [tableKey(t), t] as const));
	const allKeys = [...new Set([...srcMap.keys(), ...tgtMap.keys()])].sort();

	const tables: DbTableDiff[] = [];
	const sqlLines: string[] = [
		`-- Schema diff: ${params.sourceName} -> ${params.targetName}`,
		`-- Generated at ${new Date().toISOString()}`,
		"",
	];
	let missingTables = 0;
	let extraTables = 0;
	let modifiedTables = 0;
	const targetEngine = params.target.engine;

	for (const key of allKeys) {
		const src = srcMap.get(key);
		const tgt = tgtMap.get(key);
		if (src && !tgt) {
			missingTables += 1;
			tables.push({ schema: src.schema, table: src.name, kind: "missing-in-target", columns: [] });
			sqlLines.push(createTableSql(src, targetEngine));
			sqlLines.push("");
			continue;
		}
		if (!src && tgt) {
			extraTables += 1;
			tables.push({ schema: tgt.schema, table: tgt.name, kind: "extra-in-target", columns: [] });
			sqlLines.push(
				`-- Extra table in target (review before dropping): DROP TABLE ${quoteIdent(tgt.schema, targetEngine)}.${quoteIdent(tgt.name, targetEngine)};`,
			);
			sqlLines.push("");
			continue;
		}
		if (!src || !tgt) continue;

		const srcCols = new Map(src.columns.map((c) => [c.name.toLowerCase(), c] as const));
		const tgtCols = new Map(tgt.columns.map((c) => [c.name.toLowerCase(), c] as const));
		const colKeys = [...new Set([...srcCols.keys(), ...tgtCols.keys()])].sort();
		const colDiffs: DbColumnDiff[] = [];
		const fq = `${quoteIdent(tgt.schema, targetEngine)}.${quoteIdent(tgt.name, targetEngine)}`;

		for (const ck of colKeys) {
			const sc = srcCols.get(ck);
			const tc = tgtCols.get(ck);
			if (sc && !tc) {
				colDiffs.push({
					column: sc.name,
					kind: "missing-in-target",
					sourceType: sc.type,
					sourceNullable: sc.nullable,
				});
				sqlLines.push(
					`ALTER TABLE ${fq} ADD COLUMN ${quoteIdent(sc.name, targetEngine)} ${sc.type}${sc.nullable ? "" : " NOT NULL"};`,
				);
			} else if (!sc && tc) {
				colDiffs.push({
					column: tc.name,
					kind: "extra-in-target",
					targetType: tc.type,
					targetNullable: tc.nullable,
				});
				sqlLines.push(
					`-- Extra column in target: ALTER TABLE ${fq} DROP COLUMN ${quoteIdent(tc.name, targetEngine)};`,
				);
			} else if (sc && tc) {
				if (sc.type.toLowerCase() !== tc.type.toLowerCase()) {
					colDiffs.push({
						column: sc.name,
						kind: "type-changed",
						sourceType: sc.type,
						targetType: tc.type,
					});
					sqlLines.push(
						`-- Type changed on ${fq}.${quoteIdent(sc.name, targetEngine)}: ${tc.type} -> ${sc.type}`,
					);
				} else if (sc.nullable !== tc.nullable) {
					colDiffs.push({
						column: sc.name,
						kind: "nullable-changed",
						sourceNullable: sc.nullable,
						targetNullable: tc.nullable,
					});
					sqlLines.push(
						`-- Nullability changed on ${fq}.${quoteIdent(sc.name, targetEngine)}: ${tc.nullable ? "NULL" : "NOT NULL"} -> ${sc.nullable ? "NULL" : "NOT NULL"}`,
					);
				}
			}
		}

		if (colDiffs.length > 0) {
			modifiedTables += 1;
			tables.push({ schema: src.schema, table: src.name, kind: "modified", columns: colDiffs });
			sqlLines.push("");
		}
	}

	if (tables.length === 0) {
		sqlLines.push("-- Schemas match cleanly. No migration statements needed.");
	}

	return {
		sourceConnectionId: params.source.connectionId,
		sourceName: params.sourceName,
		targetConnectionId: params.target.connectionId,
		targetName: params.targetName,
		tables,
		summary: { missingTables, extraTables, modifiedTables },
		migrationSql: sqlLines.join("\n").trim(),
		comparedAt: Date.now(),
	};
}

function parseJdbcUrl(url: string): Partial<DbDetectedConfig> | null {
	const m = url.match(
		/jdbc:(postgresql|mysql|sqlserver):\/\/([^/:?#]+)(?::(\d+))?(?:\/([^?;#]+))?/i,
	);
	if (!m?.[1] || !m[2]) return null;
	const proto = m[1].toLowerCase();
	const engine: DbEngine =
		proto === "postgresql" ? "postgres" : proto === "mysql" ? "mysql" : "mssql";
	const database = m[4] ? m[4].replace(/^databaseName=/i, "") : undefined;
	return {
		engine,
		host: m[2],
		...(m[3] ? { port: Number(m[3]) } : {}),
		...(database ? { database } : {}),
	};
}

function parseStandardDbUrl(url: string): Partial<DbDetectedConfig> | null {
	const m = url.match(
		/^(postgres(?:ql)?|mysql|mssql|sqlserver|redis(?:s)?):\/\/(?:([^:@/\s]+)(?::([^@/\s]*))?@)?([^:/?\s]+)(?::(\d+))?(?:\/([^?\s]+))?/i,
	);
	if (!m?.[1] || !m[4]) return null;
	const proto = m[1].toLowerCase();
	const engine: DbEngine = proto.startsWith("postgres")
		? "postgres"
		: proto === "mysql"
			? "mysql"
			: proto.startsWith("redis")
				? "redis"
				: "mssql";
	return {
		engine,
		host: m[4],
		...(m[2] ? { username: decodeURIComponent(m[2]) } : {}),
		...(m[5] ? { port: Number(m[5]) } : {}),
		...(m[6] ? { database: decodeURIComponent(m[6]) } : {}),
		hasPasswordConfigured: Boolean(m[3]),
	};
}

const CANDIDATE_CONFIG_FILES = [
	".env",
	".env.local",
	".env.example",
	"backend/.env",
	"backend/.env.example",
	"backend/src/main/resources/application.yml",
	"backend/src/main/resources/application.yaml",
	"backend/src/main/resources/application.properties",
	"src/main/resources/application.yml",
	"src/main/resources/application.properties",
	"docker-compose.yml",
	"docker-compose.yaml",
	"compose.yml",
	"compose.yaml",
] as const;

/**
 * Safely scans common project config files for database engine/host/port/database metadata.
 * Never returns plaintext passwords or secret values.
 */
export function detectProjectDbConfigs(worktreeRoot: string): DbDetectedConfig[] {
	const results: DbDetectedConfig[] = [];
	const seen = new Set<string>();

	for (const rel of CANDIDATE_CONFIG_FILES) {
		const abs = join(worktreeRoot, rel);
		if (!existsSync(abs)) continue;
		let content: string;
		try {
			content = readFileSync(abs, "utf8").slice(0, 64_000);
		} catch {
			continue;
		}

		// Check JDBC URLs (Spring Boot)
		for (const match of content.matchAll(/jdbc:(?:postgresql|mysql|sqlserver):\/\/[^\s"']+/gi)) {
			const parsed = parseJdbcUrl(match[0]);
			if (!parsed?.engine) continue;
			const key = `${rel}:${parsed.engine}:${parsed.host}:${parsed.port}:${parsed.database}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const userMatch = content.match(/(?:username|user)\s*[:=]\s*["']?([^\s"'$#]+)/i);
			const hasPwd = /(?:password|passwd)\s*[:=]\s*\S+/i.test(content);
			results.push({
				file: rel,
				engine: parsed.engine,
				...(parsed.host ? { host: parsed.host } : {}),
				...(parsed.port ? { port: parsed.port } : {}),
				...(parsed.database ? { database: parsed.database } : {}),
				...(userMatch?.[1] ? { username: userMatch[1] } : {}),
				hasPasswordConfigured: hasPwd,
			});
		}

		// Check standard connection URLs (.env / prisma / node / python)
		for (const match of content.matchAll(
			/(?:postgres(?:ql)?|mysql|mssql|sqlserver|rediss?):\/\/[^\s"']+/gi,
		)) {
			const parsed = parseStandardDbUrl(match[0]);
			if (!parsed?.engine) continue;
			const key = `${rel}:${parsed.engine}:${parsed.host}:${parsed.port}:${parsed.database}`;
			if (seen.has(key)) continue;
			seen.add(key);
			results.push({
				file: rel,
				engine: parsed.engine,
				...(parsed.host ? { host: parsed.host } : {}),
				...(parsed.port ? { port: parsed.port } : {}),
				...(parsed.database ? { database: parsed.database } : {}),
				...(parsed.username ? { username: parsed.username } : {}),
				hasPasswordConfigured: Boolean(parsed.hasPasswordConfigured),
			});
		}

		// Check docker-compose image declarations
		if (rel.includes("compose")) {
			if (/image:\s*["']?postgres/i.test(content)) {
				const db = content.match(/POSTGRES_DB:\s*["']?([^\s"'$]+)/i)?.[1];
				const user = content.match(/POSTGRES_USER:\s*["']?([^\s"'$]+)/i)?.[1];
				results.push({
					file: rel,
					engine: "postgres",
					host: "127.0.0.1",
					port: 5432,
					...(db ? { database: db } : {}),
					...(user ? { username: user } : {}),
					hasPasswordConfigured: /POSTGRES_PASSWORD/i.test(content),
					notes: "Detected from Docker Compose service",
				});
			}
			if (/image:\s*["']?redis/i.test(content)) {
				results.push({
					file: rel,
					engine: "redis",
					host: "127.0.0.1",
					port: 6379,
					database: "0",
					hasPasswordConfigured: /requirepass/i.test(content),
					notes: "Detected from Docker Compose service",
				});
			}
		}
	}

	return results;
}
