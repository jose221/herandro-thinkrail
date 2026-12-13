import { connect, createServer } from "node:net";
import type { SshHost, SshTunnelState, SshTunnelStatus } from "@thinkrail/contracts";
import { type Supervised, spawnSupervised } from "../subprocess";
import { buildSshInvocation } from "./client";
import { appendSshAudit, listSshHosts, requireSshHost } from "./store";

const READY_TIMEOUT_MS = 12_000;
const BACKOFF_MAX_MS = 30_000;

interface Entry {
	state: SshTunnelState;
	since?: number | undefined;
	attempts: number;
	lastError?: string | undefined;
	child?: Supervised | undefined;
	retry?: ReturnType<typeof setTimeout> | undefined;
	stopRequested: boolean;
	generation: number;
}

const entries = new Map<string, Entry>();

function entryFor(hostId: string): Entry {
	let entry = entries.get(hostId);
	if (!entry) {
		entry = { state: "stopped", attempts: 0, stopRequested: false, generation: 0 };
		entries.set(hostId, entry);
	}
	return entry;
}

function currentState(entry: Entry): SshTunnelState {
	return entry.state;
}

function portFree(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const server = createServer();
		server.once("error", () => resolve(false));
		server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
	});
}

function portOpen(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect({ port, host: "127.0.0.1" });
		socket.once("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.once("error", () => resolve(false));
	});
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function tunnelPorts(host: SshHost): number[] {
	return [
		...host.forwards.map((forward) => forward.localPort),
		...(host.socksPort ? [host.socksPort] : []),
	];
}

/** The ssh flags that open this host's forwards, all bound to loopback only. */
export function tunnelArgs(host: SshHost): string[] {
	const args = ["-N", "-T", "-o", "ExitOnForwardFailure=yes"];
	for (const forward of host.forwards)
		args.push("-L", `127.0.0.1:${forward.localPort}:${forward.remoteHost}:${forward.remotePort}`);
	if (host.socksPort) args.push("-D", `127.0.0.1:${host.socksPort}`);
	args.push("--", host.host);
	return args;
}

function statusOf(host: SshHost): SshTunnelStatus {
	const entry = entries.get(host.id);
	return {
		hostId: host.id,
		alias: host.alias,
		state: entry?.state ?? "stopped",
		attempts: entry?.attempts ?? 0,
		...(entry?.since ? { since: entry.since } : {}),
		...(entry?.lastError ? { lastError: entry.lastError } : {}),
		forwards: host.forwards,
		...(host.socksPort ? { socksPort: host.socksPort } : {}),
	};
}

export function listTunnelStatus(): SshTunnelStatus[] {
	return listSshHosts()
		.filter((host) => host.forwards.length > 0 || host.socksPort)
		.map(statusOf);
}

async function launch(host: SshHost, entry: Entry): Promise<void> {
	const generation = ++entry.generation;
	entry.state = entry.attempts > 0 ? "reconnecting" : "starting";
	entry.since = Date.now();
	const invocation = await buildSshInvocation(host, { extra: tunnelArgs(host) });
	if (entry.generation !== generation || entry.stopRequested) return;
	const child = spawnSupervised(invocation.argv, {
		env: { ...process.env, ...invocation.env },
		exitWithParent: true,
	});
	entry.child = child;

	const ports = tunnelPorts(host);
	const probe = ports[0];
	const deadline = Date.now() + READY_TIMEOUT_MS;
	let exited = false;
	void child.exited.then((code) => {
		exited = true;
		if (entry.generation !== generation) return;
		entry.child = undefined;
		if (entry.stopRequested) {
			entry.state = "stopped";
			return;
		}
		const reason =
			child.stderrTail().trim().split("\n").slice(-2).join(" ") ||
			`ssh exited (${code ?? "signal"})`;
		entry.lastError = reason.slice(0, 300);
		if (host.autoReconnect) {
			entry.attempts += 1;
			entry.state = "reconnecting";
			const delay = Math.min(BACKOFF_MAX_MS, 1_000 * 2 ** Math.min(entry.attempts, 5));
			entry.retry = setTimeout(() => {
				entry.retry = undefined;
				if (entry.stopRequested) return;
				retryLaunch(host.id, entry);
			}, delay);
		} else {
			entry.state = "error";
		}
	});

	while (!exited && probe !== undefined && Date.now() < deadline) {
		if (await portOpen(probe)) {
			entry.state = "running";
			entry.since = Date.now();
			entry.attempts = 0;
			entry.lastError = undefined;
			return;
		}
		await sleep(250);
	}
	if (!exited && entry.generation === generation) {
		entry.lastError = "The tunnel did not become ready in time.";
		await child.stop();
	}
}

