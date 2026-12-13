import { join } from "node:path";
import {
	SSH_LIMITS,
	type SshAuditEntry,
	type SshExecResult,
	type SshHost,
	type SshTestResult,
} from "@thinkrail/contracts";
import { buildSshInvocation, runSsh } from "./client";
import { checkReadonlyCommand, validateCommandShape } from "./policy";
import { redactOutput } from "./redact";
import { appendSshAudit, pinSshHostKey, requireSshHost, secretStore, sshDir } from "./store";

export type SshSource = "user" | "agent";

export interface ExecRequest {
	host: string;
	command: string;
	source: SshSource;
	timeoutMs?: number;
	signal?: AbortSignal;
	/** Asks the person to confirm an agent command on an `ask` host. Absent means "cannot ask" → decline. */
	approve?: (request: { alias: string; command: string }) => Promise<boolean>;
}

function audit(
	host: SshHost,
	source: SshSource,
	outcome: SshAuditEntry["outcome"],
	detail: string,
	extra: Partial<SshAuditEntry> = {},
): void {
	appendSshAudit({
		hostId: host.id,
		alias: host.alias,
		action: "exec",
		source,
		outcome,
		detail,
		...extra,
	});
}

/**
 * Runs one command on a saved host. People act as themselves (no gate); an agent is held to the host's
 * policy: `readonly` allow-list, per-command confirmation, or open. Every attempt is audited and the
 * output is redacted and bounded before it is returned.
 */
export async function execOnHost(request: ExecRequest): Promise<SshExecResult> {
	const host = requireSshHost(request.host);
	const shape = validateCommandShape(request.command);
	if (!shape.ok) {
		audit(host, request.source, "denied", request.command);
		throw new Error(shape.reason);
	}
	const command = request.command.trim();

	if (request.source === "agent") {
		if (host.policy === "readonly") {
			const verdict = checkReadonlyCommand(command, host.allowedCommands);
			if (!verdict.ok) {
				audit(host, "agent", "denied", command);
				throw new Error(`Blocked by the read-only policy of "${host.alias}": ${verdict.reason}`);
			}
		} else if (host.policy === "ask") {
			const approved = request.approve
				? await request.approve({ alias: host.alias, command })
				: false;
			if (!approved) {
				audit(host, "agent", "declined", command);
				throw new Error(`The person declined to run this command on "${host.alias}".`);
			}
		}
	}

	const invocation = await buildSshInvocation(host, { multiplex: true });
	const run = await runSsh(
		invocation,
		["--", host.host, command],
		request.timeoutMs ?? SSH_LIMITS.defaultTimeoutMs,
		request.signal,
	);
	if (run.launchFailed) {
		audit(host, request.source, "error", command);
		throw new Error(`Could not start ssh: ${run.stderr}`);
	}
	const known = [invocation.env.TR_SSH_SECRET ?? ""].filter(Boolean);
	const out = redactOutput(run.stdout, known);
	const err = redactOutput(run.stderr, known);
	const cap = (text: string) =>
		text.length > SSH_LIMITS.outputChars ? text.slice(0, SSH_LIMITS.outputChars) : text;
	const result: SshExecResult = {
		hostId: host.id,
		alias: host.alias,
		command,
		exitCode: run.exitCode,
		stdout: cap(out.text),
		stderr: cap(err.text),
		truncated:
			run.truncated ||
			out.text.length > SSH_LIMITS.outputChars ||
			err.text.length > SSH_LIMITS.outputChars,
		timedOut: run.timedOut,
		redactions: out.count + err.count,
		durationMs: run.durationMs,
	};
	audit(host, request.source, run.exitCode === 255 || run.timedOut ? "error" : "ok", command, {
		exitCode: run.exitCode,
		durationMs: run.durationMs,
	});
	return result;
}

async function fingerprintOf(host: SshHost): Promise<string | undefined> {
	const target = host.port === 22 ? host.host : `[${host.host}]:${host.port}`;
	const proc = Bun.spawn(["ssh-keygen", "-l", "-F", target, "-f", join(sshDir(), "known_hosts")], {
		stdout: "pipe",
		stderr: "ignore",
	});
	const text = await new Response(proc.stdout).text();
	await proc.exited;
	return /SHA256:[A-Za-z0-9+/=]+/.exec(text)?.[0];
}

/** Connects once, reports what it found, and pins the server's host key on first success. */
export async function testHost(idOrAlias: string): Promise<SshTestResult> {
	const host = requireSshHost(idOrAlias);
	const invocation = await buildSshInvocation(host, { multiplex: false });
	const run = await runSsh(invocation, ["--", host.host, "uname -sr"], 15_000);
	const ok = run.exitCode === 0;
	const fingerprint = ok ? await fingerprintOf(host) : undefined;
	if (ok && fingerprint && !host.hostKeyFingerprint) pinSshHostKey(host.id, fingerprint);
	appendSshAudit({
		hostId: host.id,
		alias: host.alias,
		action: "test",
		source: "user",
		outcome: ok ? "ok" : "error",
		detail: ok ? "connection test" : (run.stderr.trim().split("\n")[0] ?? "failed").slice(0, 200),
		durationMs: run.durationMs,
	});
	const known = host.hasSecret ? [(await secretStore().get(host.id)) ?? ""].filter(Boolean) : [];
	return {
		ok,
		durationMs: run.durationMs,
		...(ok
			? { remoteInfo: redactOutput(run.stdout.trim(), known).text }
			: { error: redactOutput(run.stderr.trim() || "Connection failed.", known).text }),
		...(fingerprint ? { hostKeyFingerprint: fingerprint } : {}),
	};
}
