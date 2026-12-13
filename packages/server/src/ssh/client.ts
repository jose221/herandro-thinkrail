import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SSH_LIMITS, type SshHost } from "@thinkrail/contracts";
import { expandHome, secretStore, sshDir } from "./store";

const ASKPASS_BODY = "#!/bin/sh\nprintf '%s\\n' \"$TR_SSH_SECRET\"\n";

export interface SshInvocation {
	argv: string[];
	env: Record<string, string>;
}

function askpassPath(): string {
	const path = join(sshDir(), "askpass.sh");
	if (!existsSync(path)) {
		writeFileSync(path, ASKPASS_BODY, { mode: 0o700 });
		chmodSync(path, 0o700);
	}
	return path;
}

function controlDir(): string {
	const base = process.platform === "win32" ? tmpdir() : "/tmp";
	const dir = join(base, `trssh-${process.getuid?.() ?? "u"}`);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	return dir;
}

export interface BuildOptions {
	/** Tunnel flags (`-N`, forwards) are appended by the caller; this only shapes the connection. */
	multiplex?: boolean;
	extra?: string[];
}

/**
 * Builds the `ssh` argv and the child environment for one host. Credentials reach ssh only through a
 * private `SSH_ASKPASS` helper reading a child-only environment variable — never argv, never a file.
 */
export async function buildSshInvocation(
	host: SshHost,
	options: BuildOptions = {},
): Promise<SshInvocation> {
	if (process.platform === "win32" && host.hasSecret)
		throw new Error("Stored SSH passwords need macOS or Linux.");
	const argv: string[] = [
		"ssh",
		"-o",
		`StrictHostKeyChecking=${host.hostKeyFingerprint ? "yes" : "accept-new"}`,
		"-o",
		`UserKnownHostsFile=${join(sshDir(), "known_hosts")}`,
		"-o",
		"GlobalKnownHostsFile=/dev/null",
		"-o",
		"HashKnownHosts=no",
		"-o",
		"ConnectTimeout=10",
		"-o",
		"LogLevel=ERROR",
		"-o",
		"ServerAliveInterval=15",
		"-o",
		"ServerAliveCountMax=3",
		"-o",
		"NumberOfPasswordPrompts=1",
		"-o",
		"ForwardAgent=no",
		"-o",
		"ForwardX11=no",
		"-o",
		"ClearAllForwardings=no",
		"-p",
		String(host.port),
		"-l",
		host.username,
	];
	const env: Record<string, string> = {};
	const secret = host.hasSecret ? await secretStore().get(host.id) : null;
	if (host.hasSecret && secret === null)
		throw new Error("The stored secret for this host is missing. Edit the host and set it again.");

	if (host.auth === "password") {
		argv.push(
			"-o",
			"PreferredAuthentications=password,keyboard-interactive",
			"-o",
			"PubkeyAuthentication=no",
			"-o",
			"IdentityAgent=none",
		);
	} else if (host.auth === "key") {
		argv.push(
			"-i",
			expandHome(host.identityFile ?? ""),
			"-o",
			"IdentitiesOnly=yes",
			"-o",
			"IdentityAgent=none",
		);
	}
	if (secret !== null) {
		env.SSH_ASKPASS = askpassPath();
		env.SSH_ASKPASS_REQUIRE = "force";
		env.TR_SSH_SECRET = secret;
		env.DISPLAY = process.env.DISPLAY ?? ":0";
	} else {
		argv.push("-o", "BatchMode=yes");
	}
	if (options.multiplex && process.platform !== "win32") {
		argv.push(
			"-o",
			"ControlMaster=auto",
			"-o",
			"ControlPersist=60",
			"-o",
			`ControlPath=${join(controlDir(), "%C")}`,
		);
	}
	argv.push(...(options.extra ?? []));
	return { argv, env };
}

export interface RunResult {
	exitCode: number | null;
	stdout: string;
	stderr: string;
	truncated: boolean;
	timedOut: boolean;
	launchFailed: boolean;
	durationMs: number;
}

async function readCapped(
	stream: ReadableStream<Uint8Array>,
	limit: number,
): Promise<{ text: string; truncated: boolean }> {
	const decoder = new TextDecoder();
	let text = "";
	let truncated = false;
	for await (const chunk of stream) {
		if (truncated) continue;
		text += decoder.decode(chunk, { stream: true });
		if (text.length > limit) {
			text = text.slice(0, limit);
			truncated = true;
		}
	}
	return { text, truncated };
}

/** Runs one ssh invocation to completion under a wall-clock budget, capping what it may print. */
export async function runSsh(
	invocation: SshInvocation,
	tail: string[],
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<RunResult> {
	const startedAt = performance.now();
	let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
	try {
		proc = Bun.spawn([...invocation.argv, ...tail], {
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, ...invocation.env },
		});
	} catch (cause) {
		return {
			exitCode: null,
			stdout: "",
			stderr: cause instanceof Error ? cause.message : String(cause),
			truncated: false,
			timedOut: false,
			launchFailed: true,
			durationMs: 0,
		};
	}
	let timedOut = false;
	const timer = setTimeout(
		() => {
			timedOut = true;
			proc.kill("SIGKILL");
		},
		Math.min(Math.max(timeoutMs, 1_000), SSH_LIMITS.timeoutMs),
	);
	const onAbort = () => proc.kill("SIGKILL");
	signal?.addEventListener("abort", onAbort, { once: true });
	try {
		const [out, err, code] = await Promise.all([
			readCapped(proc.stdout, SSH_LIMITS.outputChars * 2),
			readCapped(proc.stderr, SSH_LIMITS.outputChars),
			proc.exited,
		]);
		return {
			exitCode: proc.signalCode ? null : code,
			stdout: out.text,
			stderr: err.text,
			truncated: out.truncated || err.truncated,
			timedOut,
			launchFailed: false,
			durationMs: Math.round(performance.now() - startedAt),
		};
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", onAbort);
	}
}
