import { existsSync } from "node:fs";
import { join } from "node:path";
import type { FileExecutableDetection, FileExecutableRule } from "@thinkrail/contracts";
import { FileListUnavailable, listRootFiles } from "../search/files";
import { extensionOf, normalizeExtension, testRuleMatch } from "./rules";

const MAX_DETECTIONS = 100;

const SKIPPED_DIRS = new Set([
	".git",
	".hg",
	".svn",
	"node_modules",
	"vendor",
	"dist",
	"build",
	"out",
	"target",
	"bin",
	"obj",
	".next",
	".nuxt",
	".turbo",
	".venv",
	"venv",
	"env",
	"__pycache__",
	".idea",
	".vscode-test",
	"coverage",
	".thinkrail",
]);

export interface WorkspacePathScan {
	paths: string[];
	truncated: boolean;
}

/**
 * The shared search file list already respects .gitignore and hides node_modules/.git; heavy build
 * and dependency folders are filtered once here so every consumer (extension scan) stays bounded.
 * A non-git folder has no `git ls-files`, so it falls back to the git=false directory walk.
 */
export async function scanWorkspacePaths(root: string): Promise<WorkspacePathScan> {
	let list: Awaited<ReturnType<typeof listRootFiles>> | null = null;
	const hasGitDir = existsSync(join(root, ".git"));
	if (hasGitDir) {
		try {
			list = await listRootFiles(root, true);
		} catch (error) {
			if (!(error instanceof FileListUnavailable)) throw error;
		}
	}
	if (!list) list = await listRootFiles(root, false);
	const paths: string[] = [];
	for (const path of list.paths) {
		const segments = path.split("/");
		if (segments.slice(0, -1).some((segment) => SKIPPED_DIRS.has(segment))) continue;
		paths.push(path);
	}
	return { paths, truncated: list.truncated };
}

const NON_EXECUTABLE_EXTENSIONS = new Set([
	".css",
	".scss",
	".sass",
	".less",
	".html",
	".htm",
	".md",
	".mdx",
	".txt",
	".json",
	".jsonc",
	".yaml",
	".yml",
	".toml",
	".xml",
	".svg",
	".png",
	".jpg",
	".jpeg",
	".gif",
	".webp",
	".ico",
	".pdf",
	".lock",
	".map",
	".d.ts",
]);

function isClearlyNonExecutable(extension: string): boolean {
	return NON_EXECUTABLE_EXTENSIONS.has(extension) || extension === "";
}

export async function detectExecutableExtensions(
	root: string,
	rules: readonly FileExecutableRule[],
	builtins: readonly FileExecutableRule[],
	limit = 100,
): Promise<{ detections: FileExecutableDetection[]; scannedFiles: number; truncated: boolean }> {
	const scan = await scanWorkspacePaths(root);
	const counts = new Map<string, number>();
	for (const path of scan.paths) {
		const extension = extensionOf(path);
		if (!extension) continue;
		counts.set(extension, (counts.get(extension) ?? 0) + 1);
	}
	const enabledRules = rules.filter((rule) => rule.enabled);
	const raw: FileExecutableDetection[] = [];
	for (const [extension, matches] of counts) {
		const customRule = enabledRules.find(
			(rule) =>
				(rule.extension && normalizeExtension(rule.extension) === extension) ||
				(rule.regex && testRuleMatch(rule, `file${extension}`)),
		);
		const builtinRule = builtins.find(
			(rule) =>
				(rule.extension && normalizeExtension(rule.extension) === extension) ||
				(rule.regex && testRuleMatch(rule, `file${extension}`)),
		);
		const coveredBy = customRule?.name ?? builtinRule?.name;
		const suggestedRuleId = customRule?.id;
		const suggestedCommand = customRule?.command ?? builtinRule?.command;
		const executable =
			Boolean(customRule || builtinRule) ||
			(!isClearlyNonExecutable(extension) && hasKnownShebang(extension));
		raw.push({
			extension,
			extensions: [extension],
			matches,
			executable,
			...(suggestedCommand ? { suggestedCommand } : {}),
			...(suggestedRuleId ? { suggestedRuleId } : {}),
			...(coveredBy ? { coveredBy } : {}),
		});
	}
	const grouped = new Map<string, FileExecutableDetection>();
	for (const item of raw) {
		const key = item.suggestedCommand
			? `cmd:${item.executable}:${item.suggestedCommand}`
			: `ext:${item.extension}`;
		const existing = grouped.get(key);
		if (!existing) {
			grouped.set(key, { ...item, extensions: [...(item.extensions ?? [item.extension])] });
			continue;
		}
		existing.matches += item.matches;
		existing.extensions = [
			...(existing.extensions ?? [existing.extension]),
			...(item.extensions ?? [item.extension]),
		];
		if (!existing.coveredBy && item.coveredBy) existing.coveredBy = item.coveredBy;
		else if (item.coveredBy && existing.coveredBy && !existing.coveredBy.includes(item.coveredBy)) {
			existing.coveredBy = `${existing.coveredBy}, ${item.coveredBy}`;
		}
		if (!existing.suggestedRuleId && item.suggestedRuleId) {
			existing.suggestedRuleId = item.suggestedRuleId;
		}
	}
	const detections = [...grouped.values()];
	detections.sort((a, b) => Number(b.executable) - Number(a.executable) || b.matches - a.matches);
	return {
		detections: detections.slice(0, Math.max(1, Math.min(limit, MAX_DETECTIONS))),
		scannedFiles: scan.paths.length,
		truncated: scan.truncated,
	};
}

const SHEBANG_KNOWN = new Set([
	".js",
	".mjs",
	".cjs",
	".ts",
	".mts",
	".cts",
	".py",
	".sh",
	".bash",
	".zsh",
	".rb",
	".php",
	".pl",
	".lua",
	".go",
	".rs",
]);

function hasKnownShebang(extension: string): boolean {
	return SHEBANG_KNOWN.has(extension);
}

export function rulesMatchingFile(
	file: string,
	rules: readonly FileExecutableRule[],
	builtins: readonly FileExecutableRule[],
): { rule: FileExecutableRule; matchedBy: "extension" | "regex" }[] {
	const normalized = file.replaceAll("\\", "/");
	const matches: { rule: FileExecutableRule; matchedBy: "extension" | "regex" }[] = [];
	for (const rule of rules) {
		if (!rule.enabled) continue;
		if (testRuleMatch(rule, normalized)) {
			matches.push({ rule, matchedBy: rule.regex ? "regex" : "extension" });
		}
	}
	if (matches.length > 0) return matches;
	for (const rule of builtins) {
		if (!rule.enabled) continue;
		if (testRuleMatch(rule, normalized)) {
			matches.push({ rule, matchedBy: rule.regex ? "regex" : "extension" });
		}
	}
	return matches;
}
