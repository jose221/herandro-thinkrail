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
	injectUrlPassword,
	isSelectLike,
	stripTrailingSemicolon,
} from "./types";

export async function connectMysql(config: DbResolvedConfig): Promise<DbDriverSession> {
	const mysql = await import("mysql2/promise");
	const pool = mysql.createPool(
		config.url
			? {
					uri: injectUrlPassword(config.url, config.password),
					connectionLimit: 4,
					waitForConnections: true,
					connectTimeout: 10_000,
					...(config.profile.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
				}
			: {
					host: config.host,
					port: config.port,
					...(config.profile.database ? { database: config.profile.database } : {}),
					...(config.profile.username ? { user: config.profile.username } : {}),
					...(config.password !== undefined ? { password: config.password } : {}),
					connectionLimit: 4,
					waitForConnections: true,
					connectTimeout: 10_000,
					...(config.profile.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
				},
	);

	let serverVersion: string | undefined;
	try {
		const [rows] = await pool.query("SELECT VERSION() AS version");
		const first = Array.isArray(rows) ? (rows[0] as { version?: string } | undefined) : undefined;
		serverVersion = first?.version ? `MySQL ${first.version}` : "MySQL";
	} catch (error) {
		await pool.end().catch(() => {});
		throw error;
	}

	return {
		serverVersion,
		async ping() {
			const start = performance.now();
			await pool.query("SELECT 1");
			return Math.round(performance.now() - start);
		},
		async inspectSchema(schemaFilter?: string): Promise<DbSchemaInfo> {
			const start = performance.now();
			const targetDb = schemaFilter || config.profile.database || "";
			const [schemasRaw] = await pool.query(
				`SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA
				 WHERE SCHEMA_NAME NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
				 ORDER BY SCHEMA_NAME`,
			);
			const schemas = (schemasRaw as Array<{ name: string }>).map((r) => r.name);
			const activeSchema = targetDb || schemas[0] || "";
			if (!activeSchema) {
				return {
					connectionId: config.profile.id,
					engine: "mysql",
					database: "",
					schemas,
					tables: [],
					foreignKeys: [],
					inspectedAt: Date.now(),
					durationMs: Math.round(performance.now() - start),
				};
			}

			const [tablesRaw] = await pool.query(
				`SELECT TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, TABLE_TYPE AS tableType, TABLE_ROWS AS tableRows
				 FROM information_schema.TABLES
				 WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
				[activeSchema],
			);
			const [colsRaw] = await pool.query(
				`SELECT TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, COLUMN_NAME AS columnName,
				        COLUMN_TYPE AS dataType, IS_NULLABLE AS isNullable, COLUMN_KEY AS columnKey,
				        COLUMN_DEFAULT AS defaultValue
				 FROM information_schema.COLUMNS
				 WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`,
				[activeSchema],
			);
			const [fksRaw] = await pool.query(
				`SELECT CONSTRAINT_NAME AS constraintName, TABLE_SCHEMA AS fromSchema, TABLE_NAME AS fromTable,
				        COLUMN_NAME AS fromColumn, REFERENCED_TABLE_SCHEMA AS toSchema,
				        REFERENCED_TABLE_NAME AS toTable, REFERENCED_COLUMN_NAME AS toColumn
				 FROM information_schema.KEY_COLUMN_USAGE
				 WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL`,
				[activeSchema],
			);
			const [idxRaw] = await pool.query(
				`SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique, COLUMN_NAME AS columnName
				 FROM information_schema.STATISTICS
				 WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
				[activeSchema],
			);

			const fkList: DbForeignKey[] = (
				fksRaw as Array<{
					constraintName: string;
					fromSchema: string;
					fromTable: string;
					fromColumn: string;
					toSchema: string;
					toTable: string;
					toColumn: string;
				}>
			).map((r) => ({
				name: r.constraintName,
				fromSchema: r.fromSchema,
				fromTable: r.fromTable,
				fromColumn: r.fromColumn,
				toSchema: r.toSchema,
				toTable: r.toTable,
				toColumn: r.toColumn,
			}));
			const fkByCol = new Map<string, DbForeignKey>();
			for (const fk of fkList) {
				fkByCol.set(`${fk.fromSchema}.${fk.fromTable}.${fk.fromColumn}`, fk);
			}

			const colsByTable = new Map<string, DbColumnInfo[]>();
			for (const c of colsRaw as Array<{
				tableSchema: string;
				tableName: string;
				columnName: string;
				dataType: string;
				isNullable: string;
				columnKey: string;
				defaultValue: string | null;
			}>) {
				const key = `${c.tableSchema}.${c.tableName}`;
				const fk = fkByCol.get(`${key}.${c.columnName}`);
				const list = colsByTable.get(key) ?? [];
				list.push({
					name: c.columnName,
					type: c.dataType,
					nullable: c.isNullable === "YES",
					isPrimaryKey: c.columnKey === "PRI",
					isForeignKey: fk !== undefined,
					...(c.defaultValue !== null ? { defaultValue: c.defaultValue } : {}),
					...(fk
						? { references: { schema: fk.toSchema, table: fk.toTable, column: fk.toColumn } }
						: {}),
				});
				colsByTable.set(key, list);
			}

			const idxMap = new Map<string, Map<string, DbIndexInfo>>();
			for (const i of idxRaw as Array<{
				tableName: string;
				indexName: string;
				nonUnique: number;
				columnName: string;
			}>) {
				let tableIndexes = idxMap.get(i.tableName);
				if (!tableIndexes) {
					tableIndexes = new Map();
					idxMap.set(i.tableName, tableIndexes);
				}
				const existing = tableIndexes.get(i.indexName) ?? {
					name: i.indexName,
					columns: [],
					unique: i.nonUnique === 0,
				};
				existing.columns.push(i.columnName);
				tableIndexes.set(i.indexName, existing);
			}

			const tables: DbTableInfo[] = (
				tablesRaw as Array<{
					tableSchema: string;
					tableName: string;
					tableType: string;
					tableRows: number | null;
				}>
			).map((t) => {
				const key = `${t.tableSchema}.${t.tableName}`;
				return {
					schema: t.tableSchema,
					name: t.tableName,
					kind: t.tableType === "VIEW" ? "view" : "table",
					...(typeof t.tableRows === "number" ? { rowCount: t.tableRows } : {}),
					columns: colsByTable.get(key) ?? [],
					foreignKeys: fkList.filter(
						(fk) => fk.fromSchema === t.tableSchema && fk.fromTable === t.tableName,
					),
					indexes: [...(idxMap.get(t.tableName)?.values() ?? [])],
				};
			});

			return {
				connectionId: config.profile.id,
				engine: "mysql",
				database: activeSchema,
				schemas,
				tables,
				foreignKeys: fkList,
				inspectedAt: Date.now(),
				durationMs: Math.round(performance.now() - start),
			};
		},
		async query(sql, limit, offset): Promise<DbQueryResult> {
			const cleaned = stripTrailingSemicolon(sql);
			const start = performance.now();
			const selectLike = isSelectLike(cleaned);
			const canPaginate =
				selectLike && /^(SELECT|WITH)\b/i.test(cleaned) && !hasExplicitLimit(cleaned);
			const execSql = canPaginate ? `${cleaned} LIMIT ${limit + 1} OFFSET ${offset}` : cleaned;
			const [result, fields] = await pool.query(execSql);

			if (Array.isArray(result)) {
				const allRows = result as Array<Record<string, unknown>>;
				const hasMore = canPaginate && allRows.length > limit;
				const rows = allRows.slice(0, limit);
				const columns = Array.isArray(fields)
					? fields.map((f) => ({ name: f.name }))
					: rows[0]
						? Object.keys(rows[0]).map((name) => ({ name }))
						: [];
				return {
					connectionId: config.profile.id,
					engine: "mysql",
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

			const header = result as { affectedRows?: number; insertId?: number };
			return {
				connectionId: config.profile.id,
				engine: "mysql",
				sql: cleaned,
				columns: [{ name: "affectedRows" }, { name: "insertId" }],
				rows: [
					{
						affectedRows: header.affectedRows ?? 0,
						insertId: header.insertId ?? 0,
					},
				],
				rowCount: 1,
				affectedRows: header.affectedRows ?? 0,
				limit,
				offset,
				hasMore: false,
				durationMs: Math.round(performance.now() - start),
			};
		},
		async explain(sql, analyze): Promise<DbExplainResult> {
			const cleaned = stripTrailingSemicolon(sql);
			const start = performance.now();
			const prefix = analyze ? "EXPLAIN ANALYZE" : "EXPLAIN FORMAT=JSON";
			const [rows] = await pool.query(`${prefix} ${cleaned}`);
			let planJson: unknown;
			let planText = "";
			if (Array.isArray(rows) && rows.length > 0) {
				const rawFirst = rows[0] as Record<string, unknown>;
				const value = Object.values(rawFirst)[0];
				if (typeof value === "string") {
					planText = value;
					if (!analyze) {
						try {
							planJson = JSON.parse(value);
						} catch {
							// Keep raw text.
						}
					}
				} else {
					planText = JSON.stringify(rows, null, 2);
					planJson = rows;
				}
			}
			return {
				connectionId: config.profile.id,
				engine: "mysql",
				sql: cleaned,
				planText,
				...(planJson !== undefined ? { planJson } : {}),
				durationMs: Math.round(performance.now() - start),
			};
		},
		async close() {
			await pool.end();
		},
	};
}
