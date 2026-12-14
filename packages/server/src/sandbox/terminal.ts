import { spawn } from "bun-pty";
import { augmentedDockerPath, resolveDockerBinary, resolveDockerHost } from "./dockerSetup";
import type { SandboxManager, SandboxTarget } from "./manager";
import { sandboxContainerName } from "./manager";

function dockerEnv(): Record<string, string> {
	const resolvedHost = resolveDockerHost();
	const env: Record<string, string> = {
		PATH: augmentedDockerPath(process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"),
		...(resolvedHost ? { DOCKER_HOST: resolvedHost } : {}),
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
	options: { start?: boolean; cleanProfile?: boolean } = {},
) {
	const existing =
		options.start === false ? manager.environmentForWorkspace(target.workspaceId) : null;
	const running =
		existing && (existing.state === "running" || existing.state === "idle") ? existing : null;
	if (options.start === false && !running) {
		throw new Error("No sandbox is running for this workspace.");
	}
	const environment = options.start === false ? running : await manager.ensureEnvironment(target);
	if (!environment) throw new Error("This workspace is not sandboxed.");
	manager.touch(environment.id);
	const user = await manager.user(environment.id);
	return spawn(
		resolveDockerBinary() ?? "docker",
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
			...(options.cleanProfile ? ["--noprofile", "--norc"] : ["-l"]),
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
