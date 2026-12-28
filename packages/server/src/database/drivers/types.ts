import type {
	DbConnectionProfile,
	DbExplainResult,
	DbQueryResult,
	DbSchemaInfo,
} from "@thinkrail/contracts";

export interface DbResolvedConfig {
	profile: DbConnectionProfile;
	host: string;
	port: number;
	password?: string;
	url?: string;
}

export interface DbDriverSession {
	readonly serverVersion?: string | undefined;
	ping(): Promise<number>;
	inspectSchema(schema?: string): Promise<DbSchemaInfo>;
	query(sql: string, limit: number, offset: number): Promise<DbQueryResult>;
	explain(sql: string, analyze: boolean): Promise<DbExplainResult>;
	close(): Promise<void>;
}

export const DEFAULT_QUERY_LIMIT = 100;
export const MAX_QUERY_LIMIT = 1_000;

export function clampLimit(limit?: number): number {
	if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_QUERY_LIMIT;
	return Math.min(Math.max(Math.trunc(limit), 1), MAX_QUERY_LIMIT);
}

export function clampOffset(offset?: number): number {
	if (typeof offset !== "number" || !Number.isFinite(offset) || offset < 0) return 0;
	return Math.trunc(offset);
}

export function stripTrailingSemicolon(sql: string): string {
	return sql.trim().replace(/;+\s*$/, "");
}

export function isSelectLike(sql: string): boolean {
	const cleaned = sql
		.replace(/--[^\n]*/g, " ")
		.replace(/\/\*[\s\S]*?\*\//g, " ")
		.trim();
	return /^(SELECT|WITH|SHOW|DESCRIBE|DESC|PRAGMA|VALUES)\b/i.test(cleaned);
}

export function hasExplicitLimit(sql: string): boolean {
	return /\b(LIMIT|FETCH\s+FIRST|TOP\s+\d+)\b/i.test(sql);
}

export function injectUrlPassword(rawUrl: string, password?: string): string {
	if (!password) return rawUrl;
	try {
		const parsed = new URL(rawUrl);
		if (!parsed.password) {
			parsed.password = encodeURIComponent(password);
		}
		return parsed.toString();
	} catch {
		return rawUrl;
	}
}
