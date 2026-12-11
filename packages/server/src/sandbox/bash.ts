import { relative, resolve, sep } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import type { SandboxMode } from "@thinkrail/contracts";
import { parseGitCommand, runGitBroker } from "./git";
import type { SandboxManager, SandboxTarget } from "./manager";

const SAFE_ENV = ["CI", "TERM", "LANG", "TZ", "NO_COLOR", "FORCE_COLOR"] as const;

function isInside(root: string, path: string): boolean {
	const rel = relative(resolve(root), resolve(path));
	return (
		rel === "" || (!rel.startsWith("..") && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep))
	);
}

function allowedRoot(target: SandboxTarget, mode: SandboxMode): string {
	if (target.kind === "default") return target.projectPath;
	if (mode === "project" && target.kind === "managed") return resolve(target.worktreePath, "..");
	return target.worktreePath;
}

/**
 * Routes pi's shell tool into the workspace's sandbox. The worktree is mounted
 * at the same absolute path, so cwd needs no translation.
 */
export class SandboxBashOperations implements BashOperations {
	private readonly manager: SandboxManager;
	private readonly target: SandboxTarget;
	private readonly mode: SandboxMode;

	constructor(manager: SandboxManager, target: SandboxTarget, mode: SandboxMode) {
		this.manager = manager;
		this.target = target;
		this.mode = mode;
	}

	async exec(
		command: string,
		cwd: string,
		options: {
			onData: (data: Buffer) => void;
			signal?: AbortSignal;
			timeout?: number;
			env?: NodeJS.ProcessEnv;
		},
	): Promise<{ exitCode: number | null }> {
		const root = allowedRoot(this.target, this.mode);
		if (!isInside(root, cwd)) {
			throw new Error(`Sandbox shell path escapes the workspace: ${cwd}`);
		}
		const git = parseGitCommand(command);
		if (git) {
			return runGitBroker(git, cwd, root, {
				onData: options.onData,
				...(options.signal ? { signal: options.signal } : {}),
				...(options.timeout ? { timeout: options.timeout } : {}),
			});
		}
		const environment = await this.manager.ensureEnvironment(this.target);
		if (!environment) throw new Error("This workspace is not sandboxed.");
		const env: Record<string, string> = { HOME: "/home/sandbox" };
		for (const key of SAFE_ENV) {
			const value = options.env?.[key];
			if (value !== undefined) env[key] = value;
		}
		return this.manager.exec(environment.id, command, cwd, {
			onData: options.onData,
			...(options.signal ? { signal: options.signal } : {}),
			...(options.timeout ? { timeout: options.timeout } : {}),
			env,
		});
	}
}
