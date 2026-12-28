import { Database } from "bun:sqlite";
import type {
	DbColumnInfo,
	DbExplainResult,
	DbForeignKey,
	DbIndexInfo,
	DbQueryResult,
	DbSchemaInfo,
	DbTableInfo,
} from "@thinkrail/contracts";
import {
	type DbDriverSession,
	type DbResolvedConfig,
	hasExplicitLimit,
	isSelectLike,
	stripTrailingSemicolon,
} from "./types";

function quoteIdent(name: string): string {
	return `"${name.replace(/"/g, '""')}"`;
}

export async function connectSqlite(config: DbResolvedConfig): Promise<DbDriverSession> {
	const filePath = config.profile.filePath;
	if (!filePath) throw new Error("SQLite database file path is required.");
	const db = new Database(filePath, { create: true, readwrite: true });
	const versionRow = db.query("SELECT sqlite_version() AS version").get() as {
		version?: string;
	} | null;
	const serverVersion = versionRow?.version ? `SQLite ${versionRow.version}` : "SQLite";

	return {
		serverVersion,
		async ping() {
			const start = performance.now();
			db.query("SELECT 1").get();
			return Math.round(performance.now() - start);
		},
		async inspectSchema(): Promise<DbSchemaInfo> {
			const start = performance.now();
			const objects = db
				.query(
					`SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name`,
				)
				.all() as Array<{ name: string; type: string }>;

			const tables: DbTableInfo[] = [];
			const allForeignKeys: DbForeignKey[] = [];

			for (const obj of objects) {
				const rawCols = db.query(`PRAGMA table_info(${quoteIdent(obj.name)})`).all() as Array<{
					name: string;
					type: string;
					notnull: number;
					dflt_value: string | null;
					pk: number;
				}>;
				const rawFks = db.query(`PRAGMA foreign_key_list(${quoteIdent(obj.name)})`).all() as Array<{
					id: number;
					table: string;
					from: string;
					to: string;
				}>;
				const rawIdx = db.query(`PRAGMA index_list(${quoteIdent(obj.name)})`).all() as Array<{
					name: string;
					unique: number;
				}>;

				const fkByColumn = new Map<string, DbForeignKey>();
				const tableFks: DbForeignKey[] = rawFks.map((fk) => {
					const mapped: DbForeignKey = {
						name: `fk_${obj.name}_${fk.from}_${fk.id}`,
						fromSchema: "main",
						fromTable: obj.name,
						fromColumn: fk.from,
						toSchema: "main",
						toTable: fk.table,
						toColumn: fk.to,
					};
					fkByColumn.set(fk.from, mapped);
					allForeignKeys.push(mapped);
					return mapped;
				});

				const columns: DbColumnInfo[] = rawCols.map((col) => {
					const fk = fkByColumn.get(col.name);
					return {
						name: col.name,
						type: col.type || "TEXT",
						nullable: col.notnull === 0 && col.pk === 0,
						isPrimaryKey: col.pk > 0,
						isForeignKey: fk !== undefined,
						...(col.dflt_value !== null ? { defaultValue: col.dflt_value } : {}),
						...(fk
							? {
									references: {
										schema: fk.toSchema,
										table: fk.toTable,
										column: fk.toColumn,
									},
								}
							: {}),
					};
				});

				const indexes: DbIndexInfo[] = rawIdx.map((idx) => {
					const idxCols = db.query(`PRAGMA index_info(${quoteIdent(idx.name)})`).all() as Array<{
						name: string;
					}>;
					return {
						name: idx.name,
						unique: idx.unique === 1,
						columns: idxCols.map((c) => c.name),
					};
				});

				tables.push({
					schema: "main",
					name: obj.name,
					kind: obj.type === "view" ? "view" : "table",
					columns,
					foreignKeys: tableFks,
					indexes,
				});
			}

			return {
				connectionId: config.profile.id,
				engine: "sqlite",
				database: filePath,
				schemas: ["main"],
				tables,
				foreignKeys: allForeignKeys,
				inspectedAt: Date.now(),
				durationMs: Math.round(performance.now() - start),
			};
		},
		async query(sql, limit, offset): Promise<DbQueryResult> {
			const cleaned = stripTrailingSemicolon(sql);
			const start = performance.now();
			const selectLike = isSelectLike(cleaned);

			if (selectLike) {
				const canPaginate = /^SELECT\b|^WITH\b/i.test(cleaned) && !hasExplicitLimit(cleaned);
				const execSql = canPaginate ? `${cleaned} LIMIT ${limit + 1} OFFSET ${offset}` : cleaned;
				const stmt = db.query(execSql);
				const rawRows = stmt.all() as Array<Record<string, unknown>>;
				const hasMore = canPaginate && rawRows.length > limit;
				const rows = canPaginate ? rawRows.slice(0, limit) : rawRows.slice(0, limit);
				const columns = stmt.columnNames.map((name) => ({ name }));
				return {
					connectionId: config.profile.id,
					engine: "sqlite",
					sql: cleaned,
					columns,
					rows,
					rowCount: rows.length,
					limit,
					offset,
					hasMore,
					durationMs: Math.round(performance.now() - start),
				};
			}

			const result = db.run(cleaned);
			return {
				connectionId: config.profile.id,
				engine: "sqlite",
				sql: cleaned,
				columns: [{ name: "changes" }, { name: "lastInsertRowid" }],
				rows: [
					{
						changes: result.changes,
						lastInsertRowid: String(result.lastInsertRowid),
					},
				],
				rowCount: 1,
				affectedRows: result.changes,
				limit,
				offset,
				hasMore: false,
				durationMs: Math.round(performance.now() - start),
			};
		},
		async explain(sql): Promise<DbExplainResult> {
			const cleaned = stripTrailingSemicolon(sql);
			const start = performance.now();
			const rows = db.query(`EXPLAIN QUERY PLAN ${cleaned}`).all() as Array<{
				id: number;
				parent: number;
				detail: string;
			}>;
			return {
				connectionId: config.profile.id,
				engine: "sqlite",
				sql: cleaned,
				planText: rows.map((row) => `[${row.id}<-${row.parent}] ${row.detail}`).join("\n"),
				planJson: rows,
				durationMs: Math.round(performance.now() - start),
			};
		},
		async close() {
			db.close();
		},
	};
}
