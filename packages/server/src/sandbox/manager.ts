import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type {
	SandboxDenials,
	SandboxEngineActionResult,
	SandboxEnvironment,
	SandboxMode,
	SandboxSettings,
	SandboxState,
	SandboxStatus,
	SandboxUsage,
} from "@thinkrail/contracts";
import { DEFAULT_SANDBOX_ALLOW } from "@thinkrail/contracts";
import {
	type DockerActionOutcome,
	installDockerEngine,
	startDockerEngineDaemon,
} from "./dockerSetup";
import type { SandboxContainerSpec, SandboxEngine, SandboxExecOptions } from "./engine";
import type { SandboxGitBroker } from "./gitBroker";
import { sandboxUser } from "./identity";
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

const DEFAULT_IMAGE = "thinkrail/sandbox-base:3";
const DEFAULT_PROXY_IMAGE = "thinkrail-sandbox-proxy:1";
const DEFAULT_INGRESS_IMAGE = "thinkrail-sandbox-ingress:2";
const DEFAULT_TCP_IMAGE = "thinkrail-sandbox-tcp:1";
const DEFAULT_BROWSER_IMAGE = "thinkrail-sandbox-browser:1";

export interface SandboxManagerOptions {
	engine: SandboxEngine;
	store: SandboxStore;
	image?: string;
	now?: () => number;
	id?: () => string;
	gitBroker?: SandboxGitBroker;
	startDaemon?: () => Promise<DockerActionOutcome>;
}

function containerName(environmentId: string): string {
	return `tr-sandbox-${environmentId}`;
}

export function sandboxContainerName(environmentId: string): string {
	return containerName(environmentId);
}

