import { randomUUID } from "node:crypto";
import {
	appendFileSync,
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	SSH_LIMITS,
	type SshAuditEntry,
	type SshForward,
	type SshHost,
	type SshHostInput,
} from "@thinkrail/contracts";
import { dataDir } from "../persistence";
import { isSafeAllowEntry } from "./policy";
import { defaultSecretStore, type SecretStore } from "./secrets";

const HOSTS_FILE = "hosts.json";
const AUDIT_FILE = "audit.jsonl";
const ALIAS = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const HOSTNAME = /^[A-Za-z0-9][A-Za-z0-9.:_-]*$/;
const USERNAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

let secrets: SecretStore | null = null;

export function secretStore(): SecretStore {
	secrets ??= defaultSecretStore();
	return secrets;
}

export function setSecretStoreForTests(store: SecretStore | null): void {
	secrets = store;
}

export function sshDir(): string {
	const dir = join(dataDir(), "ssh");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	return dir;
}

export function expandHome(path: string): string {
	if (path === "~") return homedir();
	if (path.startsWith("~/")) return join(homedir(), path.slice(2));
	return path;
}

function readHosts(): SshHost[] {
	try {
		const parsed: unknown = JSON.parse(readFileSync(join(sshDir(), HOSTS_FILE), "utf8"));
		const list = (parsed as { hosts?: unknown }).hosts;
		return Array.isArray(list)
			? list.filter((host): host is SshHost => !!host && typeof (host as SshHost).id === "string")
			: [];
	} catch {
		return [];
	}
}

