import { isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { IdeHoverRange, IdeLocation } from "@thinkrail/contracts";

const WORD = /[A-Za-z0-9_$]/;
const WORD_WITH_DASH = /[A-Za-z0-9_$-]/;
const DASHED_WORD_EXTS = new Set([".html", ".css", ".scss", ".less", ".vue", ".svelte", ".astro"]);

const MAX_LOCATIONS = 300;

export interface LspPosition {
	line: number;
	character: number;
}

interface LspRange {
	start: LspPosition;
	end: LspPosition;
}

function isPosition(value: unknown): value is LspPosition {
	if (!value || typeof value !== "object") return false;
	const { line, character } = value as { line?: unknown; character?: unknown };
	return typeof line === "number" && typeof character === "number";
}

function isRange(value: unknown): value is LspRange {
	if (!value || typeof value !== "object") return false;
	const { start, end } = value as { start?: unknown; end?: unknown };
	return isPosition(start) && isPosition(end);
}

export function wordAtPosition(
	text: string,
	line: number,
	character: number,
	ext?: string,
): string {
	const word = ext && DASHED_WORD_EXTS.has(ext) ? WORD_WITH_DASH : WORD;
	const lines = text.split(/\r?\n/);
	const raw = lines[line] ?? "";
	let start = Math.max(0, Math.min(raw.length, character));
	let end = start;
	while (start > 0 && word.test(raw[start - 1] ?? "")) start -= 1;
	while (end < raw.length && word.test(raw[end] ?? "")) end += 1;
	return raw.slice(start, end);
}

export function workspacePath(root: string, uriOrPath: string): string {
	let absolute: string;
	try {
		absolute = uriOrPath.startsWith("file:") ? fileURLToPath(uriOrPath) : uriOrPath;
	} catch {
		return uriOrPath;
	}
	const rel = relative(root, absolute);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) return absolute;
	return rel.split(sep).join("/");
}

export function toIdeLocations(root: string, raw: unknown): IdeLocation[] {
	const candidates = Array.isArray(raw) ? raw : raw ? [raw] : [];
	const out: IdeLocation[] = [];
	const seen = new Set<string>();
	for (const candidate of candidates) {
		if (!candidate || typeof candidate !== "object") continue;
		const item = candidate as {
			uri?: unknown;
			range?: unknown;
			targetUri?: unknown;
			targetRange?: unknown;
			targetSelectionRange?: unknown;
			originSelectionRange?: unknown;
		};
		const uri = typeof item.uri === "string" ? item.uri : undefined;
		const targetUri = typeof item.targetUri === "string" ? item.targetUri : undefined;
		const target = targetUri ?? uri;
		const range = isRange(item.targetSelectionRange)
			? item.targetSelectionRange
			: isRange(item.targetRange)
				? item.targetRange
				: isRange(item.range)
					? item.range
					: undefined;
		if (!target || !range) continue;
		const path = workspacePath(root, target);
		const location: IdeLocation = {
			path,
			line: range.start.line + 1,
			column: range.start.character + 1,
			endLine: range.end.line + 1,
			endColumn: range.end.character + 1,
		};
		const key = `${location.path}:${location.line}:${location.column}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(location);
		if (out.length >= MAX_LOCATIONS) break;
	}
	return out;
}

export function toHoverRange(raw: unknown): IdeHoverRange | undefined {
	if (!isRange(raw)) return undefined;
	return {
		startLine: raw.start.line + 1,
		startColumn: raw.start.character + 1,
		endLine: raw.end.line + 1,
		endColumn: raw.end.character + 1,
	};
}

function markupToMarkdown(value: unknown): string {
	if (typeof value === "string") return value;
	if (!value || typeof value !== "object") return "";
	const record = value as { value?: unknown; language?: unknown };
	if (typeof record.value !== "string") return "";
	if (typeof record.language === "string" && record.language) {
		return `\`\`\`${record.language}\n${record.value}\n\`\`\``;
	}
	return record.value;
}

export function hoverToMarkdown(contents: unknown): string {
	if (Array.isArray(contents)) {
		return contents
			.map((entry) => markupToMarkdown(entry))
			.filter((entry) => entry.trim().length > 0)
			.join("\n\n---\n\n");
	}
	return markupToMarkdown(contents);
}
