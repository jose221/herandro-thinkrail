import { relative, resolve, sep } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import type { SandboxMode } from "@thinkrail/contracts";
import { parseGitCommand, runGitBroker } from "./git";
import { extractDeniedHosts, type SandboxManager, type SandboxTarget } from "./manager";
import { acquireSandboxBrowserAutomation } from "./run";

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

function newLinesSince(before: readonly string[], after: readonly string[]): string[] {
	if (after.length === 0) return [];
	if (before.length === 0) return [...after];
	const maxOverlap = Math.min(before.length, after.length);
	for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
		let matches = true;
		for (let i = 0; i < overlap; i += 1) {
			if (before[before.length - overlap + i] !== after[i]) {
				matches = false;
				break;
			}
		}
		if (matches) return after.slice(overlap);
	}
	return [...after];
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
		const automation = await acquireSandboxBrowserAutomation(
			this.manager,
			this.target,
			command,
		).catch(() => null);
		if (automation) Object.assign(env, automation.env);
		const before =
			environment.network.mode === "allowlist"
				? await this.manager.denials(environment.id, 100).catch(() => null)
				: null;
		let result: { exitCode: number | null };
		try {
			result = await this.manager.exec(environment.id, command, cwd, {
				onData: options.onData,
				...(options.signal ? { signal: options.signal } : {}),
				...(options.timeout ? { timeout: options.timeout } : {}),
				env,
			});
		} finally {
			await automation?.release().catch(() => {});
		}
		if (result.exitCode !== 0 && before) {
			const after = await this.manager.denials(environment.id, 100).catch(() => null);
			if (after) {
				const addedLines = newLinesSince(before.lines, after.lines);
				const blocked = extractDeniedHosts(addedLines).filter(
					(host) => !this.manager.isHostAllowed(environment.id, host),
				);
				if (blocked.length > 0) {
					options.onData(
						Buffer.from(
							`\n[sandbox] Outbound network access was blocked by the egress proxy for: ${blocked.join(", ")}. Call sandbox_request_network({ hosts: ${JSON.stringify(blocked)}, reason: "..." }) to ask the user for permission, then retry.\n`,
						),
					);
				}
			}
		}
		return result;
	}
}
