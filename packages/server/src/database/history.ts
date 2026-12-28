import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DbHistoryEntry } from "@thinkrail/contracts";
import { dataDir } from "../persistence";

const MAX_HISTORY_ENTRIES = 200;

function historyPath(): string {
	return join(dataDir(), "database", "history.jsonl");
}

export function appendDbHistory(entry: Omit<DbHistoryEntry, "id" | "executedAt">): DbHistoryEntry {
	const full: DbHistoryEntry = {
		...entry,
		id: `dbh_${randomUUID().slice(0, 12)}`,
		executedAt: Date.now(),
		sql: entry.sql.slice(0, 20_000),
	};
	const path = historyPath();
	mkdirSync(dirname(path), { recursive: true });
	appendFileSync(path, `${JSON.stringify(full)}\n`, { mode: 0o600 });
	return full;
}

export function listDbHistory(options?: {
	connectionId?: string;
	limit?: number;
}): DbHistoryEntry[] {
	const path = historyPath();
	if (!existsSync(path)) return [];
	const limit = Math.min(Math.max(options?.limit ?? 100, 1), MAX_HISTORY_ENTRIES);
	try {
		const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
		const entries: DbHistoryEntry[] = [];
		for (let i = lines.length - 1; i >= 0 && entries.length < limit; i -= 1) {
			try {
				const parsed = JSON.parse(lines[i] ?? "") as DbHistoryEntry;
				if (!parsed || typeof parsed.sql !== "string") continue;
				if (options?.connectionId && parsed.connectionId !== options.connectionId) continue;
				entries.push(parsed);
			} catch {
				// Skip malformed line.
			}
		}
		return entries;
	} catch {
		return [];
	}
}

export function clearDbHistory(connectionId?: string): void {
	const path = historyPath();
	if (!existsSync(path)) return;
	if (!connectionId) {
		writeFileSync(path, "", { mode: 0o600 });
		return;
	}
	try {
		const retained = readFileSync(path, "utf8")
			.split("\n")
			.filter(Boolean)
			.filter((line) => {
				try {
					const parsed = JSON.parse(line) as DbHistoryEntry;
					return parsed.connectionId !== connectionId;
				} catch {
					return false;
				}
			});
		writeFileSync(path, retained.length > 0 ? `${retained.join("\n")}\n` : "", { mode: 0o600 });
	} catch {
		// Ignore.
	}
}
