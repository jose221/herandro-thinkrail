import { relative, resolve, sep } from "node:path";

const ALLOWED = new Set([
	"add",
	"blame",
	"branch",
	"checkout",
	"commit",
	"describe",
	"diff",
	"fetch",
	"grep",
	"log",
	"ls-files",
	"merge",
	"pull",
	"push",
	"rebase",
	"reflog",
	"remote",
	"reset",
	"restore",
	"rev-parse",
	"show",
	"stash",
	"status",
	"switch",
	"tag",
]);

const FORBIDDEN = [
	"-c",
	"--config-env",
	"--exec-path",
	"--git-dir",
	"--work-tree",
	"--namespace",
	"--super-prefix",
	"--attr-source",
	"--upload-pack",
	"--receive-pack",
	"--template",
	"--separate-git-dir",
	"--no-index",
	"--output",
	"--output-directory",
	"--file",
	"-F",
	"--pathspec-from-file",
	"--exec",
	"-x",
];

function inside(root: string, path: string): boolean {
	const rel = relative(resolve(root), resolve(path));
	return (
		rel === "" || (!rel.startsWith("..") && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep))
	);
}

/** Split a simple git command, rejecting shell operators and substitutions. */
export function parseGitCommand(command: string): string[] | null {
	const words: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;
	for (const character of command) {
		if (quote) {
			if (character === quote) quote = null;
			else current += character;
			continue;
		}
		if (character === "'" || character === '"') {
			quote = character;
			continue;
		}
		if (/\s/.test(character)) {
			if (current) {
				words.push(current);
				current = "";
			}
			continue;
		}
		if (";&|<>`$()".includes(character)) return null;
		current += character;
	}
	if (quote) return null;
	if (current) words.push(current);
	if (words[0] !== "git") return null;
	const args = words.slice(1);
	if (args.length === 0) return args;
	if (args[0]?.startsWith("-")) return args[0] === "--version" ? args : null;
	return args;
}

function resolveTarget(
	args: readonly string[],
	cwd: string,
): { effectiveCwd: string; rest: string[]; error: string | null } {
	let effectiveCwd = resolve(cwd);
	const rest: string[] = [];
	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];
		if (arg === undefined) continue;
		if (arg === "-C") {
			const next = args[++i];
			if (!next) return { effectiveCwd, rest, error: "git -C requires a directory" };
			effectiveCwd = resolve(effectiveCwd, next);
			continue;
		}
		if (arg.startsWith("-C") && arg.length > 2) {
			effectiveCwd = resolve(effectiveCwd, arg.slice(2));
			continue;
		}
		rest.push(arg);
	}
	return { effectiveCwd, rest, error: null };
}

/** Why a parsed git invocation is refused, or null when the broker may run it. */
export function gitBrokerRefusal(
	args: readonly string[],
	cwd: string,
	root: string,
): string | null {
	if (!inside(root, cwd)) return "Git path escapes the workspace";
	const target = resolveTarget(args, cwd);
	if (target.error) return target.error;
	if (!inside(root, target.effectiveCwd)) return "Git path escapes the workspace";
	const subcommand = target.rest[0];
	if (!subcommand) return null;
	if (!ALLOWED.has(subcommand)) return `git ${subcommand} is not allowed in the sandbox`;
	for (const arg of target.rest) {
		if (FORBIDDEN.some((flag) => arg === flag || arg.startsWith(`${flag}=`))) {
			return `git ${subcommand} passes a host-only option`;
		}
	}
	if (
		subcommand === "remote" &&
		target.rest.length > 1 &&
		target.rest[1] !== "-v" &&
		target.rest[1] !== "--verbose"
	) {
		return "Only git remote -v is allowed in the sandbox";
	}
	return null;
}

export function brokerEnv(): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [name, value] of Object.entries(process.env)) {
		if (value === undefined) continue;
		if (
			name === "GIT_DIR" ||
			name === "GIT_WORK_TREE" ||
			name === "GIT_INDEX_FILE" ||
			name === "GIT_OBJECT_DIRECTORY" ||
			name === "GIT_ALTERNATE_OBJECT_DIRECTORIES" ||
			name === "GIT_CONFIG_COUNT" ||
			name.startsWith("GIT_CONFIG_KEY_") ||
			name.startsWith("GIT_CONFIG_VALUE_")
		) {
			continue;
		}
		env[name] = value;
	}
	env.GIT_CONFIG_NOSYSTEM = "1";
	env.GIT_TERMINAL_PROMPT = "0";
	env.GCM_INTERACTIVE = "never";
	env.GIT_EDITOR = "/bin/false";
	env.GIT_SEQUENCE_EDITOR = "/bin/false";
	env.GIT_PAGER = "cat";
	env.PAGER = "cat";
	return env;
}

async function pump(
	stream: ReadableStream<Uint8Array> | undefined,
	onData: (data: Buffer) => void,
): Promise<void> {
	if (!stream) return;
	const reader = stream.getReader();
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) return;
			if (value) onData(Buffer.from(value));
		}
	} finally {
		reader.releaseLock();
	}
}

/**
 * Run one validated git command on the host. The worktree is shared with the
 * container, so the broker sees its edits; hooks and fsmonitor stay off.
 */
export async function runGitBroker(
	args: readonly string[],
	cwd: string,
	root: string,
	options: {
		onData: (data: Buffer) => void;
		signal?: AbortSignal;
		timeout?: number;
	},
): Promise<{ exitCode: number | null }> {
	const refusal = gitBrokerRefusal(args, cwd, root);
	if (refusal) throw new Error(refusal);
	const proc = Bun.spawn(
		["git", "-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
		{
			stdout: "pipe",
			stderr: "pipe",
			env: brokerEnv(),
		},
	);
	let killed = false;
	const kill = () => {
		if (killed) return;
		killed = true;
		proc.kill();
	};
	const timer = options.timeout && options.timeout > 0 ? setTimeout(kill, options.timeout) : null;
	options.signal?.addEventListener("abort", kill, { once: true });
	try {
		const [, , exitCode] = await Promise.all([
			pump(proc.stdout, options.onData),
			pump(proc.stderr, options.onData),
			proc.exited,
		]);
		return { exitCode: killed ? null : exitCode };
	} finally {
		if (timer) clearTimeout(timer);
		options.signal?.removeEventListener("abort", kill);
	}
}

/** Capture one validated git command for the container-side socket bridge. */
export async function captureGitBroker(
	args: readonly string[],
	cwd: string,
	root: string,
	timeoutMs = 120_000,
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
	const refusal = gitBrokerRefusal(args, cwd, root);
	if (refusal) return { stdout: "", stderr: refusal, exitCode: 1 };
	const proc = Bun.spawn(
		["git", "-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
		{ stdout: "pipe", stderr: "pipe", stdin: "ignore", env: brokerEnv() },
	);
	let killed = false;
	const timer = setTimeout(() => {
		killed = true;
		proc.kill();
	}, timeoutMs);
	try {
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		return { stdout, stderr, exitCode: killed ? null : exitCode };
	} finally {
		clearTimeout(timer);
	}
}

export const __testing = { captureGitBroker, gitBrokerRefusal, parseGitCommand };
