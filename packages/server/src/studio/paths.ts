import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { STUDIO_MEDIA_ROUTE_PREFIX, type StudioScope } from "@thinkrail/contracts";
import { dataDir } from "../persistence";

export type StudioBucket = "reports" | "presentations" | "media";

const SAFE_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;

export function ownerHash(ownerId: string): string {
	return createHash("sha256").update(ownerId).digest("hex").slice(0, 20);
}

export function studioRootDir(): string {
	return join(dataDir(), "studio");
}

export function studioOwnerDir(scope: StudioScope, ownerId: string): string {
	const folder = scope === "project" ? "projects" : "workspaces";
	return join(studioRootDir(), folder, ownerHash(ownerId));
}

export function studioBucketDir(scope: StudioScope, ownerId: string, bucket: StudioBucket): string {
	return join(studioOwnerDir(scope, ownerId), bucket);
}

export function ensureStudioBucketDir(
	scope: StudioScope,
	ownerId: string,
	bucket: StudioBucket,
): string {
	const dir = studioBucketDir(scope, ownerId, bucket);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	return dir;
}

export function resolveOwnerId(
	scope: StudioScope,
	projectId: string,
	workspaceId?: string,
): string {
	if (scope === "workspace") {
		if (!workspaceId?.trim()) {
			throw new Error("workspaceId is required when scope is 'workspace'");
		}
		return workspaceId.trim();
	}
	if (!projectId?.trim()) {
		throw new Error("projectId is required");
	}
	return projectId.trim();
}

export function assertSafeStudioId(id: string, label = "id"): string {
	if (!SAFE_ID_RE.test(id)) {
		throw new Error(`Invalid studio ${label}: ${id}`);
	}
	return id;
}

export function studioMediaUrl(scope: StudioScope, ownerId: string, fileName: string): string {
	return `${STUDIO_MEDIA_ROUTE_PREFIX}${scope}/${ownerHash(ownerId)}/${encodeURIComponent(fileName)}`;
}

export function resolveStudioMediaFileByUrl(url: string): string | null {
	if (!url.startsWith(STUDIO_MEDIA_ROUTE_PREFIX)) return null;
	const rest = url.slice(STUDIO_MEDIA_ROUTE_PREFIX.length).split("?")[0] ?? "";
	const parts = rest.split("/");
	if (parts.length !== 3) return null;
	const [scopeRaw, hash, encodedFile] = parts;
	if (scopeRaw !== "project" && scopeRaw !== "workspace") return null;
	if (!hash || !/^[0-9a-f]{20}$/.test(hash)) return null;
	if (!encodedFile) return null;
	let fileName: string;
	try {
		fileName = decodeURIComponent(encodedFile);
	} catch {
		return null;
	}
	if (!/^[A-Za-z0-9._-]{1,120}$/.test(fileName) || fileName.includes("..")) return null;
	const folder = scopeRaw === "project" ? "projects" : "workspaces";
	const base = resolve(studioRootDir(), folder, hash, "media");
	const full = resolve(base, fileName);
	if (!full.startsWith(`${base}/`) && full !== base) return null;
	return existsSync(full) ? full : null;
}

export function readJsonFile<T>(filePath: string, fallback: T): T {
	if (!existsSync(filePath)) return fallback;
	try {
		return JSON.parse(readFileSync(filePath, "utf8")) as T;
	} catch {
		return fallback;
	}
}

export function writeJsonFile(filePath: string, value: unknown): void {
	writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export function removeWorkspaceStudioData(workspaceId: string): void {
	if (!workspaceId) return;
	rmSync(studioOwnerDir("workspace", workspaceId), { recursive: true, force: true });
}

export function removeProjectStudioData(projectId: string): void {
	if (!projectId) return;
	rmSync(studioOwnerDir("project", projectId), { recursive: true, force: true });
}

export function sanitizeSlug(input: string, fallback = "document"): string {
	const cleaned = input
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return cleaned || fallback;
}

export function normalizeTags(tags?: readonly string[]): string[] {
	if (!tags) return [];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of tags) {
		const tag = raw.trim().toLowerCase().slice(0, 40);
		if (!tag || seen.has(tag)) continue;
		seen.add(tag);
		out.push(tag);
		if (out.length >= 20) break;
	}
	return out;
}