function proxyName(environmentId: string): string {
	return `tr-sandbox-proxy-${environmentId}`;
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
				const state = await this.engine.inspect(containerName(environment.id)).catch(() => null);
				if (!state) return environment;
				return {
					...environment,
					state: state.state,
					...(state.detail ? { lastError: state.detail } : {}),
				};
			}),
		);
		return { settings: this.store.settings(), engine, environments };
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
		const outcome = await startDockerEngineDaemon();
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
		return (await this.engine.user?.(containerName(environmentId))) ?? sandboxUser();
	}

	async tcpBridge(
		environmentId: string,
		targetPort: number,
	): Promise<{ host: string; port: number; close: () => Promise<void> }> {
		const environment = this.requireEnvironment(environmentId);
		await this.startEnvironment(environment);
		await this.engine.ensureImage(DEFAULT_TCP_IMAGE);
		const name = `tr-sandbox-tcp-${environmentId}-${targetPort}`;
		const port = await this.engine.createTcpBridge({
			name,
			environmentId,
			networkName: `tr-sandbox-net-${environmentId}`,
			targetName: containerName(environmentId),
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
		rewriteUrl: (url: string) => string;
		close: () => Promise<void>;
	}> {
		const environment = this.requireEnvironment(environmentId);
		await this.startEnvironment(environment);
		await this.engine.ensureImage(DEFAULT_BROWSER_IMAGE);
		await this.engine.ensureImage(DEFAULT_TCP_IMAGE);
		const hash = createHash("sha1").update(workspaceId).digest("hex").slice(0, 8);
		const short = environmentId.slice(0, 8);
		const browserName = `tr-sbx-browser-${short}-${hash}`;
		const bridgeName = `tr-sbx-tcp-${short}-${hash}-9223`;
		const networkMode =
			environment.network.mode === "full"
				? "full"
				: environment.network.mode === "allowlist"
					? "allowlist"
					: "none";
		await this.engine.createBrowser({
			name: browserName,
			environmentId,
			networkName: `tr-sandbox-net-${environmentId}`,
			image: DEFAULT_BROWSER_IMAGE,
			appName: containerName(environmentId),
			...(networkMode === "allowlist" ? { proxyName: `tr-sandbox-proxy-${environmentId}` } : {}),
			memoryMb: Math.min(environment.resources.memoryMb, 1536),
			cpus: Math.min(environment.resources.cpus, 2),
			pids: Math.min(environment.resources.pids, 512),
		});
		let port: number;
		try {
			port = await this.engine.createTcpBridge({
				name: bridgeName,
				environmentId,
				networkName: `tr-sandbox-net-${environmentId}`,
				targetName: browserName,
				targetPort: 9223,
				image: DEFAULT_TCP_IMAGE,
			});
		} catch (error) {
			await this.engine.removeBrowser(browserName).catch(() => {});
			throw error;
		}
		const close = async () => {
			await this.engine.removeTcpBridge(bridgeName).catch(() => {});
			await this.engine.removeBrowser(browserName).catch(() => {});
		};
		try {
			const wsUrl = await this.waitForBrowser(port);
			return {
				wsUrl,
				rewriteUrl: (url) => this.rewriteBrowserUrl(environmentId, url),
				close,
			};
		} catch (error) {
			const logs = (await this.engine.logs?.(browserName, 100).catch(() => [])) ?? [];
			await close();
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
		if (
			(url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1") &&
			port
		) {
			url.hostname = containerName(environmentId);
			return url.toString();
		}
		const hostMatch = /^p(\d+)\.localhost$/.exec(url.hostname);
		if (hostMatch?.[1]) {
			url.hostname = containerName(environmentId);
			url.port = hostMatch[1];
			return url.toString();
		}
		return raw;
	}

	async denials(environmentId: string, limit = 100): Promise<SandboxDenials> {
		const environment = this.store
			.environments()
			.find((candidate) => candidate.id === environmentId);
		if (!environment) throw new Error(`Unknown sandbox environment: ${environmentId}`);
		const state = await this.engine.inspect(containerName(environmentId)).catch(() => null);
		if (!state?.running || !this.engine.logs) return { environmentId, lines: [] };
		const lines = await this.engine.logs(proxyName(environmentId), 500);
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

	async stop(environmentId: string): Promise<SandboxEnvironment> {
		const environment = this.requireEnvironment(environmentId);
		await this.engine.removeBrowsers(environmentId).catch(() => {});
		await this.engine.removeTcpBridges(environmentId).catch(() => {});
		await this.engine.stop(containerName(environmentId));
		const stopped = { ...environment, state: "stopped" as SandboxState, lastUsedAt: this.now() };
		this.store.upsertEnvironment(stopped);
		return stopped;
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
				const diskBytes = await this.engine.diskUsage(containerName(environment.id)).catch(() => 0);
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
			await this.engine.remove(containerName(id)).catch(() => {});
		}
		return ids;
	}

	async remove(environmentId: string): Promise<void> {
		const environment = this.requireEnvironment(environmentId);
		await this.gitBroker?.stop(environmentId).catch(() => {});
		this.targets.delete(environmentId);
		await this.engine.removeBrowsers(environmentId).catch(() => {});
		await this.engine.removeTcpBridges(environmentId).catch(() => {});
		await this.engine.remove(containerName(environmentId)).catch(() => {});
		this.store.removeEnvironment(environment.id);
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
		return this.engine.exec(containerName(running.id), command, cwd, options);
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
		return this.engine.spawn(containerName(running.id), command, cwd, options);
	}

	async usage(environmentId: string): Promise<SandboxUsage> {
		const environment = this.requireEnvironment(environmentId);
		const usage = await this.engine.usage(
			containerName(environmentId),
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
						containerName(environment.id),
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
				?.ensure(environment.id, mountPathFor(target, mode))
				.catch(() => undefined);
			const networkMode =
				network.mode === "full" ? "full" : network.mode === "allowlist" ? "allowlist" : "none";
			if (networkMode === "allowlist") await this.engine.ensureImage(DEFAULT_PROXY_IMAGE);
			await this.engine.ensureImage(DEFAULT_INGRESS_IMAGE);
			const spec: SandboxContainerSpec = {
				name: containerName(environment.id),
				image: environment.image,
				worktreePath: target.worktreePath,
				mountPath: mountPathFor(target, mode),
				projectPath: target.projectPath,
				gitDir: join(target.projectPath, ".git"),
				homeVolume: `tr-sandbox-home-${environment.id}`,
				resources,
				workspaceId: target.workspaceId,
				environmentId: environment.id,
				networkMode,
				networkName: `tr-sandbox-net-${environment.id}`,
				proxyName: `tr-sandbox-proxy-${environment.id}`,
				proxyImage: DEFAULT_PROXY_IMAGE,
				ingressProxyName: `tr-sandbox-ingress-${environment.id}`,
				ingressImage: DEFAULT_INGRESS_IMAGE,
				allowlist: network.allow.length > 0 ? [...network.allow] : [...DEFAULT_SANDBOX_ALLOW],
				...(endpoint
					? {
							gitBrokerName: `tr-sandbox-git-${environment.id}`,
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

	private async startEnvironment(
		environment: SandboxEnvironment,
		target?: SandboxTarget,
	): Promise<SandboxEnvironment> {
		await this.ensureEngineReady();
		if (this.gitBroker) {
			const known = target ?? this.targets.get(environment.id);
			if (known) {
				await this.gitBroker
					.ensure(environment.id, mountPathFor(known, environment.mode))
					.catch(() => undefined);
			}
		}
		const inspected = await this.engine.inspect(containerName(environment.id));
		if (inspected.running) {
			const running = { ...environment, state: "running" as SandboxState, lastUsedAt: this.now() };
			this.store.upsertEnvironment(running);
			return running;
		}
		if (inspected.state === "error") {
			const known = target ?? this.targets.get(environment.id);
			if (known) {
				await this.remove(environment.id).catch(() => {
					this.store.removeEnvironment(environment.id);
				});
				const recreated = await this.createEnvironment(known, environment.mode);
				const mergedWorkspaces = [
					...new Set([...recreated.workspaceIds, ...environment.workspaceIds]),
				];
				if (mergedWorkspaces.length !== recreated.workspaceIds.length) {
					const updated = { ...recreated, workspaceIds: mergedWorkspaces };
					this.store.upsertEnvironment(updated);
					return updated;
				}
				return recreated;
			}
			throw new Error(
				"This sandbox container no longer exists. Remove it from Settings › Sandbox and run a command in your workspace to recreate it.",
			);
		}
		await this.engine.start(containerName(environment.id));
		const ingressPort = await this.engine
			.ingressPort(`tr-sandbox-ingress-${environment.id}`)
			.catch(() => null);
		const started = {
			...environment,
			state: "running" as SandboxState,
			lastUsedAt: this.now(),
			...(ingressPort ? { ingressPort } : {}),
		};
		this.store.upsertEnvironment(started);
		return started;
	}

	private requireEnvironment(environmentId: string): SandboxEnvironment {
		const environment = this.store.environments().find((entry) => entry.id === environmentId);
		if (!environment) throw new Error(`Unknown sandbox environment: ${environmentId}`);
		return environment;
	}
}
