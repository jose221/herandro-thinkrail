import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DbSavedQuery, DbSavedQueryInput } from "@thinkrail/contracts";
import { dataDir } from "../persistence";

function savedQueriesPath(): string {
	return join(dataDir(), "database", "saved-queries.json");
}

function readAll(): DbSavedQuery[] {
	const path = savedQueriesPath();
	if (!existsSync(path)) return [];
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(item): item is DbSavedQuery =>
				typeof item === "object" &&
				item !== null &&
				typeof (item as DbSavedQuery).id === "string" &&
				typeof (item as DbSavedQuery).name === "string" &&
				typeof (item as DbSavedQuery).sql === "string",
		);
	} catch {
		return [];
	}
}

function writeAll(items: DbSavedQuery[]): void {
	const path = savedQueriesPath();
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(items, null, 2)}\n`, { mode: 0o600 });
}

function normalizeTags(tags?: readonly string[]): string[] {
	if (!tags) return [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of tags) {
		const tag = raw.trim().toLowerCase().slice(0, 32);
		if (!tag || seen.has(tag)) continue;
		seen.add(tag);
		out.push(tag);
		if (out.length >= 12) break;
	}
	return out;
}

export function listDbSavedQueries(filter?: {
	connectionId?: string;
	projectId?: string;
	search?: string;
}): DbSavedQuery[] {
	const search = filter?.search?.trim().toLowerCase() ?? "";
	return readAll()
		.filter((item) => {
			if (filter?.connectionId && item.connectionId && item.connectionId !== filter.connectionId) {
				return false;
			}
			if (filter?.projectId && item.projectId && item.projectId !== filter.projectId) {
				return false;
			}
			if (search) {
				const haystack =
					`${item.name} ${item.description ?? ""} ${item.sql} ${item.tags.join(" ")}`.toLowerCase();
				return haystack.includes(search);
			}
			return true;
		})
		.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveDbSavedQuery(input: DbSavedQueryInput): DbSavedQuery {
	const name = input.name.trim();
	const sql = input.sql.trim();
	if (!name) throw new Error("Saved query name is required.");
	if (!sql) throw new Error("Saved query SQL is required.");
	const items = readAll();
	const existing = input.id ? items.find((item) => item.id === input.id) : undefined;
	const now = Date.now();
	const next: DbSavedQuery = {
		id: existing?.id ?? `dbq_${randomUUID().slice(0, 12)}`,
		name: name.slice(0, 120),
		sql: sql.slice(0, 20_000),
		...(input.description?.trim() ? { description: input.description.trim().slice(0, 400) } : {}),
		...(input.connectionId?.trim() ? { connectionId: input.connectionId.trim() } : {}),
		...(input.projectId?.trim() ? { projectId: input.projectId.trim() } : {}),
		tags: normalizeTags(input.tags ?? existing?.tags),
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
	const updated = existing
		? items.map((item) => (item.id === next.id ? next : item))
		: [next, ...items];
	writeAll(updated);
	return next;
}

export function deleteDbSavedQuery(id: string): boolean {
	const items = readAll();
	const next = items.filter((item) => item.id !== id);
	if (next.length === items.length) return false;
	writeAll(next);
	return true;
}
