import type { DbEngine, DbTableInfo } from "@thinkrail/contracts";

export interface ColumnDraft {
	originalName?: string;
	name: string;
	type: string;
	nullable: boolean;
	defaultValue: string;
	comment: string;
	isDeleted?: boolean;
}

export interface IndexDraft {
	name: string;
	columns: string[];
	unique: boolean;
}

export interface TableModifyInput {
	engine: DbEngine;
	table: DbTableInfo;
	tableComment?: string;
	columns: ColumnDraft[];
	indexesToAdd: IndexDraft[];
	indexesToDrop: string[];
}

export function quoteIdent(engine: DbEngine, ident: string): string {
	const cleaned = ident.trim();
	if (engine === "mysql") return `\`${cleaned.replace(/`/g, "``")}\``;
	if (engine === "mssql") return `[${cleaned.replace(/]/g, "]]")}]`;
	return `"${cleaned.replace(/"/g, '""')}"`;
}

export function qualifiedTable(engine: DbEngine, table: DbTableInfo): string {
	if (engine === "sqlite") return quoteIdent(engine, table.name);
	return `${quoteIdent(engine, table.schema)}.${quoteIdent(engine, table.name)}`;
}

function sqlLiteral(value: string): string {
	return `'${value.replace(/'/g, "''")}'`;
}

