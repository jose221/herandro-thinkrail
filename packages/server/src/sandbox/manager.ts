import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import type {
	SandboxAllowScope,
	SandboxDenials,
	SandboxEngineActionResult,
	SandboxEnvironment,
	SandboxMode,
	SandboxPruneResult,
	SandboxServiceLink,
	SandboxSettings,
	SandboxState,
	SandboxStatus,
	SandboxUsage,
} from "@thinkrail/contracts";
import { DEFAULT_SANDBOX_ALLOW, SANDBOX_MAX_ENVIRONMENTS } from "@thinkrail/contracts";
import {
	type DockerActionOutcome,
	installDockerEngine,
	startDockerEngineDaemon,
} from "./dockerSetup";
import type { SandboxContainerSpec, SandboxEngine, SandboxExecOptions } from "./engine";
import type { SandboxGitBroker } from "./gitBroker";
import { sandboxUser } from "./identity";
import {
	legacySandboxResourceNames,
	SANDBOX_LINK_DOMAIN,
	sandboxProjectSlug,
	sandboxResourceNames,
	sandboxServiceLinkBridgeName,
	sandboxServiceLinkHost,
	sandboxShortId,
} from "./names";
import type { SandboxStore } from "./store";

export type SandboxWorkspaceKind = "default" | "managed" | "external" | "chat";

export interface SandboxTarget {
	workspaceId: string;
	projectId: string;
	projectName: string;
	worktreePath: string;
	projectPath: string;
	kind: SandboxWorkspaceKind;
}

function mountPathFor(target: SandboxTarget, mode: SandboxMode): string {
	if (target.kind === "default") return target.projectPath;
	if (mode === "project" && target.kind === "managed") return dirname(target.worktreePath);
	return target.worktreePath;
}

const RECOVERABLE_START_ERROR =
	/(?:sandbox\s+)?network\b.*not found|no such network|no such container|endpoint\b.*not found|not attached to|invalid mount config.*bind source path does not exist|bind source path does not exist/i;

function isRecoverableStartError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return RECOVERABLE_START_ERROR.test(message);
}

const DEFAULT_IMAGE = "thinkrail/sandbox-base:5";
const DEFAULT_PROXY_IMAGE = "thinkrail-sandbox-proxy:3";
const DEFAULT_INGRESS_IMAGE = "thinkrail-sandbox-ingress:2";
const DEFAULT_TCP_IMAGE = "thinkrail-sandbox-tcp:1";
const DEFAULT_BROWSER_IMAGE = "thinkrail-sandbox-browser:1";

const HOST_PATTERN =
	/^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

interface ParsedCidr {
	family: 4 | 6;
	value: bigint;
	prefix: number;
	bits: number;
}

function ipv4ToBigInt(ip: string): bigint | null {
	const parts = ip.split(".");
	if (parts.length !== 4) return null;
	let out = 0n;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const n = Number(part);
		if (n < 0 || n > 255) return null;
		out = (out << 8n) | BigInt(n);
	}
	return out;
}

function ipv6ToBigInt(raw: string): bigint | null {
	let ip = raw.toLowerCase();
	const v4Idx = ip.lastIndexOf(":");
	if (ip.includes(".")) {
		if (v4Idx < 0) return null;
		const v4 = ipv4ToBigInt(ip.slice(v4Idx + 1));
		if (v4 === null) return null;
		const hi = ((v4 >> 16n) & 0xffffn).toString(16);
		const lo = (v4 & 0xffffn).toString(16);
		ip = `${ip.slice(0, v4Idx)}:${hi}:${lo}`;
	}
	const halves = ip.split("::");
	if (halves.length > 2) return null;
	const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
	const missing = 8 - left.length - right.length;
	if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) {
		return null;
	}
	const groups = [...left, ...new Array<string>(Math.max(0, missing)).fill("0"), ...right];
	if (groups.length !== 8) return null;
	let out = 0n;
	for (const group of groups) {
		if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
		out = (out << 16n) | BigInt(Number.parseInt(group, 16));
	}
	return out;
}

function parseCidr(raw: string): ParsedCidr | null {
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed) return null;
	const slash = trimmed.indexOf("/");
	const ipPart = slash >= 0 ? trimmed.slice(0, slash) : trimmed;
	const family = isIP(ipPart);
	if (family !== 4 && family !== 6) return null;
	const bits = family === 4 ? 32 : 128;
	let prefix = bits;
	if (slash >= 0) {
		const prefixRaw = trimmed.slice(slash + 1);
		if (!/^\d+$/.test(prefixRaw)) return null;
		prefix = Number.parseInt(prefixRaw, 10);
		if (prefix < 0 || prefix > bits) return null;
	}
	const value = family === 4 ? ipv4ToBigInt(ipPart) : ipv6ToBigInt(ipPart);
	if (value === null) return null;
	return { family, value, prefix, bits };
}

function matchesCidr(ip: ParsedCidr, cidr: ParsedCidr): boolean {
	if (ip.family !== cidr.family) return false;
	const shift = BigInt(ip.bits - cidr.prefix);
	return ip.value >> shift === cidr.value >> shift;
}

function mustParseCidr(raw: string): ParsedCidr {
	const parsed = parseCidr(raw);
	if (!parsed) throw new Error(`Invalid CIDR literal: ${raw}`);
	return parsed;
}

const ALLOWED_PRIVATE_SUPERNETS = [
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
	"100.64.0.0/10",
	"fc00::/7",
].map(mustParseCidr);

/**
 * Validate and normalize an explicit private/VPN CIDR or IP literal.
 * Only subsets of RFC1918 (10/8, 172.16/12, 192.168/16), CGNAT/Tailscale (100.64/10),
 * and IPv6 ULA (fc00::/7) are accepted. Loopback, link-local/IMDS, and public ranges return null.
 */
export function normalizeSandboxPrivateCidr(raw: string): string | null {
	const trimmed = raw
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/g, "");
	const parsed = parseCidr(trimmed);
	if (!parsed) return null;
	// Reject IPv4-mapped IPv6 forms to prevent bypassing IPv4 checks.
	if (parsed.family === 6 && parsed.value >> 32n === 0xffffn) return null;
	const minPrefix = parsed.family === 4 ? 8 : 7;
	if (parsed.prefix < minPrefix) return null;
	const insideAllowed = ALLOWED_PRIVATE_SUPERNETS.some(
		(parent) =>
			parent.family === parsed.family &&
			parsed.prefix >= parent.prefix &&
			matchesCidr(parsed, parent),
	);
	if (!insideAllowed) return null;
	const slash = trimmed.indexOf("/");
	const ipPart = slash >= 0 ? trimmed.slice(0, slash) : trimmed;
	return `${ipPart}/${parsed.prefix}`;
}

