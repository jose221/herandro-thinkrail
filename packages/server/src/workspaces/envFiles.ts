import {
	chmodSync,
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	realpathSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

const SKIP_DIRS = new Set([
	".git",
	".hg",
	".svn",
	"node_modules",
	"dist",
	"build",
	"out",
	"target",
	"vendor",
	".next",
	".nuxt",
	".turbo",
	".gradle",
	".idea",
	".vscode",
	".cache",
	"coverage",
	"__pycache__",
	".venv",
	"venv",
	".thinkrail",
]);

const ENV_TEMPLATE_SUFFIXES = new Set([
	"example",
	"sample",
	"template",
	"dist",
	"defaults",
	"schema",
]);

export function isEnvFileName(name: string): boolean {
	if (name === ".env") return true;
	if (!name.startsWith(".env.")) return false;
	const suffix = name.slice(".env.".length).toLowerCase();
	if (!suffix) return false;
	const segments = suffix.split(".");
	if (segments.some((segment) => ENV_TEMPLATE_SUFFIXES.has(segment))) return false;
	return /^[a-z0-9._-]+$/.test(suffix);
}

function isContained(root: string, candidate: string): boolean {
	const rel = relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export interface CopyEnvOptions {
	maxDepth?: number;
	maxFiles?: number;
	onWarning?: (relativePath: string, error: unknown) => void;
}

/**
 * Dynamically discovers untracked/local `.env` files across a project (including monorepo
 * sub-apps like `whatsapp-api/.env` or `android/.env`) and copies them into a fresh worktree
 * with `0o600` permissions. Never overwrites files already present in the worktree (e.g., files
 * checked out by Git) and never follows symlinks outside `sourceRoot`.
 */
export function copyLocalEnvFiles(
	sourceRoot: string,
	targetRoot: string,
	options: CopyEnvOptions = {},
): string[] {
	const maxDepth = options.maxDepth ?? 4;
	const maxFiles = options.maxFiles ?? 32;
	let realSource: string;
	try {
		realSource = realpathSync(sourceRoot);
	} catch {
		return [];
	}
	const copied: string[] = [];

	const walk = (dir: string, depth: number): void => {
		if (copied.length >= maxFiles || depth > maxDepth) return;
		let entries: string[];
		try {
			entries = readdirSync(dir);
		} catch {
			return;
		}
		entries.sort();
		for (const name of entries) {
			if (copied.length >= maxFiles) return;
			const srcPath = join(dir, name);
			let stat: ReturnType<typeof lstatSync>;
			try {
				stat = lstatSync(srcPath);
			} catch {
				continue;
			}
			if (stat.isDirectory()) {
				if (!SKIP_DIRS.has(name) && depth < maxDepth) walk(srcPath, depth + 1);
				continue;
			}
			if (!isEnvFileName(name)) continue;
			if (!stat.isFile() && !stat.isSymbolicLink()) continue;
			let resolvedSrc: string;
			try {
				resolvedSrc = realpathSync(srcPath);
				if (!isContained(realSource, resolvedSrc)) continue;
				if (!lstatSync(resolvedSrc).isFile()) continue;
			} catch {
				continue;
			}
			const relPath = relative(sourceRoot, srcPath);
			if (!isContained(sourceRoot, srcPath) || relPath.startsWith("..")) continue;
			const dstPath = join(targetRoot, relPath);
			if (existsSync(dstPath)) continue;
			try {
				mkdirSync(dirname(dstPath), { recursive: true });
				copyFileSync(resolvedSrc, dstPath);
				chmodSync(dstPath, 0o600);
				copied.push(relPath);
			} catch (error) {
				options.onWarning?.(relPath, error);
			}
		}
	};

	walk(sourceRoot, 0);
	return copied;
}
