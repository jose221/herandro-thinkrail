import { expect, test } from "bun:test";
import type { DbTableInfo } from "@thinkrail/contracts";
import {
	aggregateChartRows,
	buildStructuredQuery,
	checkQuerySyntax,
	defaultJoinSql,
	getQueryCompletions,
	tokenizeQuery,
} from "./queryTools";

const usersTable: DbTableInfo = {
	schema: "public",
	name: "users",
	kind: "table",
	columns: [
		{ name: "id", type: "uuid", nullable: false, isPrimaryKey: true, isForeignKey: false },
		{ name: "email", type: "text", nullable: false, isPrimaryKey: false, isForeignKey: false },
	],
	foreignKeys: [],
	indexes: [],
};

const ordersTable: DbTableInfo = {
	schema: "public",
	name: "orders",
	kind: "table",
	columns: [
		{ name: "id", type: "uuid", nullable: false, isPrimaryKey: true, isForeignKey: false },
		{ name: "user_id", type: "uuid", nullable: false, isPrimaryKey: false, isForeignKey: true },
		{ name: "total", type: "numeric", nullable: false, isPrimaryKey: false, isForeignKey: false },
	],
	foreignKeys: [],
	indexes: [],
};

const tables: DbTableInfo[] = [usersTable, ordersTable];

test("defaultJoinSql builds INNER JOIN using foreign keys", () => {
	const sql = defaultJoinSql("postgres", ordersTable, tables);
	expect(sql).toContain('INNER JOIN "public"."users" t2 ON t1."user_id" = t2."id"');
});

test("buildStructuredQuery supports JOIN, WHERE, GROUP BY, and aggregate", () => {
	const sql = buildStructuredQuery("postgres", {
		table: ordersTable,
		columns: [],
		joinType: "INNER JOIN",
		joinTable: usersTable,
		joinLeftCol: "user_id",
		joinRightCol: "id",
		where: "t1.total > 10",
		groupBy: "t2.email",
		aggregate: "SUM",
		aggregateCol: "t1.total",
		orderBy: "agg_value",
		orderDir: "DESC",
		limit: 20,
	});
	expect(sql).toContain('SUM(t1."total") AS agg_value');
	expect(sql).toContain('INNER JOIN "public"."users" t2 ON t1."user_id" = t2."id"');
	expect(sql).toContain('GROUP BY t2."email"');
	expect(sql).toContain("LIMIT 20");
});

test("getQueryCompletions suggests table columns after dot and keywords", () => {
	const cols = getQueryCompletions("postgres", "SELECT orders.to", 16, tables);
	expect(cols.map((c) => c.label)).toContain("total");
	const kws = getQueryCompletions("redis", "HGE", 3, tables);
	expect(kws.map((c) => c.label)).toContain("HGET");
});

test("checkQuerySyntax flags unclosed quotes, parens, and trailing commas", () => {
	expect(checkQuerySyntax("postgres", "SELECT 'abc")).toHaveLength(1);
	expect(checkQuerySyntax("postgres", "SELECT (1 + 2")).toHaveLength(1);
	expect(checkQuerySyntax("postgres", "SELECT a, FROM users")).toHaveLength(1);
	expect(checkQuerySyntax("postgres", "SELECT id, email FROM users WHERE id = '1'")).toHaveLength(
		0,
	);
});

test("aggregateChartRows aggregates sum and count by label", () => {
	const rows = [
		{ status: "paid", amount: 10 },
		{ status: "paid", amount: 25 },
		{ status: "open", amount: 5 },
	];
	expect(aggregateChartRows(rows, "status", "amount", "sum")).toEqual([
		{ label: "paid", value: 35 },
		{ label: "open", value: 5 },
	]);
	expect(aggregateChartRows(rows, "status", "amount", "count")).toEqual([
		{ label: "paid", value: 2 },
		{ label: "open", value: 1 },
	]);
});

test("tokenizeQuery highlights SQL keywords, strings, numbers, and comments", () => {
	const tokens = tokenizeQuery("postgres", "SELECT 'hi', 42 FROM users -- note");
	expect(tokens.some((t) => t.kind === "keyword" && t.text === "SELECT")).toBe(true);
	expect(tokens.some((t) => t.kind === "string" && t.text === "'hi'")).toBe(true);
	expect(tokens.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
	expect(tokens.some((t) => t.kind === "comment" && t.text === "-- note")).toBe(true);
});
