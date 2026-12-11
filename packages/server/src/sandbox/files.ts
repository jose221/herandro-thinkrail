import { realpathSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";

function isInside(root: string, path: string): boolean {
	const rel = relative(resolve(root), resolve(path));
	return (
		rel === "" || (!rel.startsWith("..") && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep))
	);
}

class SandboxPathError extends Error {}

/**
 * File-tool operations confined to the workspace. The worktree is the only
 * host path the agent may read or write; symlinks are resolved before use so a
 * link cannot escape it.
 */
export function sandboxFileOperations(root: string) {
	const rawRoot = resolve(root);
	const resolvedRoot = (() => {
		try {
			return realpathSync(root);
		} catch {
			return resolve(root);
		}
	})();

	const insideWorkspace = (path: string) => isInside(rawRoot, path) || isInside(resolvedRoot, path);

	async function checked(path: string, allowMissing = false): Promise<string> {
		const candidate = resolve(path);
		if (!isInside(rawRoot, candidate)) {
			throw new SandboxPathError(`Sandbox file path escapes the workspace: ${path}`);
		}
		try {
			const real = await realpath(candidate);
			if (!insideWorkspace(real)) {
				throw new SandboxPathError(`Sandbox file path escapes the workspace: ${path}`);
			}
			return real;
		} catch (error) {
			if (allowMissing && (error as NodeJS.ErrnoException).code === "ENOENT") {
				const parent = await realpath(dirname(candidate)).catch(() => null);
				if (!parent || !insideWorkspace(parent)) {
					throw new SandboxPathError(`Sandbox file path escapes the workspace: ${path}`);
				}
				return candidate;
			}
			throw error;
		}
	}

	return {
		read: {
			readFile: async (path: string) => readFile(await checked(path)),
			access: async (path: string) => {
				await checked(path);
			},
		},
		write: {
			writeFile: async (path: string, content: string) => {
				const target = await checked(path, true);
				await mkdir(dirname(target), { recursive: true });
				await writeFile(target, content);
			},
			mkdir: async (path: string) => {
				await mkdir(await checked(path, true), { recursive: true });
			},
		},
		edit: {
			readFile: async (path: string) => readFile(await checked(path)),
			writeFile: async (path: string, content: string) => {
				await writeFile(await checked(path), content);
			},
			access: async (path: string) => {
				await checked(path);
			},
		},
		grep: {
			isDirectory: async (path: string) => (await stat(await checked(path))).isDirectory(),
		},
		find: {
			exists: async (path: string) => {
				try {
					await checked(path);
					return true;
				} catch (error) {
					if (error instanceof SandboxPathError) throw error;
					return false;
				}
			},
			glob: async (pattern: string, cwd: string, options: { ignore: string[]; limit: number }) => {
				const base = await checked(cwd);
				const glob = new Bun.Glob(pattern);
				const ignored = options.ignore.map((entry) => new Bun.Glob(entry));
				const results: string[] = [];
				for await (const path of glob.scan({ cwd: base, dot: true, onlyFiles: true })) {
					if (ignored.some((entry) => entry.match(path))) continue;
					results.push(path);
					if (results.length >= options.limit) break;
				}
				return results;
			},
		},
		ls: {
			exists: async (path: string) => {
				try {
					await checked(path);
					return true;
				} catch (error) {
					if (error instanceof SandboxPathError) throw error;
					return false;
				}
			},
			stat: async (path: string) => stat(await checked(path)),
			readdir: async (path: string) => readdir(await checked(path)),
		},
	};
}
