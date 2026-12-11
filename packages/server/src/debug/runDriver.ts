import { dirname, extname, isAbsolute, resolve } from "node:path";
import type {
	DebugBreakpoint,
	DebugConfiguration,
	DebugScope,
	DebugStackFrame,
	DebugVariable,
} from "@thinkrail/contracts";
import { findDotnetProjectFiles, resolveWorkspacePython } from "./configs";
import type { DebugDriver, DebugDriverCallbacks, DebugEvaluateResult } from "./types";

function buildRunCommand(
	config: DebugConfiguration,
	worktreeRoot: string,
): { cmd: string[]; cwd: string } {
	const cwd = config.cwd
		? isAbsolute(config.cwd)
			? config.cwd
			: resolve(worktreeRoot, config.cwd)
		: worktreeRoot;
	const args = config.args ?? [];

	if (config.command) {
		const sh =
			process.platform === "win32" ? ["cmd", "/c", config.command] : ["sh", "-c", config.command];
		return { cmd: sh, cwd };
	}

	const program = config.program
		? isAbsolute(config.program)
			? config.program
			: resolve(cwd, config.program)
		: undefined;

	switch (config.type) {
		case "typescript": {
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			const bun = Bun.which("bun", { PATH: process.env.PATH ?? "" });
			if (bun) return { cmd: [bun, "run", program, ...args], cwd };
			const tsx = Bun.which("tsx", { PATH: process.env.PATH ?? "" });
			if (tsx) return { cmd: [tsx, program, ...args], cwd };
			const node = Bun.which("node", { PATH: process.env.PATH ?? "" });
			if (node) return { cmd: [node, program, ...args], cwd };
			throw new Error("No TypeScript runtime (bun, tsx, or node) found on PATH.");
		}
		case "bun": {
			const bun = Bun.which("bun", { PATH: process.env.PATH ?? "" });
			if (!bun) throw new Error("bun not found on PATH.");
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [bun, "run", program, ...args], cwd };
		}
		case "node": {
			const node = Bun.which("node", { PATH: process.env.PATH ?? "" });
			if (!node) throw new Error("node not found on PATH.");
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [node, program, ...args], cwd };
		}
		case "dotnet": {
			const dotnet = Bun.which("dotnet", { PATH: process.env.PATH ?? "" });
			if (!dotnet) throw new Error("dotnet SDK not found on PATH. Install from https://dot.net");
			const ext = program ? extname(program).toLowerCase() : "";
			if (program && ext === ".dll") {
				return { cmd: [dotnet, program, ...args], cwd };
			}
			const projArg =
				program && (ext === ".csproj" || ext === ".fsproj")
					? program
					: program
						? dirname(program)
						: findDotnetProjectFiles(worktreeRoot)[0]
							? resolve(worktreeRoot, findDotnetProjectFiles(worktreeRoot)[0] ?? "")
							: undefined;
			return {
				cmd: [
					dotnet,
					"run",
					...(projArg ? ["--project", projArg] : []),
					...(args.length > 0 ? ["--", ...args] : []),
				],
				cwd,
			};
		}
		case "php": {
			const php = Bun.which("php", { PATH: process.env.PATH ?? "" });
			if (!php) throw new Error("php not found on PATH.");
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [php, program, ...args], cwd };
		}
		case "python": {
			const py = resolveWorkspacePython(worktreeRoot);
			if (!py) throw new Error("python3 not found in workspace virtualenv or PATH.");
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [py, program, ...args], cwd };
		}
		case "go": {
			const go = Bun.which("go", { PATH: process.env.PATH ?? "" });
			if (!go) throw new Error("go not found on PATH.");
			return { cmd: [go, "run", program ?? ".", ...args], cwd };
		}
		case "rust": {
			const cargo = Bun.which("cargo", { PATH: process.env.PATH ?? "" });
			if (!cargo) throw new Error("cargo not found on PATH.");
			return { cmd: [cargo, "run", ...(args.length > 0 ? ["--", ...args] : [])], cwd };
		}
		case "java": {
			const java = Bun.which("java", { PATH: process.env.PATH ?? "" });
			if (!java) throw new Error("java not found on PATH.");
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [java, program, ...args], cwd };
		}
		case "ruby": {
			const ruby = Bun.which("ruby", { PATH: process.env.PATH ?? "" });
			if (!ruby) throw new Error("ruby not found on PATH.");
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [ruby, program, ...args], cwd };
		}
		case "shell": {
			const sh = Bun.which("bash", { PATH: process.env.PATH ?? "" }) ?? "sh";
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [sh, program, ...args], cwd };
		}
		default: {
			if (!program) throw new Error("Configuration requires 'program' or 'command'.");
			return { cmd: [program, ...args], cwd };
		}
	}
}