export function buildModifyTableSql(input: TableModifyInput): string[] {
	const { engine, table } = input;
	if (engine === "redis") return [];

	const tbl = qualifiedTable(engine, table);
	const statements: string[] = [];

	const originalByName = new Map(table.columns.map((c) => [c.name, c]));

	for (const col of input.columns) {
		const origName = col.originalName;
		if (col.isDeleted && origName) {
			statements.push(`ALTER TABLE ${tbl} DROP COLUMN ${quoteIdent(engine, origName)};`);
			continue;
		}

		const nextName = col.name.trim();
		const nextType = col.type.trim() || "TEXT";
		if (!nextName) continue;

		if (!origName) {
			const nullClause = col.nullable ? "" : " NOT NULL";
			const defaultClause = col.defaultValue.trim() ? ` DEFAULT ${col.defaultValue.trim()}` : "";
			const commentClause =
				engine === "mysql" && col.comment.trim()
					? ` COMMENT ${sqlLiteral(col.comment.trim())}`
					: "";
			statements.push(
				`ALTER TABLE ${tbl} ADD COLUMN ${quoteIdent(engine, nextName)} ${nextType}${nullClause}${defaultClause}${commentClause};`,
			);
			if (engine === "postgres" && col.comment.trim()) {
				statements.push(
					`COMMENT ON COLUMN ${tbl}.${quoteIdent(engine, nextName)} IS ${sqlLiteral(col.comment.trim())};`,
				);
			}
			continue;
		}

		const orig = originalByName.get(origName);
		if (!orig) continue;

		let activeColName = origName;
		if (nextName !== origName) {
			if (engine === "mssql") {
				statements.push(
					`EXEC sp_rename ${sqlLiteral(`${table.schema}.${table.name}.${origName}`)}, ${sqlLiteral(nextName)}, 'COLUMN';`,
				);
			} else if (engine === "mysql") {
				const nullClause = col.nullable ? "NULL" : "NOT NULL";
				const defaultClause = col.defaultValue.trim() ? ` DEFAULT ${col.defaultValue.trim()}` : "";
				const commentClause = col.comment.trim()
					? ` COMMENT ${sqlLiteral(col.comment.trim())}`
					: "";
				statements.push(
					`ALTER TABLE ${tbl} CHANGE COLUMN ${quoteIdent(engine, origName)} ${quoteIdent(engine, nextName)} ${nextType} ${nullClause}${defaultClause}${commentClause};`,
				);
				activeColName = nextName;
				continue;
			} else {
				statements.push(
					`ALTER TABLE ${tbl} RENAME COLUMN ${quoteIdent(engine, origName)} TO ${quoteIdent(engine, nextName)};`,
				);
			}
			activeColName = nextName;
		}

		const typeChanged = nextType.toLowerCase() !== orig.type.toLowerCase();
		const nullChanged = col.nullable !== orig.nullable;
		const defaultChanged = col.defaultValue.trim() !== (orig.defaultValue ?? "").trim();

		if (engine === "postgres") {
			if (typeChanged) {
				statements.push(
					`ALTER TABLE ${tbl} ALTER COLUMN ${quoteIdent(engine, activeColName)} TYPE ${nextType};`,
				);
			}
			if (nullChanged) {
				statements.push(
					`ALTER TABLE ${tbl} ALTER COLUMN ${quoteIdent(engine, activeColName)} ${col.nullable ? "DROP NOT NULL" : "SET NOT NULL"};`,
				);
			}
			if (defaultChanged) {
				statements.push(
					col.defaultValue.trim()
						? `ALTER TABLE ${tbl} ALTER COLUMN ${quoteIdent(engine, activeColName)} SET DEFAULT ${col.defaultValue.trim()};`
						: `ALTER TABLE ${tbl} ALTER COLUMN ${quoteIdent(engine, activeColName)} DROP DEFAULT;`,
				);
			}
			if (col.comment.trim()) {
				statements.push(
					`COMMENT ON COLUMN ${tbl}.${quoteIdent(engine, activeColName)} IS ${sqlLiteral(col.comment.trim())};`,
				);
			}
		} else if (
			engine === "mysql" &&
			(typeChanged || nullChanged || defaultChanged || col.comment.trim())
		) {
			const nullClause = col.nullable ? "NULL" : "NOT NULL";
			const defaultClause = col.defaultValue.trim() ? ` DEFAULT ${col.defaultValue.trim()}` : "";
			const commentClause = col.comment.trim() ? ` COMMENT ${sqlLiteral(col.comment.trim())}` : "";
			statements.push(
				`ALTER TABLE ${tbl} MODIFY COLUMN ${quoteIdent(engine, activeColName)} ${nextType} ${nullClause}${defaultClause}${commentClause};`,
			);
		} else if (engine === "mssql" && (typeChanged || nullChanged)) {
			statements.push(
				`ALTER TABLE ${tbl} ALTER COLUMN ${quoteIdent(engine, activeColName)} ${nextType} ${col.nullable ? "NULL" : "NOT NULL"};`,
			);
		}
	}

	const tableComment = input.tableComment?.trim();
	if (tableComment) {
		if (engine === "postgres") {
			statements.push(`COMMENT ON TABLE ${tbl} IS ${sqlLiteral(tableComment)};`);
		} else if (engine === "mysql") {
			statements.push(`ALTER TABLE ${tbl} COMMENT = ${sqlLiteral(tableComment)};`);
		}
	}

	for (const idxName of input.indexesToDrop) {
		if (engine === "mysql") {
			statements.push(`ALTER TABLE ${tbl} DROP INDEX ${quoteIdent(engine, idxName)};`);
		} else if (engine === "mssql") {
			statements.push(`DROP INDEX ${quoteIdent(engine, idxName)} ON ${tbl};`);
		} else {
			statements.push(`DROP INDEX IF EXISTS ${quoteIdent(engine, idxName)};`);
		}
	}

	for (const idx of input.indexesToAdd) {
		const idxName = idx.name.trim();
		const cols = idx.columns.map((c) => c.trim()).filter(Boolean);
		if (!idxName || cols.length === 0) continue;
		const unique = idx.unique ? "UNIQUE " : "";
		const colList = cols.map((c) => quoteIdent(engine, c)).join(", ");
		statements.push(`CREATE ${unique}INDEX ${quoteIdent(engine, idxName)} ON ${tbl} (${colList});`);
	}

	return statements;
}
