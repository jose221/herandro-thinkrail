const WEB_URL_RE = /^https?:\/\//i;
const SAFE_LINK_SCHEME_RE = /^(?:https?:|mailto:)/i;
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

function normalizeSlashes(value: string): string {
	return value.replace(/\\/g, "/");
}

function stripQueryAndHash(raw: string): string {
	const hashIdx = raw.indexOf("#");
	const noHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
	const queryIdx = noHash.indexOf("?");
	return queryIdx >= 0 ? noHash.slice(0, queryIdx) : noHash;
}

function normalizeRelativeSegments(path: string): string | null {
	const parts: string[] = [];
	for (const segment of path.split("/")) {
		if (!segment || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) return null;
			parts.pop();
			continue;
		}
		parts.push(segment);
	}
	return parts.length > 0 ? parts.join("/") : null;
}

function stripFileScheme(raw: string): string {
	if (!/^file:\/\//i.test(raw)) return raw;
	try {
		const decoded = decodeURIComponent(new URL(raw).pathname);
		return /^\/[a-z]:\//i.test(decoded) ? decoded.slice(1) : decoded;
	} catch {
		return raw.replace(/^file:\/\//i, "");
	}
}

export function resolveRunReportWorkspacePath(
	raw: string | undefined,
	worktreePath?: string,
): string | null {
	const trimmed = raw?.trim();
	if (!trimmed) return null;
	if (WEB_URL_RE.test(trimmed) || trimmed.startsWith("#") || trimmed.startsWith("//")) {
		return null;
	}
	const isFileUri = /^file:\/\//i.test(trimmed);
	if (URI_SCHEME_RE.test(trimmed) && !isFileUri && !/^[a-z]:[\\/]/i.test(trimmed)) {
		return null;
	}

	const withoutQuery = stripQueryAndHash(stripFileScheme(trimmed));
	const normalized = normalizeSlashes(withoutQuery);
	const isAbsolute = normalized.startsWith("/") || /^[a-z]:\//i.test(normalized);

	if (isAbsolute) {
		if (!worktreePath) return null;
		const root = normalizeSlashes(worktreePath).replace(/\/+$/, "");
		const lowerRoot = root.toLowerCase();
		const lowerPath = normalized.toLowerCase();
		const prefix = `${lowerRoot}/`;
		if (!lowerPath.startsWith(prefix)) return null;
		return normalizeRelativeSegments(normalized.slice(root.length + 1));
	}

	return normalizeRelativeSegments(normalized);
}

export function resolveRunReportImageSrc(
	rawSrc: string | undefined,
	options: {
		workspaceId: string;
		worktreePath?: string;
		resolveWorkspaceUrl: (workspaceId: string, relPath: string) => string;
	},
): string | undefined {
	const trimmed = rawSrc?.trim();
	if (!trimmed) return undefined;
	if (WEB_URL_RE.test(trimmed)) return trimmed;
	const relPath = resolveRunReportWorkspacePath(trimmed, options.worktreePath);
	if (!relPath) return undefined;
	return options.resolveWorkspaceUrl(options.workspaceId, relPath);
}

export function isExternalRunReportLink(href: string | undefined): href is string {
	const trimmed = href?.trim();
	if (!trimmed) return false;
	return SAFE_LINK_SCHEME_RE.test(trimmed) || trimmed.startsWith("#");
}

export function runReportUrlTransform(url: string): string {
	const trimmed = url.trim();
	if (!trimmed) return "";
	if (
		SAFE_LINK_SCHEME_RE.test(trimmed) ||
		/^file:\/\//i.test(trimmed) ||
		trimmed.startsWith("#") ||
		!URI_SCHEME_RE.test(trimmed) ||
		/^[a-z]:[\\/]/i.test(trimmed)
	) {
		return trimmed;
	}
	return "";
}
