import type { DbEngine, DbTableInfo } from "@thinkrail/contracts";

export interface QuerySuggestion {
	label: string;
	kind: "keyword" | "table" | "column";
	detail?: string;
}

export interface QuerySyntaxIssue {
	message: string;
	severity: "error" | "warning";
}

export type ChartType = "bar" | "line" | "area" | "pie" | "donut" | "scatter";
export type ChartAggregate = "count" | "sum" | "avg" | "min" | "max";

export interface QueryToken {
	text: string;
	kind: "keyword" | "string" | "number" | "comment" | "punct" | "plain";
}

export interface ChartPoint {
	label: string;
	value: number;
}

export interface StructuredQueryOptions {
	table: DbTableInfo;
	columns: string[];
	joinType?: "none" | "INNER JOIN" | "LEFT JOIN" | "RIGHT JOIN";
	joinTable?: DbTableInfo | null;
	joinLeftCol?: string;
	joinRightCol?: string;
	where?: string;
	groupBy?: string;
	aggregate?: "none" | "COUNT(*)" | "SUM" | "AVG" | "MIN" | "MAX";
	aggregateCol?: string;
	orderBy?: string;
	orderDir?: "ASC" | "DESC";
	limit?: number;
}

export function quoteIdent(engine: DbEngine, name: string): string {
	if (engine === "redis") return name;
	if (engine === "mysql") return `\`${name.replace(/`/g, "``")}\``;
	if (engine === "mssql") return `[${name.replace(/]/g, "]]")}]`;
	return `"${name.replace(/"/g, '""')}"`;
}

export function tableRef(engine: DbEngine, table: DbTableInfo): string {
	if (engine === "redis") return table.name;
	if (engine === "sqlite") return quoteIdent(engine, table.name);
	return `${quoteIdent(engine, table.schema)}.${quoteIdent(engine, table.name)}`;
}

export function defaultCountSql(engine: DbEngine, table: DbTableInfo): string {
	if (engine === "redis") return `DBSIZE`;
	return `SELECT COUNT(*) AS total FROM ${tableRef(engine, table)}`;
}

export function defaultJoinSql(
	engine: DbEngine,
	table: DbTableInfo,
	allTables: readonly DbTableInfo[],
): string {
	if (engine === "redis") return `KEYS ${table.name}*`;
	const ref = tableRef(engine, table);
	const fkCol = table.columns.find((c) => c.isForeignKey);
	if (fkCol) {
		const targetBase = fkCol.name.replace(/_id$/i, "");
		const target = allTables.find(
			(t) =>
				t.name !== table.name &&
				(t.name.toLowerCase() === targetBase.toLowerCase() ||
					t.name.toLowerCase() === `${targetBase.toLowerCase()}s`),
		);
		if (target) {
			const pk = target.columns.find((c) => c.isPrimaryKey)?.name ?? "id";
			return `SELECT t1.*, t2.*\nFROM ${ref} t1\nINNER JOIN ${tableRef(engine, target)} t2 ON t1.${quoteIdent(engine, fkCol.name)} = t2.${quoteIdent(engine, pk)}\nLIMIT 100`;
		}
	}
	const other = allTables.find((t) => t.name !== table.name);
	if (other) {
		return `SELECT t1.*, t2.*\nFROM ${ref} t1\nINNER JOIN ${tableRef(engine, other)} t2 ON t1.${quoteIdent(engine, table.columns[0]?.name ?? "id")} = t2.${quoteIdent(engine, other.columns[0]?.name ?? "id")}\nLIMIT 100`;
	}
	return `SELECT *\nFROM ${ref}\nORDER BY 1 DESC\nLIMIT 100`;
}

