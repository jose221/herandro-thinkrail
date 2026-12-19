export interface GitChangelist {
	id: string;
	name: string;
	paths: string[];
}

export interface GitChangeFileLike {
	path: string;
}

export interface GitChangelistEntry<T> {
	file: T;
	index: number;
}

export interface GitChangelistGroup<T> {
	list: GitChangelist;
	items: GitChangelistEntry<T>[];
}

export const GIT_CHANGELIST_LIMITS = {
	lists: 100,
	nameLength: 80,
	paths: 5000,
} as const;

const STORAGE_PREFIX = "thinkrail:git:changelists:";

function storageKey(workspaceId: string): string {
	return `${STORAGE_PREFIX}${workspaceId}`;
}

function sanitizeName(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const name = raw.trim().replace(/\s+/g, " ").slice(0, GIT_CHANGELIST_LIMITS.nameLength);
	return name.length > 0 ? name : null;
}

function normalizeLists(raw: unknown): GitChangelist[] {
	if (!Array.isArray(raw)) return [];
	const seenIds = new Set<string>();
	const seenNames = new Set<string>();
	const claimedPaths = new Set<string>();
	const lists: GitChangelist[] = [];
	for (const item of raw) {
		if (lists.length >= GIT_CHANGELIST_LIMITS.lists) break;
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const record = item as Record<string, unknown>;
		const id = typeof record.id === "string" ? record.id.trim() : "";
		const name = sanitizeName(record.name);
		if (!id || !name) continue;
		const key = name.toLowerCase();
		if (seenIds.has(id) || seenNames.has(key)) continue;
		const paths: string[] = [];
		if (Array.isArray(record.paths)) {
			for (const value of record.paths) {
				if (paths.length >= GIT_CHANGELIST_LIMITS.paths) break;
				if (typeof value !== "string" || value.length === 0 || value.length > 1000) continue;
				if (claimedPaths.has(value)) continue;
				claimedPaths.add(value);
				paths.push(value);
			}
		}
		seenIds.add(id);
		seenNames.add(key);
		lists.push({ id, name, paths });
	}
	return lists;
}

export function readGitChangelists(workspaceId: string): GitChangelist[] {
	try {
		if (typeof localStorage === "undefined") return [];
		const raw = localStorage.getItem(storageKey(workspaceId));
		if (!raw) return [];
		return normalizeLists(JSON.parse(raw) as unknown);
	} catch {
		return [];
	}
}

export function writeGitChangelists(workspaceId: string, lists: readonly GitChangelist[]): void {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(storageKey(workspaceId), JSON.stringify(lists));
	} catch {}
}

export function newChangelistId(): string {
	const uuid = globalThis.crypto?.randomUUID?.();
	if (uuid) return uuid;
	return `changelist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createGitChangelist(
	lists: readonly GitChangelist[],
	name: string,
	initialPaths: readonly string[] = [],
): { lists: GitChangelist[]; list: GitChangelist } | null {
	const cleanName = sanitizeName(name);
	if (!cleanName || lists.length >= GIT_CHANGELIST_LIMITS.lists) return null;
	if (lists.some((list) => list.name.toLowerCase() === cleanName.toLowerCase())) return null;
	const list: GitChangelist = {
		id: newChangelistId(),
		name: cleanName,
		paths: [...new Set(initialPaths)],
	};
	const updated = lists.map((existing) => {
		const paths = existing.paths.filter((path) => !list.paths.includes(path));
		return { ...existing, paths };
	});
	return { lists: [...updated, list], list };
}

export function renameGitChangelist(
	lists: readonly GitChangelist[],
	id: string,
	name: string,
): GitChangelist[] | null {
	const cleanName = sanitizeName(name);
	if (!cleanName) return null;
	if (lists.some((list) => list.id !== id && list.name.toLowerCase() === cleanName.toLowerCase())) {
		return null;
	}
	if (!lists.some((list) => list.id === id)) return null;
	return lists.map((list) => (list.id === id ? { ...list, name: cleanName } : list));
}

export function deleteGitChangelist(lists: readonly GitChangelist[], id: string): GitChangelist[] {
	return lists.filter((list) => list.id !== id);
}

export function movePathsToGitChangelist(
	lists: readonly GitChangelist[],
	paths: readonly string[],
	targetId: string | null,
): GitChangelist[] {
	const moving = new Set(paths);
	if (targetId !== null && !lists.some((list) => list.id === targetId)) return [...lists];
	const updated = lists.map((list) => ({
		...list,
		paths: list.paths.filter((path) => !moving.has(path)),
	}));
	if (targetId === null) return updated;
	return updated.map((list) =>
		list.id === targetId ? { ...list, paths: [...list.paths, ...moving] } : list,
	);
}

export function changelistMembership(lists: readonly GitChangelist[]): Map<string, string> {
	const membership = new Map<string, string>();
	for (const list of lists) {
		for (const path of list.paths) membership.set(path, list.id);
	}
	return membership;
}

export function groupGitChangeFiles<T extends GitChangeFileLike>(
	files: readonly T[],
	lists: readonly GitChangelist[],
): {
	unassigned: GitChangelistEntry<T>[];
	lists: GitChangelistGroup<T>[];
} {
	const membership = changelistMembership(lists);
	const unassigned: GitChangelistEntry<T>[] = [];
	const assigned = new Map<string, GitChangelistEntry<T>[]>();
	for (const list of lists) assigned.set(list.id, []);
	for (const [index, file] of files.entries()) {
		const listId = membership.get(file.path);
		const group = listId ? assigned.get(listId) : undefined;
		if (group) group.push({ file, index });
		else unassigned.push({ file, index });
	}
	return {
		unassigned,
		lists: lists
			.map((list) => ({ list, items: assigned.get(list.id) ?? [] }))
			.filter((group) => group.items.length > 0),
	};
}

export function serializeGitChangelists(lists: readonly GitChangelist[]): string {
	return JSON.stringify(normalizeLists(lists));
}

export function parseGitChangelists(raw: string | null): GitChangelist[] {
	if (!raw) return [];
	try {
		return normalizeLists(JSON.parse(raw) as unknown);
	} catch {
		return [];
	}
}
