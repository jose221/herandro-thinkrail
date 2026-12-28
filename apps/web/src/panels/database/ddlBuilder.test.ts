import { describe, expect, test } from "bun:test";
import type { DbTableInfo } from "@thinkrail/contracts";
import { buildModifyTableSql } from "./ddlBuilder";
import { computeErPositions } from "./erLayouts";

const sampleTable: DbTableInfo = {
	schema: "public",
	name: "users",
	kind: "table",
	columns: [
		{ name: "id", type: "uuid", nullable: false, isPrimaryKey: true, isForeignKey: false },
		{ name: "email", type: "text", nullable: false, isPrimaryKey: false, isForeignKey: false },
	],
	foreignKeys: [],
	indexes: [{ name: "users_pkey", columns: ["id"], unique: true }],
};

describe("buildModifyTableSql", () => {
	test("generates PostgreSQL add/alter/comment/index statements", () => {
		const sql = buildModifyTableSql({
			engine: "postgres",
			table: sampleTable,
			tableComment: "Core users",
			columns: [
				{
					originalName: "id",
					name: "id",
					type: "uuid",
					nullable: false,
					defaultValue: "",
					comment: "",
				},
				{
					originalName: "email",
					name: "user_email",
					type: "text",
					nullable: true,
					defaultValue: "",
					comment: "Primary login",
				},
				{
					name: "role",
					type: "text",
					nullable: false,
					defaultValue: "'member'",
					comment: "Role name",
				},
			],
			indexesToAdd: [{ name: "idx_users_role", columns: ["role"], unique: false }],
			indexesToDrop: ["users_pkey"],
		});

		expect(sql).toContain('ALTER TABLE "public"."users" RENAME COLUMN "email" TO "user_email";');
		expect(sql).toContain('ALTER TABLE "public"."users" ALTER COLUMN "user_email" DROP NOT NULL;');
		expect(sql).toContain('COMMENT ON COLUMN "public"."users"."user_email" IS \'Primary login\';');
		expect(sql).toContain(
			'ALTER TABLE "public"."users" ADD COLUMN "role" text NOT NULL DEFAULT \'member\';',
		);
		expect(sql).toContain('COMMENT ON TABLE "public"."users" IS \'Core users\';');
		expect(sql).toContain('DROP INDEX IF EXISTS "users_pkey";');
		expect(sql).toContain('CREATE INDEX "idx_users_role" ON "public"."users" ("role");');
	});

	test("generates MySQL backtick-quoted statements", () => {
		const sql = buildModifyTableSql({
			engine: "mysql",
			table: { ...sampleTable, schema: "app" },
			columns: [
				{
					name: "nickname",
					type: "VARCHAR(100)",
					nullable: true,
					defaultValue: "",
					comment: "Display",
				},
			],
			indexesToAdd: [],
			indexesToDrop: ["idx_old"],
		});
		expect(sql).toContain(
			"ALTER TABLE `app`.`users` ADD COLUMN `nickname` VARCHAR(100) COMMENT 'Display';",
		);
		expect(sql).toContain("ALTER TABLE `app`.`users` DROP INDEX `idx_old`;");
	});
});

describe("computeErPositions", () => {
	const tables: DbTableInfo[] = [
		{ ...sampleTable, name: "wide", columns: [...sampleTable.columns, ...sampleTable.columns] },
		{ ...sampleTable, name: "small", columns: sampleTable.columns.slice(0, 1) },
	];

	test("orders cols-asc with fewest columns first", () => {
		const pos = computeErPositions(tables, [], [], "cols-asc");
		expect((pos["public.small"]?.x ?? 999) < (pos["public.wide"]?.x ?? 0)).toBe(true);
	});

	test("produces hexagonal/radial positions for all tables", () => {
		const pos = computeErPositions(tables, [], [], "hex");
		expect(Object.keys(pos).sort()).toEqual(["public.small", "public.wide"]);
	});
});