function writeHosts(hosts: SshHost[]): void {
	const path = join(sshDir(), HOSTS_FILE);
	const tmp = `${path}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify({ version: 1, hosts }, null, 2), { mode: 0o600 });
	renameSync(tmp, path);
	chmodSync(path, 0o600);
}

export function listSshHosts(): SshHost[] {
	return readHosts().sort((a, b) => a.alias.localeCompare(b.alias));
}

/** Resolves by id or (case-insensitive) alias — the agent only ever knows aliases. */
export function findSshHost(idOrAlias: string): SshHost | undefined {
	const needle = idOrAlias.trim().toLowerCase();
	return readHosts().find((host) => host.id === idOrAlias || host.alias.toLowerCase() === needle);
}

export function requireSshHost(idOrAlias: string): SshHost {
	const host = findSshHost(idOrAlias);
	if (!host) throw new Error(`No SSH host named "${idOrAlias}".`);
	return host;
}

function port(value: unknown, label: string): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 65_535)
		throw new Error(`${label} must be a port between 1 and 65535.`);
	return value;
}

function normalizeForwards(input: SshHostInput["forwards"]): SshForward[] {
	const list = input ?? [];
	if (list.length > SSH_LIMITS.maxForwards)
		throw new Error(`A host can have at most ${SSH_LIMITS.maxForwards} port forwards.`);
	const seen = new Set<number>();
	return list.map((forward) => {
		const localPort = port(forward.localPort, "The local port");
		const remotePort = port(forward.remotePort, "The remote port");
		const remoteHost = (forward.remoteHost || "127.0.0.1").trim();
		if (!HOSTNAME.test(remoteHost) || remoteHost.length > SSH_LIMITS.host)
			throw new Error(`"${remoteHost}" is not a valid remote host.`);
		if (seen.has(localPort)) throw new Error(`Local port ${localPort} is repeated on this host.`);
		seen.add(localPort);
		const label = forward.label?.trim().slice(0, 80);
		return {
			id: forward.id || randomUUID(),
			localPort,
			remoteHost,
			remotePort,
			...(label ? { label } : {}),
		};
	});
}

/** Local ports claimed by every saved host except `exceptId` — a port can serve one tunnel at a time. */
export function claimedLocalPorts(exceptId?: string): Map<number, string> {
	const claimed = new Map<number, string>();
	for (const host of readHosts()) {
		if (host.id === exceptId) continue;
		for (const forward of host.forwards) claimed.set(forward.localPort, host.alias);
		if (host.socksPort) claimed.set(host.socksPort, host.alias);
	}
	return claimed;
}

export async function saveSshHost(input: SshHostInput): Promise<SshHost> {
	const hosts = readHosts();
	const existing = input.id ? hosts.find((host) => host.id === input.id) : undefined;
	if (input.id && !existing) throw new Error("That SSH host no longer exists.");

	const alias = input.alias.trim();
	if (!ALIAS.test(alias) || alias.length > SSH_LIMITS.alias)
		throw new Error("The alias may use letters, numbers, dot, dash and underscore (max 48).");
	if (
		hosts.some(
			(host) => host.id !== existing?.id && host.alias.toLowerCase() === alias.toLowerCase(),
		)
	)
		throw new Error(`The alias "${alias}" is already used.`);
	const hostname = input.host.trim();
	if (!HOSTNAME.test(hostname) || hostname.length > SSH_LIMITS.host)
		throw new Error("Enter a valid host name or IP address.");
	const username = input.username.trim();
	if (!USERNAME.test(username) || username.length > SSH_LIMITS.username)
		throw new Error("Enter a valid user name.");
	const sshPort = port(input.port ?? 22, "The SSH port");
	const identityFile = input.identityFile?.trim() || undefined;
	if (identityFile?.startsWith("-")) throw new Error("The key path cannot start with a dash.");
	if (input.auth === "key" && !identityFile)
		throw new Error("Key authentication needs a private key path.");

	const forwards = normalizeForwards(input.forwards);
	const socksPort =
		input.socksPort === null
			? undefined
			: input.socksPort !== undefined
				? port(input.socksPort, "The SOCKS port")
				: existing?.socksPort;
	const claimed = claimedLocalPorts(existing?.id);
	for (const used of [...forwards.map((f) => f.localPort), ...(socksPort ? [socksPort] : [])]) {
		const owner = claimed.get(used);
		if (owner) throw new Error(`Local port ${used} is already used by "${owner}".`);
	}
	if (socksPort && forwards.some((forward) => forward.localPort === socksPort))
		throw new Error("The SOCKS port collides with a forward on this host.");

	const allowedCommands = (input.allowedCommands ?? existing?.allowedCommands ?? [])
		.map((entry) => entry.trim())
		.filter((entry) => entry.length > 0);
	const unsafe = allowedCommands.find((entry) => !isSafeAllowEntry(entry));
	if (unsafe) throw new Error(`"${unsafe}" is not a plain command prefix (no shell syntax).`);

	const id = existing?.id ?? randomUUID();
	let hasSecret = existing?.hasSecret ?? false;
	if (input.secret !== undefined) {
		if (input.secret === "") {
			await secretStore().delete(id);
			hasSecret = false;
		} else {
			if (input.secret.length > SSH_LIMITS.secretChars) throw new Error("The secret is too long.");
			await secretStore().set(id, input.secret);
			hasSecret = true;
		}
	}
	if (input.auth === "password" && !hasSecret)
		throw new Error("Password authentication needs a password.");

	const now = Date.now();
	const hostChanged = !!existing && (existing.host !== hostname || existing.port !== sshPort);
	const host: SshHost = {
		id,
		alias,
		host: hostname,
		port: sshPort,
		username,
		auth: input.auth,
		...(identityFile ? { identityFile } : {}),
		hasSecret,
		policy: input.policy ?? existing?.policy ?? "ask",
		allowedCommands,
		allowAgentTunnels: input.allowAgentTunnels ?? existing?.allowAgentTunnels ?? false,
		forwards,
		...(socksPort ? { socksPort } : {}),
		autoReconnect: input.autoReconnect ?? existing?.autoReconnect ?? true,
		checkIntervalSec: Math.min(
			300,
			Math.max(5, Math.round(input.checkIntervalSec ?? existing?.checkIntervalSec ?? 15)),
		),
		...(existing?.hostKeyFingerprint && !hostChanged
			? { hostKeyFingerprint: existing.hostKeyFingerprint }
			: {}),
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
	writeHosts(existing ? hosts.map((h) => (h.id === id ? host : h)) : [...hosts, host]);
	return host;
}

export function pinSshHostKey(id: string, fingerprint: string): void {
	const hosts = readHosts();
	writeHosts(
		hosts.map((host) => (host.id === id ? { ...host, hostKeyFingerprint: fingerprint } : host)),
	);
}

export async function deleteSshHost(id: string): Promise<void> {
	const hosts = readHosts();
	if (!hosts.some((host) => host.id === id)) return;
	await secretStore().delete(id);
	writeHosts(hosts.filter((host) => host.id !== id));
}

export function appendSshAudit(entry: Omit<SshAuditEntry, "id" | "at">): SshAuditEntry {
	const full: SshAuditEntry = {
		id: randomUUID(),
		at: Date.now(),
		...entry,
		detail: entry.detail.slice(0, 500),
	};
	const path = join(sshDir(), AUDIT_FILE);
	appendFileSync(path, `${JSON.stringify(full)}\n`, { mode: 0o600 });
	trimAudit(path);
	return full;
}

function trimAudit(path: string): void {
	try {
		const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
		if (lines.length <= SSH_LIMITS.auditEntries * 2) return;
		writeFileSync(path, `${lines.slice(-SSH_LIMITS.auditEntries).join("\n")}\n`, { mode: 0o600 });
	} catch {
		// the audit log is best-effort housekeeping
	}
}

export function listSshAudit(limit = 100): SshAuditEntry[] {
	const path = join(sshDir(), AUDIT_FILE);
	if (!existsSync(path)) return [];
	const entries: SshAuditEntry[] = [];
	for (const line of readFileSync(path, "utf8").split("\n")) {
		if (!line) continue;
		try {
			entries.push(JSON.parse(line) as SshAuditEntry);
		} catch {
			// skip a torn line
		}
	}
	return entries.slice(-Math.min(Math.max(limit, 1), SSH_LIMITS.auditEntries)).reverse();
}

export function clearSshAudit(): void {
	writeFileSync(join(sshDir(), AUDIT_FILE), "", { mode: 0o600 });
}