export function buildStructuredQuery(engine: DbEngine, opts: StructuredQueryOptions): string {
	if (engine === "redis") return `KEYS ${opts.table.name}*`;
	const useAlias = Boolean(opts.joinType && opts.joinType !== "none" && opts.joinTable);
	const q = (col: string) => {
		const bare = col.includes(".") ? col.split(".").slice(1).join(".") : col;
		const alias = useAlias ? (col.startsWith("t2.") ? "t2." : "t1.") : "";
		return `${alias}${quoteIdent(engine, bare)}`;
	};

	const selectParts: string[] = [];
	if (opts.groupBy) selectParts.push(q(opts.groupBy));
	if (opts.aggregate && opts.aggregate !== "none") {
		if (opts.aggregate === "COUNT(*)") {
			selectParts.push("COUNT(*) AS total");
		} else if (opts.aggregateCol) {
			selectParts.push(`${opts.aggregate}(${q(opts.aggregateCol)}) AS agg_value`);
		}
	}
	if (selectParts.length === 0) {
		if (opts.columns.length > 0) {
			selectParts.push(...opts.columns.map((c) => q(c)));
		} else {
			selectParts.push(useAlias ? "t1.*" : "*");
		}
	}

	const topPrefix = engine === "mssql" && opts.limit ? `TOP ${opts.limit} ` : "";
	const lines: string[] = [`SELECT ${topPrefix}${selectParts.join(", ")}`];
	lines.push(`FROM ${tableRef(engine, opts.table)}${useAlias ? " t1" : ""}`);

	if (useAlias && opts.joinTable && opts.joinType) {
		const left = quoteIdent(engine, opts.joinLeftCol || opts.table.columns[0]?.name || "id");
		const right = quoteIdent(engine, opts.joinRightCol || opts.joinTable.columns[0]?.name || "id");
		lines.push(
			`${opts.joinType} ${tableRef(engine, opts.joinTable)} t2 ON t1.${left} = t2.${right}`,
		);
	}

	if (opts.where?.trim()) lines.push(`WHERE ${opts.where.trim()}`);
	if (opts.groupBy) lines.push(`GROUP BY ${q(opts.groupBy)}`);
	if (opts.orderBy) lines.push(`ORDER BY ${q(opts.orderBy)} ${opts.orderDir ?? "DESC"}`);
	if (engine !== "mssql" && opts.limit) lines.push(`LIMIT ${opts.limit}`);

	return lines.join("\n");
}

const SQL_COMMON_KEYWORDS = [
	"SELECT",
	"FROM",
	"WHERE",
	"INNER JOIN",
	"LEFT JOIN",
	"RIGHT JOIN",
	"FULL OUTER JOIN",
	"CROSS JOIN",
	"ON",
	"GROUP BY",
	"HAVING",
	"ORDER BY",
	"ASC",
	"DESC",
	"LIMIT",
	"OFFSET",
	"DISTINCT",
	"AS",
	"AND",
	"OR",
	"NOT",
	"IN",
	"IS NULL",
	"IS NOT NULL",
	"LIKE",
	"ILIKE",
	"BETWEEN",
	"COUNT(*)",
	"SUM(",
	"AVG(",
	"MIN(",
	"MAX(",
	"COALESCE(",
	"CASE WHEN",
	"INSERT INTO",
	"VALUES",
	"UPDATE",
	"SET",
	"DELETE FROM",
	"WITH",
	"UNION ALL",
	"EXISTS",
	"CREATE TABLE",
	"ALTER TABLE",
];

const ENGINE_KEYWORDS: Record<DbEngine, string[]> = {
	postgres: [
		...SQL_COMMON_KEYWORDS,
		"RETURNING",
		"JSONB",
		"CAST(",
		"DATE_TRUNC(",
		"EXPLAIN ANALYZE",
	],
	mysql: [...SQL_COMMON_KEYWORDS, "SHOW TABLES", "DESCRIBE", "IFNULL(", "DATE_FORMAT(", "EXPLAIN"],
	mssql: [...SQL_COMMON_KEYWORDS, "TOP", "NOLOCK", "ISNULL(", "GETDATE()", "CONVERT("],
	sqlite: [...SQL_COMMON_KEYWORDS, "PRAGMA table_info(", "STRFTIME(", "EXPLAIN QUERY PLAN"],
	redis: [
		"GET",
		"SET",
		"DEL",
		"EXISTS",
		"KEYS",
		"SCAN",
		"HGET",
		"HGETALL",
		"HSET",
		"LPUSH",
		"LRANGE",
		"SMEMBERS",
		"ZRANGE",
		"TTL",
		"INFO",
		"DBSIZE",
		"TYPE",
	],
};