function isPrivateIpLiteral(host: string): boolean {
	if (isIP(host) === 4) {
		const [a = 0, b = 0] = host.split(".").map(Number);
		return (
			a === 10 ||
			a === 127 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			a === 0
		);
	}
	if (isIP(host) === 6) {
		const lower = host.toLowerCase();
		return (
			lower === "::1" ||
			lower.startsWith("fc") ||
			lower.startsWith("fd") ||
			lower.startsWith("fe80:")
		);
	}
	return false;
}

/** Normalize and validate an allowlist hostname or wildcard domain (e.g. `go.dev`, `*.golang.org`). */
export function normalizeSandboxHost(raw: string): string | null {
	const host = raw.trim().toLowerCase().replace(/\.$/, "");
	if (
		!host ||
		host === "*" ||
		host === "*.*" ||
		host === "localhost" ||
		host.endsWith(".localhost")
	) {
		return null;
	}
	if (isIP(host) !== 0) {
		return isPrivateIpLiteral(host) ? null : host;
	}
	return HOST_PATTERN.test(host) ? host : null;
}

const LINK_ALIAS_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

/** Normalize a short DNS alias for a sandbox-to-sandbox service link (without `.sandbox.internal`). */
export function normalizeSandboxLinkAlias(raw: string): string | null {
	let alias = raw.trim().toLowerCase().replace(/\.$/, "");
	const suffix = `.${SANDBOX_LINK_DOMAIN}`;
	if (alias.endsWith(suffix)) alias = alias.slice(0, -suffix.length);
	if (!alias || alias === "localhost" || alias === "git-broker") return null;
	return LINK_ALIAS_PATTERN.test(alias) ? alias : null;
}

export function hostMatchesAllowlist(host: string, allowlist: readonly string[]): boolean {
	const wanted = host.trim().toLowerCase().replace(/\.$/, "");
	if (!wanted) return false;
	return allowlist.some((entry) => {
		const rule = entry.trim().toLowerCase().replace(/\.$/, "");
		if (!rule) return false;
		if (rule.startsWith("*.")) {
			const suffix = rule.slice(1);
			return wanted.endsWith(suffix) && wanted.length > suffix.length;
		}
		return wanted === rule;
	});
}

/** Extract normalized hostnames from proxy `DENY ...` log lines in order, deduplicated. */
export function extractDeniedHosts(lines: readonly string[]): string[] {
	const seen = new Set<string>();
	const hosts: string[] = [];
	for (const line of lines) {
		const match = /^DENY\s+\S+\s+(\S+)/.exec(line.trim());
		if (!match?.[1]) continue;
		const token = match[1];
		let rawHost = token;
		if (token.startsWith("http://") || token.startsWith("https://")) {
			try {
				rawHost = new URL(token).hostname;
			} catch {
				continue;
			}
		} else {
			rawHost = token.replace(/:\d+$/, "");
		}
		const normalized = normalizeSandboxHost(rawHost);
		if (!normalized || seen.has(normalized)) continue;
		seen.add(normalized);
		hosts.push(normalized);
	}
	return hosts;
}

function mergeAllowlists(...lists: Array<readonly string[] | undefined>): string[] {
	const seen = new Set<string>();
	const merged: string[] = [];
	for (const list of lists) {
		for (const entry of list ?? []) {
			const trimmed = entry.trim().toLowerCase().replace(/\.$/, "");
			if (!trimmed || seen.has(trimmed)) continue;
			seen.add(trimmed);
			merged.push(trimmed);
		}
	}
	return merged;
}

export interface SandboxManagerOptions {
	engine: SandboxEngine;
	store: SandboxStore;
	image?: string;
	now?: () => number;
	id?: () => string;
	gitBroker?: SandboxGitBroker;
	startDaemon?: () => Promise<DockerActionOutcome>;
}

function containerName(environment: Pick<SandboxEnvironment, "id" | "name">): string {
	return sandboxResourceNames(environment).container;
}

/** Container name for an environment record (includes the `-<project-slug>` suffix). */
export function sandboxContainerName(environment: Pick<SandboxEnvironment, "id" | "name">): string {
	return containerName(environment);
}

function proxyName(environment: Pick<SandboxEnvironment, "id" | "name">): string {
	return sandboxResourceNames(environment).proxy;
}

function resourceContext(environment: Pick<SandboxEnvironment, "id" | "name">) {
	return { environmentId: environment.id, names: sandboxResourceNames(environment) };
}

function mergeMode(target: SandboxTarget, mode: SandboxMode): boolean {
	return mode !== "off" && target.worktreePath.length > 0;
}

export class SandboxManager {
	private readonly engine: SandboxEngine;
	private readonly store: SandboxStore;
	private readonly image: string;
	private readonly now: () => number;
	private readonly id: () => string;
	private readonly gitBroker: SandboxGitBroker | undefined;
	private readonly pending = new Map<string, Promise<SandboxEnvironment | null>>();
	private readonly targets = new Map<string, SandboxTarget>();
	private readonly browserLeases = new Map<
		string,
		{ count: number; environmentId: string; browserName: string; bridgeName: string }
	>();
	private readonly startDaemon: () => Promise<DockerActionOutcome>;

	constructor(options: SandboxManagerOptions) {
		this.engine = options.engine;
		this.store = options.store;
		this.image = options.image ?? DEFAULT_IMAGE;
		this.now = options.now ?? Date.now;
		this.id = options.id ?? randomUUID;
		this.gitBroker = options.gitBroker;
		this.startDaemon = options.startDaemon ?? startDockerEngineDaemon;
	}

	async status(): Promise<SandboxStatus> {
		const engine = await this.engine.status();
		const environments = await Promise.all(
			this.store.environments().map(async (environment) => {
				const state = await this.engine.inspect(containerName(environment)).catch(() => null);
				if (!state) return environment;
				return {
					...environment,
					state: state.state,
					...(state.detail ? { lastError: state.detail } : {}),
				};
			}),
		);
		const seen = new Set<string>();
		const unique = environments.filter((environment) => {
			if (seen.has(environment.id)) return false;
			seen.add(environment.id);
			return true;
		});
		return {
			settings: this.store.settings(),
			engine,
			environments: unique,
			links: this.store.links(),
		};
	}

	async installEngine(): Promise<SandboxEngineActionResult> {
		const outcome = await installDockerEngine();
		return {
			ok: outcome.ok,
			output: outcome.output,
			status: await this.status(),
		};
	}

	async startEngineDaemon(): Promise<SandboxEngineActionResult> {
		const outcome = await this.startDaemon();
		return {
			ok: outcome.ok,
			output: outcome.output,
			status: await this.status(),
		};
	}

	settings(): SandboxSettings {
		return this.store.settings();
	}