function retryLaunch(hostId: string, entry: Entry): void {
	const fresh = listSshHosts().find((candidate) => candidate.id === hostId);
	if (fresh) void launch(fresh, entry).catch(markFailed(entry));
}

function markFailed(entry: Entry): (cause: unknown) => void {
	return (cause) => {
		entry.state = "error";
		entry.lastError = cause instanceof Error ? cause.message : String(cause);
	};
}

export async function startTunnel(
	idOrAlias: string,
	source: "user" | "agent" = "user",
): Promise<SshTunnelStatus> {
	const host = requireSshHost(idOrAlias);
	if (host.forwards.length === 0 && !host.socksPort)
		throw new Error(`"${host.alias}" has no port forwards or SOCKS port configured.`);
	if (source === "agent" && !host.allowAgentTunnels)
		throw new Error(`The agent may not open tunnels for "${host.alias}".`);
	const entry = entryFor(host.id);
	if (entry.state === "running" || entry.state === "starting" || entry.state === "reconnecting")
		return statusOf(host);
	for (const other of listSshHosts()) {
		if (other.id === host.id) continue;
		const busy = entries.get(other.id);
		if (busy && busy.state !== "stopped" && busy.state !== "error") {
			const clash = tunnelPorts(other).find((port) => tunnelPorts(host).includes(port));
			if (clash) throw new Error(`Local port ${clash} is in use by the "${other.alias}" tunnel.`);
		}
	}
	for (const port of tunnelPorts(host)) {
		if (!(await portFree(port)))
			throw new Error(`Local port ${port} is already in use on this machine.`);
	}
	entry.stopRequested = false;
	entry.attempts = 0;
	entry.lastError = undefined;
	appendSshAudit({
		hostId: host.id,
		alias: host.alias,
		action: "tunnel.start",
		source,
		outcome: "ok",
		detail: tunnelPorts(host).join(", "),
	});
	await launch(host, entry);
	const settled = currentState(entry);
	if (settled !== "running" && settled !== "reconnecting") entry.state = "error";
	return statusOf(host);
}

export async function stopTunnel(
	idOrAlias: string,
	source: "user" | "agent" = "user",
): Promise<SshTunnelStatus> {
	const host = requireSshHost(idOrAlias);
	if (source === "agent" && !host.allowAgentTunnels)
		throw new Error(`The agent may not close tunnels for "${host.alias}".`);
	const entry = entryFor(host.id);
	entry.stopRequested = true;
	entry.generation += 1;
	if (entry.retry) clearTimeout(entry.retry);
	entry.retry = undefined;
	await entry.child?.stop();
	entry.child = undefined;
	entry.state = "stopped";
	entry.since = undefined;
	appendSshAudit({
		hostId: host.id,
		alias: host.alias,
		action: "tunnel.stop",
		source,
		outcome: "ok",
		detail: "",
	});
	return statusOf(host);
}

export async function stopAllTunnels(): Promise<void> {
	await Promise.all(
		[...entries.entries()].map(async ([, entry]) => {
			entry.stopRequested = true;
			entry.generation += 1;
			if (entry.retry) clearTimeout(entry.retry);
			await entry.child?.stop();
			entry.state = "stopped";
		}),
	);
}
