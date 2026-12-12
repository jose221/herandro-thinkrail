import { spawn } from "bun-pty";
import type { SandboxManager, SandboxTarget } from "./manager";
import { sandboxContainerName } from "./manager";

function dockerEnv(): Record<string, string> {
	const env: Record<string, string> = {
		PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
	};
	for (const name of [
		"HOME",
		"DOCKER_HOST",
		"DOCKER_CONTEXT",
		"DOCKER_CONFIG",
		"DOCKER_TLS_VERIFY",
		"DOCKER_CERT_PATH",
	]) {
		const value = process.env[name];
		if (value !== undefined) env[name] = value;
	}
	return env;
}

/**
 * A workspace terminal as a local PTY around `docker exec -it`. The local PTY
 * carries input/output and resize; the container gets its own TTY.
 */
export async function sandboxTerminalPty(
	manager: SandboxManager,
	target: SandboxTarget,
	size: { cols: number; rows: number },
) {
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("This workspace is not sandboxed.");
	manager.touch(environment.id);
	const user = await manager.user(environment.id);
	return spawn(
		"docker",
		[
			"exec",
			"-it",
			"--workdir",
			target.worktreePath,
			"--user",
			user,
			"-e",
			"HOME=/home/sandbox",
			"-e",
			"TERM=xterm-256color",
			"-e",
			"PS1=sandbox@\\h:\\w\\$ ",
			sandboxContainerName(environment.id),
			"bash",
			"-l",
		],
		{
			name: "xterm-256color",
			cwd: target.worktreePath,
			cols: size.cols,
			rows: size.rows,
			env: dockerEnv(),
		},
	);
}