	updateSettings(patch: Partial<SandboxSettings>): SandboxSettings {
		if (patch.maxEnvironments !== undefined) {
			const limit = patch.maxEnvironments;
			if (
				!Number.isInteger(limit) ||
				limit < SANDBOX_MAX_ENVIRONMENTS.min ||
				limit > SANDBOX_MAX_ENVIRONMENTS.max
			) {
				throw new Error(
					`maxEnvironments must be an integer between ${SANDBOX_MAX_ENVIRONMENTS.min} and ${SANDBOX_MAX_ENVIRONMENTS.max}.`,
				);
			}
		}
		if (patch.network?.privateCidrs !== undefined) {
			const normalized: string[] = [];
			for (const raw of patch.network.privateCidrs) {
				const cidr = normalizeSandboxPrivateCidr(raw);
				if (!cidr) {
					throw new Error(
						`Invalid or disallowed private CIDR "${raw}". Only RFC1918 (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16), CGNAT/VPN (100.64.0.0/10), and IPv6 ULA (fc00::/7) ranges are allowed; loopback and link-local/metadata addresses stay blocked.`,
					);
				}
				if (!normalized.includes(cidr)) normalized.push(cidr);
			}
			patch = { ...patch, network: { ...patch.network, privateCidrs: normalized } };
		}
		return this.store.updateSettings(patch);
	}

	setWorkspaceOverride(workspaceId: string, mode: SandboxMode): void {
		this.store.setWorkspaceOverride(workspaceId, { mode });
	}

	modeFor(target: SandboxTarget): SandboxMode {
		if (!this.store.enabled()) return "off";
		const override = this.store.workspaceOverride(target.workspaceId)?.mode;
		if (override) return override;
		const project = this.store.projectPolicy(target.projectId)?.mode;
		if (project) return project;
		return this.store.settings().defaultMode;
	}

	/** The user this environment's container runs as (old environments may predate host-uid mapping). */
	async user(environmentId: string): Promise<string> {
		const environment = this.requireEnvironment(environmentId);
		return (await this.engine.user?.(containerName(environment))) ?? sandboxUser();
	}

	async tcpBridge(
		environmentId: string,
		targetPort: number,
	): Promise<{ host: string; port: number; close: () => Promise<void> }> {
		const environment = this.requireEnvironment(environmentId);
		await this.startEnvironment(environment);
		await this.engine.ensureImage(DEFAULT_TCP_IMAGE);
		const names = sandboxResourceNames(environment);
		const name = `tr-sandbox-tcp-${sandboxShortId(environment.id)}-${sandboxProjectSlug(environment.name)}-${targetPort}`;
		const port = await this.engine.createTcpBridge({
			name,
			environmentId,
			networkName: names.network,
			targetName: names.container,
			targetPort,
			image: DEFAULT_TCP_IMAGE,
		});
		return {
			host: "127.0.0.1",
			port,
			close: () => this.engine.removeTcpBridge(name),
		};
	}

	async browser(
		environmentId: string,
		workspaceId: string,
	): Promise<{
		wsUrl: string;
		containerUrl: string;
		rewriteUrl: (url: string) => string;
		close: () => Promise<void>;
	}> {
		const environment = this.requireEnvironment(environmentId);
		await this.startEnvironment(environment);
		await this.engine.ensureImage(DEFAULT_BROWSER_IMAGE);
		await this.engine.ensureImage(DEFAULT_TCP_IMAGE);
		const hash = createHash("sha1").update(workspaceId).digest("hex").slice(0, 8);
		const short = environmentId.slice(0, 8);
		const slug = sandboxProjectSlug(environment.name);
		const browserName = `tr-sbx-browser-${short}-${hash}-${slug}`;
		const bridgeName = `tr-sbx-tcp-${short}-${hash}-${slug}-9223`;
		const names = sandboxResourceNames(environment);
		const networkMode =
			environment.network.mode === "full"
				? "full"
				: environment.network.mode === "allowlist"
					? "allowlist"
					: "none";
		const leaseKey = `${environmentId}:${workspaceId}`;
		const lease = this.browserLeases.get(leaseKey) ?? {
			count: 0,
			environmentId,
			browserName,
			bridgeName,
		};
		lease.count += 1;
		this.browserLeases.set(leaseKey, lease);
		const releaseLease = async () => {
			const current = this.browserLeases.get(leaseKey);
			if (!current) return;
			current.count -= 1;
			if (current.count > 0) return;
			this.browserLeases.delete(leaseKey);
			await this.engine.removeTcpBridge(current.bridgeName).catch(() => {});
			await this.engine.removeBrowser(current.browserName).catch(() => {});
		};
		try {
			await this.engine.createBrowser({
				name: browserName,
				environmentId,
				networkName: names.network,
				image: DEFAULT_BROWSER_IMAGE,
				appName: names.container,
				...(networkMode === "allowlist" ? { proxyName: names.proxy } : {}),
				memoryMb: Math.min(environment.resources.memoryMb, 1536),
				cpus: Math.min(environment.resources.cpus, 2),
				pids: Math.min(environment.resources.pids, 512),
			});
			let port: number;
			try {
				port = await this.engine.createTcpBridge({
					name: bridgeName,
					environmentId,
					networkName: names.network,
					targetName: browserName,
					targetPort: 9223,
					image: DEFAULT_TCP_IMAGE,
				});
			} catch (error) {
				await this.engine.removeBrowser(browserName).catch(() => {});
				throw error;
			}
			const wsUrl = await this.waitForBrowser(port);
			return {
				wsUrl,
				containerUrl: `http://${browserName}:9223`,
				rewriteUrl: (url) => this.rewriteBrowserUrl(environmentId, url),
				close: releaseLease,
			};
		} catch (error) {
			const logs = (await this.engine.logs?.(browserName, 100).catch(() => [])) ?? [];
			await releaseLease();
			throw new Error(
				`${error instanceof Error ? error.message : String(error)}${logs.length > 0 ? ` (${logs.slice(-3).join(" | ")})` : ""}`,
			);
		}
	}

