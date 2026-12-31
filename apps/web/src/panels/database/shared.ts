import type { DbEngine, DbTableInfo } from "@thinkrail/contracts";
import { randomId } from "@/lib";
import { dbDiagramTabId, dbQueryTabId, useAppStore } from "@/store";

export const DB_INPUT_CLASS =
	"h-control-m w-full min-w-0 rounded-md border border-transparent bg-control-bg px-12 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:border-control-border-active focus-visible:bg-container-workspace-bg focus-visible:focus-ring disabled:cursor-not-allowed disabled:bg-control-disabled-bg disabled:text-control-disabled-text";

export const DB_TEXTAREA_CLASS =
	"w-full min-w-0 rounded-md border border-transparent bg-control-bg p-12 text-text-default tr-code-text placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:border-control-border-active focus-visible:bg-container-workspace-bg focus-visible:focus-ring";

export const DB_ENGINE_SHORT: Record<DbEngine, string> = {
	postgres: "PG",
	mysql: "MySQL",
	mssql: "MSSQL",
	sqlite: "SQLite",
	redis: "Redis",
};

export function openDbQueryTab(params: {
	workspaceId: string;
	connectionId: string;
	connectionName: string;
	initialSql?: string;
	title?: string;
}): void {
	const queryKey = randomId("q");
	const title = params.title?.trim() || `${params.connectionName}`;
	useAppStore.getState().openTab(
		{
			kind: "db-query",
			id: dbQueryTabId(params.workspaceId, queryKey),
			workspaceId: params.workspaceId,
			name: title,
			connectionId: params.connectionId,
			...(params.initialSql ? { initialSql: params.initialSql } : {}),
		},
		"keep",
		true,
	);
}

export function openDbDiagramTab(params: {
	workspaceId: string;
	connectionId: string;
	connectionName: string;
	schema?: string;
}): void {
	useAppStore.getState().openTab(
		{
			kind: "db-diagram",
			id: dbDiagramTabId(params.workspaceId, params.connectionId),
			workspaceId: params.workspaceId,
			name: `ER · ${params.connectionName}`,
			connectionId: params.connectionId,
			...(params.schema ? { schema: params.schema } : {}),
		},
		"keep",
		true,
	);
}

export function defaultSelectSql(engine: DbEngine, table: DbTableInfo): string {
	if (engine === "redis") {
		return `KEYS ${table.name}`;
	}
	if (engine === "mssql") {
		return `SELECT TOP 100 * FROM [${table.schema}].[${table.name}]`;
	}
	if (engine === "mysql") {
		return `SELECT * FROM \`${table.schema}\`.\`${table.name}\``;
	}
	if (engine === "sqlite") {
		return `SELECT * FROM "${table.name}"`;
	}
	return `SELECT * FROM "${table.schema}"."${table.name}"`;
}