export interface RunProcessHandle {
	stdout?: ReadableStream<Uint8Array>;
	stderr?: ReadableStream<Uint8Array>;
	exited: Promise<number>;
	kill: () => void;
}

export type RunProcessSpawn = (
	cmd: string[],
	options: { cwd: string; env: NodeJS.ProcessEnv; runEnv: NodeJS.ProcessEnv },
) => Promise<RunProcessHandle>;

async function defaultSpawn(
	cmd: string[],
	options: { cwd: string; env: NodeJS.ProcessEnv; runEnv: NodeJS.ProcessEnv },
): Promise<RunProcessHandle> {
	const proc = Bun.spawn(cmd, {
		cwd: options.cwd,
		stdout: "pipe",
		stderr: "pipe",
		env: { ...options.env, ...options.runEnv },
	});
	return {
		stdout: proc.stdout as ReadableStream<Uint8Array>,
		stderr: proc.stderr as ReadableStream<Uint8Array>,
		exited: proc.exited,
		kill: () => proc.kill(),
	};
}

export class RunProcessDriver implements DebugDriver {
	private proc: RunProcessHandle | null = null;
	private stopped = false;

	private readonly worktreeRoot: string;
	private readonly config: DebugConfiguration;
	private readonly callbacks: DebugDriverCallbacks;
	private readonly spawn: RunProcessSpawn;

	constructor(
		worktreeRoot: string,
		config: DebugConfiguration,
		callbacks: DebugDriverCallbacks,
		spawn: RunProcessSpawn = defaultSpawn,
	) {
		this.worktreeRoot = worktreeRoot;
		this.config = config;
		this.callbacks = callbacks;
		this.spawn = spawn;
	}

	async start(): Promise<void> {
		const { cmd, cwd } = buildRunCommand(this.config, this.worktreeRoot);
		this.callbacks.onOutput("system", `$ ${cmd.join(" ")}\n`);
		const proc = await this.spawn(cmd, {
			cwd,
			env: process.env,
			runEnv: this.config.env ?? {},
		});
		this.proc = proc;
		this.callbacks.onRunning();
		if (proc.stdout) void this.pump(proc.stdout, "stdout");
		if (proc.stderr) void this.pump(proc.stderr, "stderr");
		void proc.exited.then((code) => {
			if (!this.stopped) {
				this.stopped = true;
				this.callbacks.onOutput("system", `Process exited with code ${code}\n`);
				this.callbacks.onTerminated(code === 0 ? undefined : `Process exited with code ${code}`);
			}
		});
	}

	private async pump(
		stream: ReadableStream<Uint8Array>,
		category: "stdout" | "stderr",
	): Promise<void> {
		const reader = stream.getReader();
		const decoder = new TextDecoder();
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				const text = decoder.decode(value, { stream: true });
				if (text) this.callbacks.onOutput(category, text);
			}
		} catch {
			// Closed.
		} finally {
			reader.releaseLock();
		}
	}

	async setBreakpoints(breakpoints: readonly DebugBreakpoint[]): Promise<DebugBreakpoint[]> {
		return [...breakpoints];
	}
	async continue(): Promise<void> {}
	async pause(): Promise<void> {}
	async stepOver(): Promise<void> {}
	async stepInto(): Promise<void> {}
	async stepOut(): Promise<void> {}
	async stackTrace(): Promise<DebugStackFrame[]> {
		return [];
	}
	async scopes(): Promise<DebugScope[]> {
		return [];
	}
	async variables(): Promise<DebugVariable[]> {
		return [];
	}
	async evaluate(): Promise<DebugEvaluateResult> {
		return { result: "Not paused in a debug session.", variablesReference: 0 };
	}
	async stop(): Promise<void> {
		this.stopped = true;
		try {
			this.proc?.kill();
		} catch {}
		this.proc = null;
	}
}
