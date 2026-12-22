import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { GitChangelist } from "@thinkrail/contracts";

const MAX_LISTS = 100;
const MAX_NAME_LEN = 80;
const MAX_PATHS = 5000;

function storePath(): string {
	const dataDir = process.env.THINKRAIL_DATA_DIR?.trim() || join(homedir(), ".thinkrail");
	return join(dataDir, "git-changelists.json");
}

function normalizeLists(raw: unknown): GitChangelist[] {
	if (!Array.isArray(raw)) return [];
	const seenIds = new Set<string>();
	const seenNames = new Set<string>();
	const claimed = new Set<string>();
	const out: GitChangelist[] = [];
	for (const item of raw) {
		if (out.length >= MAX_LISTS) break;
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const rec = item as Record<string, unknown>;
		const id = typeof rec.id === "string" ? rec.id.trim() : "";
		const name =
			typeof rec.name === "string"
				? rec.name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LEN)
				: "";
		if (!id || !name) continue;
		const key = name.toLowerCase();
		if (seenIds.has(id) || seenNames.has(key)) continue;
		const paths: string[] = [];
		if (Array.isArray(rec.paths)) {
			for (const value of rec.paths) {
				if (paths.length >= MAX_PATHS) break;
				if (typeof value !== "string" || value.length === 0 || value.length > 1000) continue;
				if (claimed.has(value)) continue;
				claimed.add(value);
				paths.push(value);
			}
		}
		seenIds.add(id);
		seenNames.add(key);
		out.push({ id, name, paths });
	}
	return out;
}

function readAll(): Record<string, GitChangelist[]> {
	const file = storePath();
	if (!existsSync(file)) return {};
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const out: Record<string, GitChangelist[]> = {};
		for (const [key, value] of Object.entries(parsed)) {
			if (!key) continue;
			out[key] = normalizeLists(value);
		}
		return out;
	} catch {
		return {};
	}
}

function writeAll(data: Record<string, GitChangelist[]>): void {
	const file = storePath();
	mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
	renameSync(tmp, file);
}

export function readWorkspaceChangelists(workspaceId: string): GitChangelist[] {
	if (!workspaceId) return [];
	return readAll()[workspaceId] ?? [];
}

export function writeWorkspaceChangelists(
	workspaceId: string,
	lists: readonly GitChangelist[],
): GitChangelist[] {
	if (!workspaceId) return [];
	const normalized = normalizeLists(lists);
	const all = readAll();
	if (normalized.length === 0) {
		delete all[workspaceId];
	} else {
		all[workspaceId] = normalized;
	}
	writeAll(all);
	return normalized;
}
