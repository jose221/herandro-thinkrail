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

export async function connectPostgres(config: DbResolvedConfig): Promise<DbDriverSession> {
	const pg = await import("pg");
	const PoolCtor = pg.Pool ?? pg.default?.Pool;
	const pool = new PoolCtor(
		config.url
			? {
					connectionString: injectUrlPassword(config.url, config.password),
					max: 4,
					idleTimeoutMillis: 60_000,
					connectionTimeoutMillis: 10_000,
					...(config.profile.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
				}
			: {
					host: config.host,
					port: config.port,
					database: config.profile.database || "postgres",
					user: config.profile.username || undefined,
					password: config.password,
					max: 4,
					idleTimeoutMillis: 60_000,
					connectionTimeoutMillis: 10_000,
					...(config.profile.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
				},
	);

	let serverVersion: string | undefined;
	try {
		const res = await pool.query<{ version: string }>("SELECT version()");
		serverVersion = res.rows[0]?.version?.split(" on ")[0];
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
			const schemaFilterClause = schemaFilter
				? "AND t.table_schema = $1"
				: "AND t.table_schema NOT IN ('pg_catalog', 'information_schema')";
			const params = schemaFilter ? [schemaFilter] : [];

			const schemasRes = await pool.query<{ schema_name: string }>(
				`SELECT schema_name FROM information_schema.schemata
				 WHERE schema_name NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
				 ORDER BY schema_name`,
			);

			const tablesRes = await pool.query<{
				table_schema: string;
				table_name: string;
				table_type: string;
			}>(
				`SELECT t.table_schema, t.table_name, t.table_type
				 FROM information_schema.tables t
				 WHERE t.table_type IN ('BASE TABLE', 'VIEW') ${schemaFilterClause}
				 ORDER BY t.table_schema, t.table_name`,
				params,
			);

			const colsRes = await pool.query<{
				table_schema: string;
				table_name: string;
				column_name: string;
				data_type: string;
				is_nullable: string;
				column_default: string | null;
			}>(
				`SELECT c.table_schema, c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_default
				 FROM information_schema.columns c
				 JOIN information_schema.tables t
				   ON t.table_schema = c.table_schema AND t.table_name = c.table_name
				 WHERE t.table_type IN ('BASE TABLE', 'VIEW') ${schemaFilterClause}
				 ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
				params,
			);

			const pkRes = await pool.query<{
				table_schema: string;
				table_name: string;
				column_name: string;
			}>(
				`SELECT tc.table_schema, tc.table_name, kcu.column_name
				 FROM information_schema.table_constraints tc
				 JOIN information_schema.key_column_usage kcu
				   ON tc.constraint_name = kcu.constraint_name
				  AND tc.table_schema = kcu.table_schema
				  AND tc.table_name = kcu.table_name
				 WHERE tc.constraint_type = 'PRIMARY KEY'`,
			);

			const fkRes = await pool.query<{
				constraint_name: string;
				from_schema: string;
				from_table: string;
				from_column: string;
				to_schema: string;
				to_table: string;
				to_column: string;
			}>(
				`SELECT
					tc.constraint_name,
					tc.table_schema AS from_schema,
					tc.table_name AS from_table,
					kcu.column_name AS from_column,
					ccu.table_schema AS to_schema,
					ccu.table_name AS to_table,
					ccu.column_name AS to_column
				 FROM information_schema.table_constraints tc
				 JOIN information_schema.key_column_usage kcu
				   ON tc.constraint_name = kcu.constraint_name
				  AND tc.table_schema = kcu.table_schema
				 JOIN information_schema.constraint_column_usage ccu
				   ON ccu.constraint_name = tc.constraint_name
				  AND ccu.constraint_schema = tc.table_schema
				 WHERE tc.constraint_type = 'FOREIGN KEY'`,
			);

			const idxRes = await pool.query<{
				schemaname: string;
				tablename: string;
				indexname: string;
				indexdef: string;
			}>(
				`SELECT schemaname, tablename, indexname, indexdef
				 FROM pg_indexes
				 WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`,
			);

			const pkSet = new Set(
				pkRes.rows.map((r) => `${r.table_schema}.${r.table_name}.${r.column_name}`),
			);
			const fkList: DbForeignKey[] = fkRes.rows.map((r) => ({
				name: r.constraint_name,
				fromSchema: r.from_schema,
				fromTable: r.from_table,
				fromColumn: r.from_column,
				toSchema: r.to_schema,
				toTable: r.to_table,
				toColumn: r.to_column,
			}));
			const fkByCol = new Map<string, DbForeignKey>();
			for (const fk of fkList) {
				fkByCol.set(`${fk.fromSchema}.${fk.fromTable}.${fk.fromColumn}`, fk);
			}

			const colsByTable = new Map<string, DbColumnInfo[]>();
			for (const c of colsRes.rows) {
				const key = `${c.table_schema}.${c.table_name}`;
				const fk = fkByCol.get(`${key}.${c.column_name}`);
				const list = colsByTable.get(key) ?? [];
				list.push({
					name: c.column_name,
					type: c.data_type,
					nullable: c.is_nullable === "YES",
					isPrimaryKey: pkSet.has(`${key}.${c.column_name}`),
					isForeignKey: fk !== undefined,
					...(c.column_default !== null ? { defaultValue: c.column_default } : {}),
					...(fk
						? { references: { schema: fk.toSchema, table: fk.toTable, column: fk.toColumn } }
						: {}),
				});
				colsByTable.set(key, list);
			}

			const idxByTable = new Map<string, DbIndexInfo[]>();
			for (const idx of idxRes.rows) {
				const key = `${idx.schemaname}.${idx.tablename}`;
				const list = idxByTable.get(key) ?? [];
				const colMatch = /\(([^)]+)\)/.exec(idx.indexdef);
				const columns = colMatch?.[1]
					? colMatch[1].split(",").map((part) => part.trim().replace(/"/g, ""))
					: [];
				list.push({
					name: idx.indexname,
					unique: /\bUNIQUE\b/i.test(idx.indexdef),
					columns,
				});
				idxByTable.set(key, list);
			}

			const tables: DbTableInfo[] = tablesRes.rows.map((t) => {
				const key = `${t.table_schema}.${t.table_name}`;
				return {
					schema: t.table_schema,
					name: t.table_name,
					kind: t.table_type === "VIEW" ? "view" : "table",
					columns: colsByTable.get(key) ?? [],
					foreignKeys: fkList.filter(
						(fk) => fk.fromSchema === t.table_schema && fk.fromTable === t.table_name,
					),
					indexes: idxByTable.get(key) ?? [],
				};
			});

			return {
				connectionId: config.profile.id,
				engine: "postgres",
				database: config.profile.database || "postgres",
				schemas: schemasRes.rows.map((r) => r.schema_name),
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
			const result = await pool.query(execSql);
			const allRows = (result.rows ?? []) as Array<Record<string, unknown>>;
			const hasMore = canPaginate && allRows.length > limit;
			const rows = allRows.slice(0, limit);
			const columns = (result.fields ?? []).map((f) => ({ name: f.name }));

			return {
				connectionId: config.profile.id,
				engine: "postgres",
				sql: cleaned,
				columns,
				rows,
				rowCount: rows.length,
				...(typeof result.rowCount === "number" && !selectLike
					? { affectedRows: result.rowCount }
					: {}),
				limit,
				offset,
				hasMore,
				durationMs: Math.round(performance.now() - start),
				...(result.command ? { command: result.command } : {}),
			};
		},
		async explain(sql, analyze): Promise<DbExplainResult> {
			const cleaned = stripTrailingSemicolon(sql);
			const start = performance.now();
			const flag = analyze ? "ANALYZE true, BUFFERS true, " : "";
			const jsonRes = await pool.query(`EXPLAIN (${flag}FORMAT JSON) ${cleaned}`);
			const textRes = await pool.query<Record<string, string>>(
				`EXPLAIN ${analyze ? "ANALYZE " : ""}${cleaned}`,
			);
			const planText = textRes.rows
				.map((row) => Object.values(row)[0] ?? "")
				.filter(Boolean)
				.join("\n");
			return {
				connectionId: config.profile.id,
				engine: "postgres",
				sql: cleaned,
				planText,
				planJson: jsonRes.rows[0]?.["QUERY PLAN"],
				durationMs: Math.round(performance.now() - start),
			};
		},
		async close() {
			await pool.end();
		},
	};
}
