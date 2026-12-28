import type {
	DbColumnInfo,
	DbExplainResult,
	DbForeignKey,
	DbQueryResult,
	DbSchemaInfo,
	DbTableInfo,
} from "@thinkrail/contracts";
import {
	type DbDriverSession,
	type DbResolvedConfig,
	injectUrlPassword,
	isSelectLike,
	stripTrailingSemicolon,
} from "./types";

export async function connectMssql(config: DbResolvedConfig): Promise<DbDriverSession> {
	const mssql = await import("mssql");
	const pool = config.url
		? await mssql.connect(injectUrlPassword(config.url, config.password))
		: await new mssql.ConnectionPool({
				server: config.host,
				port: config.port,
				database: config.profile.database || "master",
				user: config.profile.username || undefined,
				password: config.password,
				pool: { max: 4, min: 0, idleTimeoutMillis: 60_000 },
				options: {
					encrypt: config.profile.ssl,
					trustServerCertificate: true,
					connectTimeout: 10_000,
				},
			}).connect();

	let serverVersion: string | undefined;
	try {
		const verRes = await pool.request().query<{ version: string }>("SELECT @@VERSION AS version");
		serverVersion = verRes.recordset[0]?.version?.split("\n")[0]?.trim();
	} catch (error) {
		await pool.close().catch(() => {});
		throw error;
	}

	return {
		serverVersion,
		async ping() {
			const start = performance.now();
			await pool.request().query("SELECT 1");
			return Math.round(performance.now() - start);
		},
		async inspectSchema(schemaFilter?: string): Promise<DbSchemaInfo> {
			const start = performance.now();
			const tablesRes = await pool.request().query<{
				tableSchema: string;
				tableName: string;
				tableType: string;
			}>(`
				SELECT TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, TABLE_TYPE AS tableType
				FROM INFORMATION_SCHEMA.TABLES
				WHERE TABLE_TYPE IN ('BASE TABLE', 'VIEW')
				${schemaFilter ? `AND TABLE_SCHEMA = '${schemaFilter.replace(/'/g, "''")}'` : ""}
				ORDER BY TABLE_SCHEMA, TABLE_NAME
			`);
			const colsRes = await pool.request().query<{
				tableSchema: string;
				tableName: string;
				columnName: string;
				dataType: string;
				isNullable: string;
				defaultValue: string | null;
			}>(`
				SELECT TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, COLUMN_NAME AS columnName,
				       DATA_TYPE AS dataType, IS_NULLABLE AS isNullable, COLUMN_DEFAULT AS defaultValue
				FROM INFORMATION_SCHEMA.COLUMNS
				ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION
			`);
			const pkRes = await pool.request().query<{
				tableSchema: string;
				tableName: string;
				columnName: string;
			}>(`
				SELECT tc.TABLE_SCHEMA AS tableSchema, tc.TABLE_NAME AS tableName, kcu.COLUMN_NAME AS columnName
				FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
				JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
				  ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
				WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
			`);
			const fkRes = await pool.request().query<{
				name: string;
				fromSchema: string;
				fromTable: string;
				fromColumn: string;
				toSchema: string;
				toTable: string;
				toColumn: string;
			}>(`
				SELECT
					fk.name AS name,
					s1.name AS fromSchema,
					t1.name AS fromTable,
					c1.name AS fromColumn,
					s2.name AS toSchema,
					t2.name AS toTable,
					c2.name AS toColumn
				FROM sys.foreign_keys fk
				JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
				JOIN sys.tables t1 ON fkc.parent_object_id = t1.object_id
				JOIN sys.schemas s1 ON t1.schema_id = s1.schema_id
				JOIN sys.columns c1 ON fkc.parent_object_id = c1.object_id AND fkc.parent_column_id = c1.column_id
				JOIN sys.tables t2 ON fkc.referenced_object_id = t2.object_id
				JOIN sys.schemas s2 ON t2.schema_id = s2.schema_id
				JOIN sys.columns c2 ON fkc.referenced_object_id = c2.object_id AND fkc.referenced_column_id = c2.column_id
			`);

			const pkSet = new Set(
				pkRes.recordset.map((r) => `${r.tableSchema}.${r.tableName}.${r.columnName}`),
			);
			const fkList: DbForeignKey[] = fkRes.recordset;
			const fkByCol = new Map<string, DbForeignKey>();
			for (const fk of fkList) {
				fkByCol.set(`${fk.fromSchema}.${fk.fromTable}.${fk.fromColumn}`, fk);
			}

			const colsByTable = new Map<string, DbColumnInfo[]>();
			for (const c of colsRes.recordset) {
				const key = `${c.tableSchema}.${c.tableName}`;
				const fk = fkByCol.get(`${key}.${c.columnName}`);
				const list = colsByTable.get(key) ?? [];
				list.push({
					name: c.columnName,
					type: c.dataType,
					nullable: c.isNullable === "YES",
					isPrimaryKey: pkSet.has(`${key}.${c.columnName}`),
					isForeignKey: fk !== undefined,
					...(c.defaultValue !== null ? { defaultValue: c.defaultValue } : {}),
					...(fk
						? { references: { schema: fk.toSchema, table: fk.toTable, column: fk.toColumn } }
						: {}),
				});
				colsByTable.set(key, list);
			}

			const schemasSet = new Set<string>();
			const tables: DbTableInfo[] = tablesRes.recordset.map((t) => {
				schemasSet.add(t.tableSchema);
				const key = `${t.tableSchema}.${t.tableName}`;
				return {
					schema: t.tableSchema,
					name: t.tableName,
					kind: t.tableType === "VIEW" ? "view" : "table",
					columns: colsByTable.get(key) ?? [],
					foreignKeys: fkList.filter(
						(fk) => fk.fromSchema === t.tableSchema && fk.fromTable === t.tableName,
					),
					indexes: [],
				};
			});

			return {
				connectionId: config.profile.id,
				engine: "mssql",
				database: config.profile.database || "master",
				schemas: [...schemasSet].sort(),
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
			const res = await pool.request().query(cleaned);
			const rawRows = (res.recordset ?? []) as Array<Record<string, unknown>>;
			const sliced = selectLike ? rawRows.slice(offset, offset + limit) : rawRows;
			const hasMore = selectLike && rawRows.length > offset + limit;
			const columns =
				sliced[0] !== undefined
					? Object.keys(sliced[0]).map((name) => ({ name }))
					: res.recordset?.columns
						? Object.keys(res.recordset.columns).map((name) => ({ name }))
						: [];

			return {
				connectionId: config.profile.id,
				engine: "mssql",
				sql: cleaned,
				columns,
				rows: sliced,
				rowCount: sliced.length,
				...(!selectLike ? { affectedRows: res.rowsAffected.reduce((a, b) => a + b, 0) } : {}),
				limit,
				offset,
				hasMore,
				durationMs: Math.round(performance.now() - start),
			};
		},
		async explain(sql): Promise<DbExplainResult> {
			const cleaned = stripTrailingSemicolon(sql);
			const start = performance.now();
			const req = pool.request();
			await req.batch("SET SHOWPLAN_TEXT ON");
			let planText = "";
			try {
				const res = await pool.request().query(cleaned);
				planText = (res.recordset ?? [])
					.map((row) => Object.values(row as Record<string, unknown>).join(" "))
					.join("\n");
			} finally {
				await pool
					.request()
					.batch("SET SHOWPLAN_TEXT OFF")
					.catch(() => {});
			}
			return {
				connectionId: config.profile.id,
				engine: "mssql",
				sql: cleaned,
				planText: planText || "No plan rows returned.",
				durationMs: Math.round(performance.now() - start),
			};
		},
		async close() {
			await pool.close();
		},
	};
}
