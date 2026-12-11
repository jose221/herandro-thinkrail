import { basename } from "node:path";
import type { SandboxManager, SandboxTarget } from "./manager";

const SAFE_ENV = ["CI", "TERM", "LANG", "TZ", "NO_COLOR", "FORCE_COLOR"] as const;

function quote(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * Build a RunProcessSpawn that executes a Run & Debug target inside the
 * workspace's sandbox. The returned streams are merged: the engine reports
 * stdout and stderr through one callback, so both appear on stdout.
 */
export function sandboxRunSpawn(manager: SandboxManager, target: SandboxTarget) {
	return async (
		cmd: string[],
		options: { cwd: string; env: NodeJS.ProcessEnv; runEnv: NodeJS.ProcessEnv },
	) => {
		const abort = new AbortController();
		let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
		const stdout = new ReadableStream<Uint8Array>({
			start(next) {
				controller = next;
			},
		});
		const command = cmd
			.map((part, index) => (index === 0 && part.startsWith("/") ? basename(part) : part))
			.map(quote)
			.join(" ");
		const env: Record<string, string> = {
			HOME: "/home/sandbox",
			PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		};
		for (const key of SAFE_ENV) {
			const value = options.env[key];
			if (value !== undefined) env[key] = value;
		}
		for (const [key, value] of Object.entries(options.runEnv)) {
			if (value !== undefined) env[key] = value;
		}
		const environment = await manager.ensureEnvironment(target);
		if (!environment) throw new Error("This workspace is not sandboxed.");
		const exited = (async () => {
			try {
				const result = await manager.exec(environment.id, command, options.cwd, {
					onData: (data) => controller?.enqueue(data),
					signal: abort.signal,
					env,
				});
				controller?.close();
				return result.exitCode ?? 1;
			} catch (error) {
				controller?.enqueue(
					Buffer.from(`${error instanceof Error ? error.message : String(error)}\n`),
				);
				controller?.close();
				return 1;
			}
		})();
		return {
			stdout,
			exited,
			kill: () => abort.abort(),
		};
	};
}