	private async waitForBrowser(port: number): Promise<string> {
		for (let attempt = 0; attempt < 150; attempt += 1) {
			try {
				const response = await fetch(`http://127.0.0.1:${port}/json/version`);
				const payload = (await response.json()) as { webSocketDebuggerUrl?: unknown };
				if (typeof payload.webSocketDebuggerUrl === "string") {
					const url = new URL(payload.webSocketDebuggerUrl);
					url.hostname = "127.0.0.1";
					url.port = String(port);
					return url.toString();
				}
			} catch {}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		throw new Error("The sandbox browser did not expose its DevTools endpoint.");
	}

	private rewriteBrowserUrl(environmentId: string, raw: string): string {
		let url: URL;
		try {
			url = new URL(raw);
		} catch {
			return raw;
		}
		const port = url.port;
		const environment = this.requireEnvironment(environmentId);
		const container = containerName(environment);
		if (
			(url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1") &&
			port
		) {
			url.hostname = container;
			return url.toString();
		}
		const hostMatch = /^p(\d+)\.localhost$/.exec(url.hostname);
		if (hostMatch?.[1]) {
			url.hostname = container;
			url.port = hostMatch[1];
			return url.toString();
		}
		return raw;
	}

	async denials(environmentId: string, limit = 100): Promise<SandboxDenials> {
		const environment = this.requireEnvironment(environmentId);
		const state = await this.engine.inspect(containerName(environment)).catch(() => null);
		if (!state?.running || !this.engine.logs) return { environmentId, lines: [] };
		const lines = await this.engine.logs(proxyName(environment), 500);
		return {
			environmentId,
			lines: lines.filter((line) => line.startsWith("DENY ")).slice(-Math.max(1, limit)),
		};
	}

	async ensureEnvironment(target: SandboxTarget): Promise<SandboxEnvironment | null> {
		const mode = this.modeFor(target);
		if (mode === "off" || !mergeMode(target, mode)) return null;
		const existing = this.findEnvironment(target, mode);
		if (existing) {
			this.targets.set(existing.id, target);
			return this.startEnvironment(this.attachWorkspace(existing, target), target);
		}
		const pending = this.pending.get(target.workspaceId);
		if (pending) return pending;
		const created = this.createEnvironment(target, mode).finally(() => {
			this.pending.delete(target.workspaceId);
		});
		this.pending.set(target.workspaceId, created);
		return created;
	}

	environment(environmentId: string): SandboxEnvironment {
		return this.requireEnvironment(environmentId);
	}

	/** A running environment that carries this workspace, without starting anything. */
	environmentForWorkspace(workspaceId: string): SandboxEnvironment | undefined {
		return this.store
			.environments()
			.find(
				(environment) =>
					(environment.state === "running" || environment.state === "idle") &&
					environment.workspaceIds.includes(workspaceId),
			);
	}

	async start(environmentId: string, target?: SandboxTarget): Promise<SandboxEnvironment> {
		const environment = this.requireEnvironment(environmentId);
		if (target) this.targets.set(environmentId, target);
		return this.startEnvironment(environment, target);
	}

	private clearBrowserLeases(environmentId: string): void {
		for (const [key, lease] of this.browserLeases) {
			if (lease.environmentId === environmentId) this.browserLeases.delete(key);
		}
	}

	async stop(environmentId: string): Promise<SandboxEnvironment> {
		const environment = this.requireEnvironment(environmentId);
		this.clearBrowserLeases(environmentId);
		await this.engine.removeBrowsers(environmentId).catch(() => {});
		await this.engine.removeTcpBridges(environmentId).catch(() => {});
		await this.engine.stop(containerName(environment), resourceContext(environment));
		const { temporaryAllow: _cleared, ...rest } = environment;
		const stopped = { ...rest, state: "stopped" as SandboxState, lastUsedAt: this.now() };
		this.store.upsertEnvironment(stopped);
		if (stopped.network.mode === "allowlist") {
			this.writeProxyAllowlist(
				stopped.id,
				this.effectiveAllowlist(stopped),
				this.effectivePrivateCidrs(stopped),
			);
		}
		return stopped;
	}

	effectiveAllowlist(environment: SandboxEnvironment): string[] {
		const projectId = environment.projectIds[0];
		const base = projectId
			? this.baseAllowlistForProject(projectId)
			: environment.network.allow.length > 0
				? environment.network.allow
				: [...DEFAULT_SANDBOX_ALLOW];
		return mergeAllowlists(base, environment.temporaryAllow);
	}

	effectivePrivateCidrs(environment: SandboxEnvironment): string[] {
		const projectId = environment.projectIds[0];
		const raw = projectId
			? this.basePrivateCidrsForProject(projectId)
			: (environment.network.privateCidrs ?? []);
		const out: string[] = [];
		for (const entry of raw) {
			const normalized = normalizeSandboxPrivateCidr(entry);
			if (normalized && !out.includes(normalized)) out.push(normalized);
		}
		return out;
	}

	isHostAllowed(environmentId: string, host: string): boolean {
		const environment = this.store.environments().find((entry) => entry.id === environmentId);
		if (!environment) return false;
		if (environment.network.mode === "full") return true;
		if (environment.network.mode === "none") return false;
		return hostMatchesAllowlist(host, this.effectiveAllowlist(environment));
	}

	async allowHosts(
		target: SandboxTarget,
		hosts: readonly string[],
		scope: SandboxAllowScope,
	): Promise<{
		environment: SandboxEnvironment;
		added: string[];
		effectiveAllowlist: string[];
	}> {
		const normalized: string[] = [];
		for (const raw of hosts) {
			const host = normalizeSandboxHost(raw);
			if (!host) {
				throw new Error(`Invalid or unsafe sandbox allowlist host: ${raw}`);
			}
			if (!normalized.includes(host)) normalized.push(host);
		}
		if (normalized.length === 0) {
			throw new Error("At least one valid hostname is required.");
		}
		const environment = await this.ensureEnvironment(target);
		if (!environment) {
			throw new Error("This workspace is not sandboxed.");
		}
		if (environment.network.mode !== "allowlist") {
			throw new Error(`Sandbox network mode is "${environment.network.mode}", not "allowlist".`);
		}

		const before = this.effectiveAllowlist(environment);
		const added = normalized.filter((host) => !hostMatchesAllowlist(host, before));

		let updated: SandboxEnvironment = environment;
		if (scope === "temporary") {
			updated = {
				...environment,
				temporaryAllow: mergeAllowlists(environment.temporaryAllow, normalized),
				lastUsedAt: this.now(),
			};
			this.store.upsertEnvironment(updated);
			await this.syncEnvironmentProxy(updated);
		} else if (scope === "project") {
			const existingPolicy = this.store.projectPolicy(target.projectId);
			const nextAllow = mergeAllowlists(this.baseAllowlistForProject(target.projectId), normalized);
			this.store.setProjectPolicy(target.projectId, {
				mode: existingPolicy?.mode ?? environment.mode,
				...(existingPolicy?.stackId ? { stackId: existingPolicy.stackId } : {}),
				...(existingPolicy?.idleTimeoutMinutes !== undefined
					? { idleTimeoutMinutes: existingPolicy.idleTimeoutMinutes }
					: {}),
				...(existingPolicy?.resources ? { resources: existingPolicy.resources } : {}),
				network: {
					...(existingPolicy?.network ?? {}),
					allow: nextAllow,
				},
			});
			updated = {
				...environment,
				network: { ...environment.network, allow: nextAllow },
				lastUsedAt: this.now(),
			};
			this.store.upsertEnvironment(updated);
			await this.syncEnvironmentProxy(updated);
		} else {
			const settings = this.store.settings();
			const nextAllow = mergeAllowlists(settings.network.allow, normalized);
			this.store.updateSettings({ network: { ...settings.network, allow: nextAllow } });
			await this.syncRunningAllowlists();
			updated = this.requireEnvironment(environment.id);
		}

		return {
			environment: updated,
			added,
			effectiveAllowlist: this.effectiveAllowlist(updated),
		};
	}

	async allowPrivateCidrs(
		target: SandboxTarget,
		cidrs: readonly string[],
		scope: "project" | "global",
	): Promise<{
		environment: SandboxEnvironment;
		added: string[];
		effectivePrivateCidrs: string[];
	}> {
		const normalized: string[] = [];
		for (const raw of cidrs) {
			const cidr = normalizeSandboxPrivateCidr(raw);
			if (!cidr) {
				throw new Error(
					`Invalid or disallowed private CIDR "${raw}". Only RFC1918, CGNAT (100.64.0.0/10), and IPv6 ULA (fc00::/7) are permitted.`,
				);
			}
			if (!normalized.includes(cidr)) normalized.push(cidr);
		}
		if (normalized.length === 0) {
			throw new Error("At least one valid private/VPN CIDR range is required.");
		}
		const environment = await this.ensureEnvironment(target);
		if (!environment) {
			throw new Error("This workspace is not sandboxed.");
		}
		if (environment.network.mode !== "allowlist") {
			throw new Error(`Sandbox network mode is "${environment.network.mode}", not "allowlist".`);
		}

		const before = new Set(this.effectivePrivateCidrs(environment));
		const added = normalized.filter((cidr) => !before.has(cidr));

		let updated: SandboxEnvironment = environment;
		if (scope === "project") {
			const existingPolicy = this.store.projectPolicy(target.projectId);
			const nextCidrs = [
				...new Set([...this.basePrivateCidrsForProject(target.projectId), ...normalized]),
			];
			this.store.setProjectPolicy(target.projectId, {
				mode: existingPolicy?.mode ?? environment.mode,
				...(existingPolicy?.stackId ? { stackId: existingPolicy.stackId } : {}),
				...(existingPolicy?.idleTimeoutMinutes !== undefined
					? { idleTimeoutMinutes: existingPolicy.idleTimeoutMinutes }
					: {}),
				...(existingPolicy?.resources ? { resources: existingPolicy.resources } : {}),
				network: {
					...(existingPolicy?.network ?? {}),
					privateCidrs: nextCidrs,
				},
			});
			updated = {
				...environment,
				network: { ...environment.network, privateCidrs: nextCidrs },
				lastUsedAt: this.now(),
			};
			this.store.upsertEnvironment(updated);
			await this.syncEnvironmentProxy(updated);
		} else {
			const settings = this.store.settings();
			const nextCidrs = [...new Set([...(settings.network.privateCidrs ?? []), ...normalized])];
			this.store.updateSettings({ network: { ...settings.network, privateCidrs: nextCidrs } });
			await this.syncRunningAllowlists();
			updated = this.requireEnvironment(environment.id);
		}

		return {
			environment: updated,
			added,
			effectivePrivateCidrs: this.effectivePrivateCidrs(updated),
		};
	}

	async syncRunningAllowlists(): Promise<void> {
		for (const environment of this.store.environments()) {
			const projectId = environment.projectIds[0];
			const projectPolicy = projectId ? this.store.projectPolicy(projectId) : undefined;
			const projectOverride = projectPolicy?.network?.allow;
			const projectCidrsOverride = projectPolicy?.network?.privateCidrs;
			const settingsNetwork = this.store.settings().network;
			let current = environment;
			const nextNetwork = { ...environment.network };
			let changed = false;
			if (!projectOverride || projectOverride.length === 0) {
				const globalAllow = settingsNetwork.allow;
				nextNetwork.allow = globalAllow.length > 0 ? [...globalAllow] : [...DEFAULT_SANDBOX_ALLOW];
				changed = true;
			}
			if (!projectCidrsOverride || projectCidrsOverride.length === 0) {
				nextNetwork.privateCidrs = [...(settingsNetwork.privateCidrs ?? [])];
				changed = true;
			}
			if (changed) {
				current = { ...environment, network: nextNetwork };
				this.store.upsertEnvironment(current);
			}
			if (
				current.network.mode === "allowlist" &&
				(current.state === "running" || current.state === "idle")
			) {
				await this.syncEnvironmentProxy(current);
			}
		}
	}

	/** Mark use without starting anything; idle reaping reads this timestamp. */
	touch(environmentId: string): void {
		const environment = this.requireEnvironment(environmentId);
		this.store.upsertEnvironment({ ...environment, lastUsedAt: this.now() });
	}

	/** Stop environments past their idle timeout or max runtime; safe to call on a timer. */
	async reap(): Promise<string[]> {
		const settings = this.store.settings();
		const stopped: string[] = [];
		for (const environment of this.store.environments()) {
			if (environment.state !== "running" && environment.state !== "idle") continue;
			const diskLimitBytes = environment.resources.diskMb * 1024 * 1024;
			if (diskLimitBytes > 0) {
				const diskBytes = await this.engine.diskUsage(containerName(environment)).catch(() => 0);
				if (diskBytes > diskLimitBytes) {
					try {
						const stoppedEnvironment = await this.stop(environment.id);
						this.store.upsertEnvironment({
							...stoppedEnvironment,
							lastError: `Sandbox disk limit exceeded (${Math.round(diskBytes / 1024 / 1024)} MB of ${environment.resources.diskMb} MB).`,
						});
						stopped.push(environment.id);
					} catch {}
					continue;
				}
			}
			const project = this.store.projectPolicy(environment.projectIds[0] ?? "");
			const idleMinutes = project?.idleTimeoutMinutes ?? settings.idleTimeoutMinutes;
			const idleExpired =
				settings.stopVmWhenIdle &&
				idleMinutes > 0 &&
				this.now() - environment.lastUsedAt >= idleMinutes * 60_000;
			const runtimeExpired =
				settings.maxRuntimeMinutes > 0 &&
				this.now() - environment.createdAt >= settings.maxRuntimeMinutes * 60_000;
			if (!idleExpired && !runtimeExpired) continue;
			try {
				await this.stop(environment.id);
				stopped.push(environment.id);
			} catch {
				// A container already gone is still no longer running; the next
				// status reconcile reports it as stopped.
			}
		}
		return stopped;
	}

	/** Remove containers, networks and volumes whose environment the store no longer knows. */
	async pruneOrphans(): Promise<string[]> {
		if (!this.store.enabled()) return [];
		const known = new Set(this.store.environments().map((entry) => entry.id));
		const ids = (await this.engine.orphans([...known])).filter((id) => !known.has(id));
		for (const id of ids) {
			await this.gitBroker?.stop(id).catch(() => {});
			this.targets.delete(id);
			const legacy = legacySandboxResourceNames(id);
			await this.engine.remove(legacy.container, { environmentId: id }).catch(() => {});
			rmSync(this.proxyConfigDir(id), { recursive: true, force: true });
		}
		return ids;
	}

	async remove(environmentId: string): Promise<void> {
		const environment = this.requireEnvironment(environmentId);
		await this.removeLinksForEnvironment(environmentId);
		await this.gitBroker?.stop(environmentId).catch(() => {});
		this.targets.delete(environmentId);
		this.clearBrowserLeases(environmentId);
		await this.engine.removeBrowsers(environmentId).catch(() => {});
		await this.engine.removeTcpBridges(environmentId).catch(() => {});
		await this.engine
			.remove(containerName(environment), resourceContext(environment))
			.catch(() => {});
		rmSync(this.proxyConfigDir(environmentId), { recursive: true, force: true });
		this.store.removeEnvironment(environment.id);
	}

	async prune(): Promise<SandboxPruneResult> {
		const orphansRemoved = (await this.pruneOrphans().catch(() => [] as string[])).length;
		const cache = (await this.engine.pruneCache?.().catch(() => null)) ?? {
			imagesRemoved: 0,
			imagesReclaimed: "0B",
			buildCacheReclaimed: "0B",
		};
		return {
			orphansRemoved,
			imagesRemoved: cache.imagesRemoved,
			imagesReclaimed: cache.imagesReclaimed,
			buildCacheReclaimed: cache.buildCacheReclaimed,
			status: await this.status(),
		};
	}

	serviceLinks(): SandboxServiceLink[] {
		return [...this.store.links()];
	}

	serviceLinksForEnvironment(environmentId: string): SandboxServiceLink[] {
		return this.store
			.links()
			.filter(
				(link) =>
					link.sourceEnvironmentId === environmentId || link.targetEnvironmentId === environmentId,
			);
	}

	async createServiceLink(input: {
		sourceEnvironmentId: string;
		targetEnvironmentId: string;
		targetPort: number;
		alias: string;
		listenPort?: number;
	}): Promise<SandboxServiceLink> {
		if (input.sourceEnvironmentId === input.targetEnvironmentId) {
			throw new Error("Source and target sandbox environments must be different.");
		}
		const source = this.requireEnvironment(input.sourceEnvironmentId);
		const target = this.requireEnvironment(input.targetEnvironmentId);
		if (!Number.isInteger(input.targetPort) || input.targetPort <= 0 || input.targetPort > 65535) {
			throw new Error(`Invalid target port: ${input.targetPort}`);
		}
		const listenPort = input.listenPort ?? input.targetPort;
		if (!Number.isInteger(listenPort) || listenPort <= 0 || listenPort > 65535) {
			throw new Error(`Invalid listen port: ${listenPort}`);
		}
		const alias = normalizeSandboxLinkAlias(input.alias);
		if (!alias) {
			throw new Error(
				`Invalid service link alias "${input.alias}". Use lowercase letters, numbers, and hyphens (e.g. "hotels-api").`,
			);
		}
		const duplicate = this.store
			.links()
			.find((entry) => entry.sourceEnvironmentId === source.id && entry.alias === alias);
		if (duplicate) {
			throw new Error(`Alias "${alias}" is already used in sandbox "${source.name}".`);
		}
		const link: SandboxServiceLink = {
			id: randomUUID(),
			sourceEnvironmentId: source.id,
			targetEnvironmentId: target.id,
			targetPort: input.targetPort,
			alias,
			listenPort,
			createdAt: this.now(),
		};
		this.store.upsertLink(link);
		if (
			(source.state === "running" || source.state === "idle") &&
			(target.state === "running" || target.state === "idle")
		) {
			await this.ensureServiceLinkContainer(link, source, target);
		}
		return link;
	}

	async removeServiceLink(id: string): Promise<void> {
		const link = this.store.links().find((entry) => entry.id === id);
		if (!link) return;
		await this.engine.removeServiceLink?.(sandboxServiceLinkBridgeName(link.id)).catch(() => {});
		this.store.removeLink(id);
	}

	private async removeLinksForEnvironment(environmentId: string): Promise<void> {
		for (const link of this.serviceLinksForEnvironment(environmentId)) {
			await this.engine.removeServiceLink?.(sandboxServiceLinkBridgeName(link.id)).catch(() => {});
			this.store.removeLink(link.id);
		}
	}

	private async ensureServiceLinkContainer(
		link: SandboxServiceLink,
		source: SandboxEnvironment,
		target: SandboxEnvironment,
	): Promise<void> {
		if (!this.engine.createServiceLink) return;
		const sourceNames = sandboxResourceNames(source);
		const targetNames = sandboxResourceNames(target);
		await this.engine.createServiceLink({
			bridgeName: sandboxServiceLinkBridgeName(link.id),
			linkId: link.id,
			sourceEnvironmentId: source.id,
			sourceNetworkName: sourceNames.network,
			targetEnvironmentId: target.id,
			targetNetworkName: targetNames.network,
			targetContainerName: targetNames.container,
			targetPort: link.targetPort,
			listenPort: link.listenPort,
			aliasHost: sandboxServiceLinkHost(link.alias),
			image: DEFAULT_TCP_IMAGE,
		});
	}

	private async reconcileServiceLinksFor(environmentId: string): Promise<void> {
		for (const link of this.serviceLinksForEnvironment(environmentId)) {
			const source = this.store.environments().find((e) => e.id === link.sourceEnvironmentId);
			const target = this.store.environments().find((e) => e.id === link.targetEnvironmentId);
			if (!source || !target) continue;
			if (
				(source.state === "running" || source.state === "idle") &&
				(target.state === "running" || target.state === "idle")
			) {
				await this.ensureServiceLinkContainer(link, source, target).catch(() => {});
			}
		}
	}

	async exec(
		environmentId: string,
		command: string,
		cwd: string,
		options: SandboxExecOptions,
	): Promise<{ exitCode: number | null }> {
		const environment = this.requireEnvironment(environmentId);
		const running = await this.startEnvironment(environment);
		this.touch(running.id);
		return this.engine.exec(containerName(running), command, cwd, options);
	}

	async spawn(
		environmentId: string,
		command: readonly string[],
		cwd: string,
		options: { env?: Record<string, string>; signal?: AbortSignal } = {},
	) {
		const environment = this.requireEnvironment(environmentId);
		const running = await this.startEnvironment(environment);
		this.touch(running.id);
		return this.engine.spawn(containerName(running), command, cwd, options);
	}

	async usage(environmentId: string): Promise<SandboxUsage> {
		const environment = this.requireEnvironment(environmentId);
		const usage = await this.engine.usage(
			containerName(environment),
			environment.id,
			environment.workspaceIds,
		);
		return { ...usage, name: environment.name };
	}

	/** Running environments for a workspace (or all of them) without starting anything. */
	async usages(workspaceId?: string): Promise<SandboxUsage[]> {
		if (!this.store.enabled()) return [];
		const environments = this.store
			.environments()
			.filter(
				(environment) =>
					(workspaceId === undefined || environment.workspaceIds.includes(workspaceId)) &&
					(environment.state === "running" ||
						environment.state === "starting" ||
						environment.state === "idle"),
			);
		const results = await Promise.all(
			environments.map(async (environment): Promise<SandboxUsage | null> => {
				try {
					const usage = await this.engine.usage(
						containerName(environment),
						environment.id,
						environment.workspaceIds,
					);
					return { ...usage, name: environment.name };
				} catch {
					return null;
				}
			}),
		);
		return results.filter((usage): usage is SandboxUsage => usage !== null);
	}

	private attachWorkspace(
		environment: SandboxEnvironment,
		target: SandboxTarget,
	): SandboxEnvironment {
		if (environment.workspaceIds.includes(target.workspaceId)) return environment;
		const attached = {
			...environment,
			workspaceIds: [...environment.workspaceIds, target.workspaceId],
			lastUsedAt: this.now(),
		};
		this.store.upsertEnvironment(attached);
		return attached;
	}

	private findEnvironment(
		target: SandboxTarget,
		mode: SandboxMode,
	): SandboxEnvironment | undefined {
		return this.store
			.environments()
			.find(
				(environment) =>
					environment.state !== "error" &&
					environment.mode === mode &&
					environment.projectIds.includes(target.projectId) &&
					(mode !== "workspace" || environment.workspaceIds.includes(target.workspaceId)),
			);
	}

	private async createEnvironment(
		target: SandboxTarget,
		mode: Exclude<SandboxMode, "off">,
	): Promise<SandboxEnvironment> {
		const settings = this.store.settings();
		for (const stale of this.store.environments()) {
			if (
				stale.state === "error" &&
				stale.mode === mode &&
				stale.projectIds.includes(target.projectId)
			) {
				this.store.removeEnvironment(stale.id);
			}
		}
		if (this.store.environments().length >= settings.maxEnvironments) {
			throw new Error(
				`Sandbox limit reached (${settings.maxEnvironments}). Stop and remove an environment first.`,
			);
		}
		const project = this.store.projectPolicy(target.projectId);
		const resources = {
			...settings.defaultResources,
			...(project?.resources ?? {}),
		};
		const network = {
			...settings.network,
			...(project?.network ?? {}),
		};
		const environment: SandboxEnvironment = {
			id: this.id(),
			name: target.projectName,
			mode,
			projectIds: [target.projectId],
			workspaceIds: [target.workspaceId],
			image: this.image,
			state: "starting",
			resources,
			network,
			createdAt: this.now(),
			lastUsedAt: this.now(),
		};
		this.store.upsertEnvironment(environment);
		this.targets.set(environment.id, target);
		try {
			await this.ensureEngineReady();
			await this.engine.ensureImage(environment.image);
			const endpoint = await this.gitBroker
				?.ensure(environment.id, target.projectPath)
				.catch(() => undefined);
			const networkMode =
				network.mode === "full" ? "full" : network.mode === "allowlist" ? "allowlist" : "none";
			const effectiveAllow = this.effectiveAllowlist(environment);
			const effectiveCidrs = this.effectivePrivateCidrs(environment);
			const proxyConfigDir =
				networkMode === "allowlist"
					? this.writeProxyAllowlist(environment.id, effectiveAllow, effectiveCidrs)
					: undefined;
			if (networkMode === "allowlist") await this.engine.ensureImage(DEFAULT_PROXY_IMAGE);
			await this.engine.ensureImage(DEFAULT_INGRESS_IMAGE);
			const names = sandboxResourceNames(environment);
			const mountPath = mountPathFor(target, mode);
			const extraMountPaths =
				mode === "project" && mountPath !== target.projectPath ? [target.projectPath] : undefined;
			const spec: SandboxContainerSpec = {
				name: names.container,
				image: environment.image,
				worktreePath: target.worktreePath,
				mountPath,
				...(extraMountPaths ? { extraMountPaths } : {}),
				projectPath: target.projectPath,
				gitDir: join(target.projectPath, ".git"),
				homeVolume: names.homeVolume,
				resources,
				workspaceId: target.workspaceId,
				environmentId: environment.id,
				networkMode,
				networkName: names.network,
				proxyName: names.proxy,
				proxyImage: DEFAULT_PROXY_IMAGE,
				...(proxyConfigDir ? { proxyConfigDir } : {}),
				privateCidrs: effectiveCidrs,
				ingressProxyName: names.ingress,
				ingressImage: DEFAULT_INGRESS_IMAGE,
				allowlist: effectiveAllow,
				...(endpoint
					? {
							gitBrokerName: names.git,
							gitBrokerImage: environment.image,
							gitBrokerScript: endpoint.scriptPath,
							gitBrokerUrl: endpoint.url,
							gitBrokerToken: endpoint.token,
							gitBrokerRoot: mountPathFor(target, mode),
							gitBrokerAuthorName: endpoint.authorName,
							gitBrokerAuthorEmail: endpoint.authorEmail,
							gitWrapperPath: endpoint.wrapperPath,
							...(endpoint.credentialsPath
								? { gitBrokerCredentialsPath: endpoint.credentialsPath }
								: {}),
							...(endpoint.sshAuthSock
								? {
										gitBrokerSshAuthSock: endpoint.sshAuthSock,
										...(endpoint.sshGroupAdd ? { gitBrokerSshGroupAdd: true } : {}),
									}
								: {}),
							...(endpoint.sshWrapperPath && endpoint.sshProxyPath
								? {
										gitBrokerSshWrapperPath: endpoint.sshWrapperPath,
										gitBrokerSshProxyPath: endpoint.sshProxyPath,
									}
								: {}),
						}
					: {}),
			};
			const created = await this.engine.create(spec);
			const running = {
				...environment,
				state: "running" as SandboxState,
				...(created.ingressPort ? { ingressPort: created.ingressPort } : {}),
			};
			this.store.upsertEnvironment(running);
			return running;
		} catch (error) {
			const failed: SandboxEnvironment = {
				...environment,
				state: "error",
				lastError: error instanceof Error ? error.message : String(error),
			};
			this.store.upsertEnvironment(failed);
			throw error;
		}
	}

	private async ensureEngineReady(): Promise<void> {
		const initial = await this.engine.status();
		if (initial.available) return;
		if (initial.state === "missing") {
			throw new Error("Docker is not installed. Install Docker from Settings › Sandbox.");
		}
		if (initial.canStartDaemon) {
			const started = await this.startDaemon();
			const after = await this.engine.status();
			if (after.available) return;
			throw new Error(
				started.output ||
					after.detail ||
					"Docker daemon could not be started. Open Docker Desktop / Colima and click Refresh.",
			);
		}
		throw new Error(
			initial.detail ||
				"Docker daemon is not running. Start Docker in Settings › Sandbox and try again.",
		);
	}

	private async recreateEnvironment(
		environment: SandboxEnvironment,
		known: SandboxTarget,
	): Promise<SandboxEnvironment> {
		await this.remove(environment.id).catch(() => {
			this.store.removeEnvironment(environment.id);
		});
		const recreated = await this.createEnvironment(known, environment.mode);
		const mergedWorkspaces = [...new Set([...recreated.workspaceIds, ...environment.workspaceIds])];
		if (mergedWorkspaces.length !== recreated.workspaceIds.length) {
			const updated = { ...recreated, workspaceIds: mergedWorkspaces };
			this.store.upsertEnvironment(updated);
			return updated;
		}
		return recreated;
	}

	private async startEnvironment(
		environment: SandboxEnvironment,
		target?: SandboxTarget,
	): Promise<SandboxEnvironment> {
		await this.ensureEngineReady();
		const known = target ?? this.targets.get(environment.id);
		if (environment.image !== this.image) {
			await this.engine.removeContainer?.(containerName(environment)).catch(() => {});
			environment = { ...environment, image: this.image };
			this.store.upsertEnvironment(environment);
		}
		if (this.gitBroker) {
			if (known) {
				await this.gitBroker.ensure(environment.id, known.projectPath).catch(() => undefined);
			}
		}
		const inspected = await this.engine.inspect(containerName(environment));
		if (
			inspected.state !== "error" &&
			target &&
			this.engine.hasMount &&
			!(await this.engine.hasMount(containerName(environment), target.worktreePath))
		) {
			return this.recreateEnvironment(environment, target);
		}
		if (inspected.running) {
			if (environment.network.mode === "allowlist") {
				this.writeProxyAllowlist(
					environment.id,
					this.effectiveAllowlist(environment),
					this.effectivePrivateCidrs(environment),
				);
			}
			const running = { ...environment, state: "running" as SandboxState, lastUsedAt: this.now() };
			this.store.upsertEnvironment(running);
			return running;
		}
		if (inspected.state === "error") {
			if (known) {
				return this.recreateEnvironment(environment, known);
			}
			throw new Error(
				"This sandbox container no longer exists. Remove it from Settings › Sandbox and run a command in your workspace to recreate it.",
			);
		}
		if (environment.network.mode === "allowlist") {
			this.writeProxyAllowlist(
				environment.id,
				this.effectiveAllowlist(environment),
				this.effectivePrivateCidrs(environment),
			);
		}
		try {
			await this.engine.start(containerName(environment), resourceContext(environment));
		} catch (error) {
			if (known && isRecoverableStartError(error)) {
				return this.recreateEnvironment(environment, known);
			}
			throw error;
		}
		const ingressPort = await this.engine
			.ingressPort(sandboxResourceNames(environment).ingress)
			.catch(() => null);
		const started = {
			...environment,
			state: "running" as SandboxState,
			lastUsedAt: this.now(),
			...(ingressPort ? { ingressPort } : {}),
		};
		this.store.upsertEnvironment(started);
		await this.reconcileServiceLinksFor(started.id);
		return started;
	}

	private proxyConfigDir(environmentId: string): string {
		return join(dirname(this.store.file), "sandbox-proxy", environmentId);
	}

	private writeProxyAllowlist(
		environmentId: string,
		allowlist: readonly string[],
		privateCidrs: readonly string[] = [],
	): string {
		const dir = this.proxyConfigDir(environmentId);
		mkdirSync(dir, { recursive: true, mode: 0o755 });
		chmodSync(dir, 0o755);
		const allowFile = join(dir, "allowlist.json");
		const allowTemp = `${allowFile}.${process.pid}.tmp`;
		writeFileSync(allowTemp, `${JSON.stringify(allowlist, null, "\t")}\n`, { mode: 0o644 });
		chmodSync(allowTemp, 0o644);
		renameSync(allowTemp, allowFile);
		const cidrsFile = join(dir, "private-cidrs.json");
		const cidrsTemp = `${cidrsFile}.${process.pid}.tmp`;
		writeFileSync(cidrsTemp, `${JSON.stringify(privateCidrs, null, "\t")}\n`, { mode: 0o644 });
		chmodSync(cidrsTemp, 0o644);
		renameSync(cidrsTemp, cidrsFile);
		return dir;
	}

	private baseAllowlistForProject(projectId: string): string[] {
		const settings = this.store.settings();
		const project = this.store.projectPolicy(projectId);
		const allow =
			project?.network?.allow && project.network.allow.length > 0
				? project.network.allow
				: settings.network.allow;
		return allow.length > 0 ? [...allow] : [...DEFAULT_SANDBOX_ALLOW];
	}

	private basePrivateCidrsForProject(projectId: string): string[] {
		const settings = this.store.settings();
		const project = this.store.projectPolicy(projectId);
		const cidrs =
			project?.network?.privateCidrs && project.network.privateCidrs.length > 0
				? project.network.privateCidrs
				: (settings.network.privateCidrs ?? []);
		return [...cidrs];
	}

	private async syncEnvironmentProxy(environment: SandboxEnvironment): Promise<void> {
		if (environment.network.mode !== "allowlist") return;
		const allowlist = this.effectiveAllowlist(environment);
		const privateCidrs = this.effectivePrivateCidrs(environment);
		const proxyConfigDir = this.writeProxyAllowlist(environment.id, allowlist, privateCidrs);
		const names = sandboxResourceNames(environment);
		await this.engine.updateProxyAllowlist?.({
			environmentId: environment.id,
			proxyName: names.proxy,
			proxyImage: DEFAULT_PROXY_IMAGE,
			networkName: names.network,
			allowlist,
			privateCidrs,
			proxyConfigDir,
		});
	}

	private requireEnvironment(environmentId: string): SandboxEnvironment {
		const environment = this.store.environments().find((entry) => entry.id === environmentId);
		if (!environment) throw new Error(`Unknown sandbox environment: ${environmentId}`);
		return environment;
	}
}
