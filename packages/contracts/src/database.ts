export type DbEngine = "postgres" | "mysql" | "mssql" | "sqlite" | "redis";

export type DbConnectionMode = "localhost" | "direct" | "ssh";

export type DbConnectionState = "disconnected" | "connecting" | "connected" | "error";

export type DbEnvironment = "local" | "dev" | "staging" | "prod";

export const DB_ENVIRONMENT_LABELS: Record<DbEnvironment, string> = {
	local: "Local",
	dev: "Dev",
	staging: "Staging",
	prod: "Prod",
};

export const DB_DEFAULT_PORTS: Record<DbEngine, number> = {
	postgres: 5432,
	mysql: 3306,
	mssql: 1433,
	sqlite: 0,
	redis: 6379,
};

export const DB_ENGINE_LABELS: Record<DbEngine, string> = {
	postgres: "PostgreSQL",
	mysql: "MySQL",
	mssql: "SQL Server",
	sqlite: "SQLite",
	redis: "Redis",
};

export interface DbConnectionProfile {
	id: string;
	name: string;
	engine: DbEngine;
	mode: DbConnectionMode;
	useUrl: boolean;
	url?: string;
	host: string;
	port: number;
	database: string;
	username: string;
	hasPassword: boolean;
	ssl: boolean;
	environment?: DbEnvironment;
	readOnly?: boolean;
	filePath?: string;
	sshHostId?: string;
	sshHostAlias?: string;
	sshLocalPort?: number;
	color?: string;
	comment?: string;
	createdAt: number;
	updatedAt: number;
}

export interface DbConnectionInput {
	id?: string;
	name: string;
	engine: DbEngine;
	mode: DbConnectionMode;
	useUrl?: boolean;
	url?: string;
	host?: string;
	port?: number;
	database?: string;
	username?: string;
	/** Write-only: stored in the OS keychain / secret store; omit to keep existing password. */
	password?: string;
	clearPassword?: boolean;
	ssl?: boolean;
	environment?: DbEnvironment;
	readOnly?: boolean;
	filePath?: string;
	sshHostId?: string;
	sshLocalPort?: number;
	color?: string;
	comment?: string;
}

export interface DbConnectionStatus {
	connectionId: string;
	state: DbConnectionState;
	latencyMs?: number;
	lastError?: string;
	serverVersion?: string;
	connectedAt?: number;
	sshTunnelActive?: boolean;
}

export interface DbConnectionListItem {
	profile: DbConnectionProfile;
	status: DbConnectionStatus;
}

export interface DbTestResult {
	ok: boolean;
	latencyMs: number;
	serverVersion?: string;
	error?: string;
}

export interface DbColumnInfo {
	name: string;
	type: string;
	nullable: boolean;
	isPrimaryKey: boolean;
	isForeignKey: boolean;
	defaultValue?: string;
	references?: {
		schema: string;
		table: string;
		column: string;
	};
}

export interface DbForeignKey {
	name: string;
	fromSchema: string;
	fromTable: string;
	fromColumn: string;
	toSchema: string;
	toTable: string;
	toColumn: string;
}

export interface DbIndexInfo {
	name: string;
	columns: string[];
	unique: boolean;
}

export interface DbTableInfo {
	schema: string;
	name: string;
	kind: "table" | "view" | "redis-keyspace";
	rowCount?: number;
	columns: DbColumnInfo[];
	foreignKeys: DbForeignKey[];
	indexes: DbIndexInfo[];
}

export interface DbSchemaInfo {
	connectionId: string;
	engine: DbEngine;
	database: string;
	schemas: string[];
	tables: DbTableInfo[];
	foreignKeys: DbForeignKey[];
	inspectedAt: number;
	durationMs: number;
}

export interface DbQueryColumn {
	name: string;
	type?: string;
}

export interface DbQueryResult {
	connectionId: string;
	engine: DbEngine;
	sql: string;
	columns: DbQueryColumn[];
	rows: Array<Record<string, unknown>>;
	rowCount: number;
	affectedRows?: number;
	limit: number;
	offset: number;
	hasMore: boolean;
	durationMs: number;
	command?: string;
}

export interface DbExplainResult {
	connectionId: string;
	engine: DbEngine;
	sql: string;
	planText: string;
	planJson?: unknown;
	durationMs: number;
}

export interface DbHistoryEntry {
	id: string;
	connectionId: string;
	connectionName: string;
	engine: DbEngine;
	sql: string;
	durationMs: number;
	rowCount: number;
	ok: boolean;
	error?: string;
	source: "user" | "agent";
	executedAt: number;
}

export interface DbSavedQuery {
	id: string;
	name: string;
	sql: string;
	description?: string;
	connectionId?: string;
	projectId?: string;
	tags: string[];
	createdAt: number;
	updatedAt: number;
}

export interface DbSavedQueryInput {
	id?: string;
	name: string;
	sql: string;
	description?: string;
	connectionId?: string;
	projectId?: string;
	tags?: string[];
}

export interface DbColumnDiff {
	column: string;
	kind: "missing-in-target" | "extra-in-target" | "type-changed" | "nullable-changed";
	sourceType?: string;
	targetType?: string;
	sourceNullable?: boolean;
	targetNullable?: boolean;
}

export interface DbTableDiff {
	schema: string;
	table: string;
	kind: "missing-in-target" | "extra-in-target" | "modified";
	columns: DbColumnDiff[];
}

export interface DbSchemaDiffResult {
	sourceConnectionId: string;
	sourceName: string;
	targetConnectionId: string;
	targetName: string;
	tables: DbTableDiff[];
	summary: {
		missingTables: number;
		extraTables: number;
		modifiedTables: number;
	};
	migrationSql: string;
	comparedAt: number;
}

export interface DbDetectedConfig {
	file: string;
	engine: DbEngine;
	host?: string;
	port?: number;
	database?: string;
	username?: string;
	hasPasswordConfigured: boolean;
	notes?: string;
}

export interface DbTableSampleResult {
	connectionId: string;
	schema: string;
	table: string;
	columns: DbColumnInfo[];
	foreignKeys: DbForeignKey[];
	rows: Array<Record<string, unknown>>;
	redactedColumns: string[];
}