export function getQueryCompletions(
	engine: DbEngine,
	sql: string,
	cursorPos: number,
	tables: readonly DbTableInfo[],
): QuerySuggestion[] {
	const before = sql.slice(0, cursorPos);
	const tokenMatch = /([A-Za-z0-9_."`[\]-]+)$/.exec(before);
	const rawToken = tokenMatch?.[1] ?? "";
	if (!rawToken) return [];

	const dotIndex = rawToken.lastIndexOf(".");
	const suggestions: QuerySuggestion[] = [];
	const seen = new Set<string>();
	const push = (item: QuerySuggestion) => {
		const key = `${item.kind}:${item.label.toLowerCase()}`;
		if (seen.has(key)) return;
		seen.add(key);
		suggestions.push(item);
	};

	if (dotIndex >= 0 && engine !== "redis") {
		const prefix = rawToken
			.slice(0, dotIndex)
			.replace(/["`[\]]/g, "")
			.toLowerCase();
		const colPrefix = rawToken
			.slice(dotIndex + 1)
			.replace(/["`[\]]/g, "")
			.toLowerCase();
		const table = tables.find(
			(t) => t.name.toLowerCase() === prefix || `${t.schema}.${t.name}`.toLowerCase() === prefix,
		);
		if (table) {
			for (const col of table.columns) {
				if (!colPrefix || col.name.toLowerCase().startsWith(colPrefix)) {
					push({ label: col.name, kind: "column", detail: col.type });
				}
			}
			return suggestions.slice(0, 12);
		}
	}

	const lower = rawToken.replace(/["`[\]]/g, "").toLowerCase();
	for (const table of tables) {
		if (table.name.toLowerCase().includes(lower)) {
			push({ label: table.name, kind: "table", detail: table.schema });
		}
	}
	for (const table of tables) {
		for (const col of table.columns) {
			if (col.name.toLowerCase().startsWith(lower)) {
				push({ label: col.name, kind: "column", detail: `${table.name} · ${col.type}` });
			}
		}
	}
	for (const kw of ENGINE_KEYWORDS[engine]) {
		if (kw.toLowerCase().startsWith(lower)) {
			push({ label: kw, kind: "keyword" });
		}
	}
	return suggestions.slice(0, 14);
}

export function checkQuerySyntax(engine: DbEngine, sql: string): QuerySyntaxIssue[] {
	const trimmed = sql.trim();
	if (!trimmed || engine === "redis") return [];
	const issues: QuerySyntaxIssue[] = [];

	let singleOpen = false;
	let doubleOpen = false;
	let parenDepth = 0;

	for (let i = 0; i < trimmed.length; i += 1) {
		const ch = trimmed[i];
		const next = trimmed[i + 1];
		if (ch === "'" && !doubleOpen) {
			if (singleOpen && next === "'") {
				i += 1;
				continue;
			}
			singleOpen = !singleOpen;
		} else if (ch === '"' && !singleOpen) {
			doubleOpen = !doubleOpen;
		} else if (!singleOpen && !doubleOpen) {
			if (ch === "(") parenDepth += 1;
			else if (ch === ")") parenDepth -= 1;
			if (parenDepth < 0) {
				issues.push({ message: "Unexpected closing parenthesis ')'", severity: "error" });
				parenDepth = 0;
			}
		}
	}

	if (singleOpen) issues.push({ message: "Unclosed single-quoted string", severity: "error" });
	if (doubleOpen) issues.push({ message: "Unclosed double-quoted identifier", severity: "error" });
	if (parenDepth > 0) {
		issues.push({ message: `Missing ${parenDepth} closing parenthesis ')'`, severity: "error" });
	}
	if (/,\s*(FROM|WHERE|GROUP\s+BY|ORDER\s+BY|LIMIT)\b/i.test(trimmed)) {
		issues.push({ message: "Trailing comma before SQL clause", severity: "warning" });
	}
	return issues;
}

export function aggregateChartRows(
	rows: readonly Record<string, unknown>[],
	xCol: string,
	yCol: string,
	aggregate: ChartAggregate,
): ChartPoint[] {
	if (!xCol || rows.length === 0) return [];
	const buckets = new Map<string, number[]>();
	for (const row of rows) {
		const rawLabel = row[xCol];
		const label = rawLabel === null || rawLabel === undefined ? "NULL" : String(rawLabel);
		const list = buckets.get(label) ?? [];
		if (aggregate === "count") {
			list.push(1);
		} else {
			const num = Number(row[yCol]);
			if (Number.isFinite(num)) list.push(num);
		}
		buckets.set(label, list);
	}
	const points: ChartPoint[] = [];
	for (const [label, values] of buckets.entries()) {
		if (values.length === 0) continue;
		let value = 0;
		if (aggregate === "count") value = values.length;
		else if (aggregate === "sum") value = values.reduce((a, b) => a + b, 0);
		else if (aggregate === "avg") value = values.reduce((a, b) => a + b, 0) / values.length;
		else if (aggregate === "min") value = Math.min(...values);
		else if (aggregate === "max") value = Math.max(...values);
		points.push({ label, value: Math.round(value * 100) / 100 });
	}
	return points.slice(0, 24);
}

const HIGHLIGHT_KEYWORDS = new Set([
	"SELECT",
	"FROM",
	"WHERE",
	"INNER",
	"LEFT",
	"RIGHT",
	"FULL",
	"OUTER",
	"CROSS",
	"JOIN",
	"ON",
	"GROUP",
	"BY",
	"HAVING",
	"ORDER",
	"ASC",
	"DESC",
	"LIMIT",
	"OFFSET",
	"DISTINCT",
	"AS",
	"AND",
	"OR",
	"NOT",
	"IN",
	"IS",
	"NULL",
	"LIKE",
	"ILIKE",
	"BETWEEN",
	"COUNT",
	"SUM",
	"AVG",
	"MIN",
	"MAX",
	"COALESCE",
	"CASE",
	"WHEN",
	"THEN",
	"ELSE",
	"END",
	"INSERT",
	"INTO",
	"VALUES",
	"UPDATE",
	"SET",
	"DELETE",
	"WITH",
	"UNION",
	"ALL",
	"EXISTS",
	"CREATE",
	"ALTER",
	"DROP",
	"TABLE",
	"INDEX",
	"RETURNING",
	"CAST",
	"EXPLAIN",
	"ANALYZE",
	"TRUE",
	"FALSE",
	"TOP",
	"GET",
	"DEL",
	"KEYS",
	"SCAN",
	"HGET",
	"HGETALL",
	"HSET",
	"LPUSH",
	"LRANGE",
	"SMEMBERS",
	"ZRANGE",
	"TTL",
	"INFO",
	"DBSIZE",
]);

export function tokenizeQuery(engine: DbEngine, sql: string): QueryToken[] {
	if (!sql) return [];
	const tokens: QueryToken[] = [];
	const pattern =
		/(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\b\d+(?:\.\d+)?\b|[(),.;=*+\-/<>!]+|[A-Za-z_][A-Za-z0-9_]*|\s+|.)/g;
	for (const match of sql.matchAll(pattern)) {
		const text = match[0];
		if (text.startsWith("--") || text.startsWith("/*")) {
			tokens.push({ text, kind: "comment" });
		} else if (
			(text.startsWith("'") && text.length >= 2) ||
			(engine !== "redis" && text.startsWith('"') && text.length >= 2) ||
			(text.startsWith("`") && text.length >= 2)
		) {
			tokens.push({ text, kind: "string" });
		} else if (/^\d/.test(text)) {
			tokens.push({ text, kind: "number" });
		} else if (/^[(),.;=*+\-/<>!]+$/.test(text)) {
			tokens.push({ text, kind: "punct" });
		} else if (HIGHLIGHT_KEYWORDS.has(text.toUpperCase())) {
			tokens.push({ text, kind: "keyword" });
		} else {
			tokens.push({ text, kind: "plain" });
		}
	}
	return tokens;
}
