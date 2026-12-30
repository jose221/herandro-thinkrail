import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
	SandboxEngineKind,
	SandboxEngineStatus,
	SandboxResources,
	SandboxState,
	SandboxUsage,
} from "@thinkrail/contracts";
import { buildDockerEngineStatus, dockerSpawnEnv, resolveDockerBinary } from "./dockerSetup";
import { type SandboxIdentity, sandboxIdentity, sandboxUser } from "./identity";
import { SANDBOX_IMAGE_DEFINITIONS } from "./images";
import { legacySandboxResourceNames, type SandboxResourceNames } from "./names";
import { SANDBOX_TOOLCHAIN_ENV, SANDBOX_USER_PATH } from "./run";

export interface SandboxContainerSpec {
	name: string;
	image: string;
	/** Working directory inside the container (same absolute path as the host). */
	worktreePath: string;
	/** Host folder mounted read-write: one worktree, or a project's worktree root. */
	mountPath: string;
	/** Additional host folders mounted read-write (e.g. Default projectPath alongside managed worktrees). */
	extraMountPaths?: readonly string[];
	projectPath: string;
	gitDir: string;
	homeVolume: string;
	resources: SandboxResources;
	workspaceId: string;
	environmentId: string;
	networkMode: "none" | "allowlist" | "full";
	networkName: string;
	proxyName: string;
	proxyImage: string;
	/** Host folder bound read-only to `/config` in the proxy container for hot-reloaded allowlists. */
	proxyConfigDir?: string;
	/** Explicitly approved private/VPN CIDR ranges for the allowlist proxy. */
	privateCidrs?: readonly string[];
	ingressProxyName: string;
	ingressImage: string;
	allowlist: string[];
	/** Broker sidecar and the wrapper mounted into the app container. */
	gitBrokerName?: string;
	gitBrokerImage?: string;
	gitBrokerScript?: string;
	gitBrokerUrl?: string;
	gitBrokerToken?: string;
	gitBrokerRoot?: string;
	gitBrokerAuthorName?: string;
	gitBrokerAuthorEmail?: string;
	gitWrapperPath?: string;
	gitBrokerCredentialsPath?: string;
	gitBrokerSshAuthSock?: string;
	gitBrokerSshGroupAdd?: boolean;
	gitBrokerSshWrapperPath?: string;
	gitBrokerSshProxyPath?: string;
}

export interface SandboxExecOptions {
	onData: (data: Buffer) => void;
	signal?: AbortSignal;
	timeout?: number;
	env?: Record<string, string>;
}

/** An interactive process inside an environment: stdin, piped stdio and a kill switch. */
export interface SandboxProcess {
	write(data: Uint8Array | string): void;
	end(): void;
	stdout: ReadableStream<Uint8Array>;
	stderr: ReadableStream<Uint8Array>;
	exited: Promise<number>;
	kill(): void;
}

export interface SandboxResourceContext {
	environmentId?: string;
	names?: SandboxResourceNames;
}

export interface SandboxEngine {
	readonly kind: SandboxEngineKind;
	status(): Promise<SandboxEngineStatus>;
	ensureImage(image: string): Promise<void>;
	create(spec: SandboxContainerSpec): Promise<{ ingressPort?: number }>;
	start(name: string, context?: SandboxResourceContext): Promise<void>;
	stop(name: string, context?: SandboxResourceContext): Promise<void>;
	remove(name: string, context?: SandboxResourceContext): Promise<void>;
	/** Stop and drop only the container (keeping its network and persistent home volume). */
	removeContainer?(name: string): Promise<void>;
	/** Environment ids with leftover containers, networks or volumes that the store no longer knows. */
	orphans(knownIds: readonly string[]): Promise<string[]>;
	/** Remove stale ThinkRail images, dangling `<none>` images, and unused Docker build cache. */
	pruneCache?(): Promise<{
		imagesRemoved: number;
		imagesReclaimed: string;
		buildCacheReclaimed: string;
	}>;
	inspect(name: string): Promise<{ running: boolean; state: SandboxState; detail?: string }>;
	/** Whether the container has a bind mount covering `targetPath`. */
	hasMount?(name: string, targetPath: string): Promise<boolean>;
	/** The user the container was created with, e.g. `1000:1000`. */
	user?(name: string): Promise<string | null>;
	createTcpBridge(spec: {
		name: string;
		environmentId: string;
		networkName: string;
		targetName: string;
		targetPort: number;
		image: string;
	}): Promise<number>;
	removeTcpBridge(name: string): Promise<void>;
	removeTcpBridges(environmentId: string): Promise<void>;
	createServiceLink?(spec: {
		bridgeName: string;
		linkId: string;
		sourceEnvironmentId: string;
		sourceNetworkName: string;
		targetEnvironmentId: string;
		targetNetworkName: string;
		targetContainerName: string;
		targetPort: number;
		listenPort: number;
		aliasHost: string;
		image: string;
	}): Promise<void>;
	removeServiceLink?(bridgeName: string): Promise<void>;
	createBrowser(spec: {
		name: string;
		environmentId: string;
		networkName: string;
		image: string;
		appName: string;
		proxyName?: string;
		memoryMb: number;
		cpus: number;
		pids: number;
	}): Promise<void>;
	removeBrowser(name: string): Promise<void>;
	removeBrowsers(environmentId: string): Promise<void>;
	usage(name: string, environmentId: string, workspaceIds: string[]): Promise<SandboxUsage>;
	/** Bytes used by the environment's writable home volume. */
	diskUsage(name: string): Promise<number>;
	/** Recent log lines from a labeled container. */
	logs?(name: string, tail: number): Promise<string[]>;
	/** Apply an updated allowlist to a running environment's proxy without restarting the app container. */
	updateProxyAllowlist?(spec: {
		environmentId: string;
		proxyName: string;
		proxyImage: string;
		networkName: string;
		allowlist: readonly string[];
		privateCidrs?: readonly string[];
		proxyConfigDir?: string;
	}): Promise<void>;
	ingressPort(name: string): Promise<number | null>;
	exec(
		name: string,
		command: string,
		cwd: string,
		options: SandboxExecOptions,
	): Promise<{ exitCode: number | null }>;
	spawn(
		name: string,
		command: readonly string[],
		cwd: string,
		options: { env?: Record<string, string>; signal?: AbortSignal },
	): Promise<SandboxProcess>;
}

interface CommandResult {
	ok: boolean;
	stdout: string;
	stderr: string;
	exitCode: number;
}

async function command(args: string[], timeoutMs = 15_000): Promise<CommandResult> {
	let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
	const resolvedArgs =
		args[0] === "docker" ? [resolveDockerBinary() ?? "docker", ...args.slice(1)] : args;
	try {
		proc = Bun.spawn(resolvedArgs, { stdout: "pipe", stderr: "pipe", env: dockerSpawnEnv() });
	} catch (error) {
		return {
			ok: false,
			stdout: "",
			stderr: error instanceof Error ? error.message : String(error),
			exitCode: -1,
		};
	}
	const timer = setTimeout(() => proc.kill(), timeoutMs);
	try {
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		return { ok: exitCode === 0, stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
	} finally {
		clearTimeout(timer);
	}
}

async function pump(
	stream: ReadableStream<Uint8Array>,
	onData: (data: Buffer) => void,
): Promise<void> {
	const reader = stream.getReader();
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) return;
			if (value) onData(Buffer.from(value));
		}
	} finally {
		reader.releaseLock();
	}
}

function parseSize(value: string): number {
	const match = /^([\d.]+)\s*([kmgt]?i?b)$/i.exec(value.trim());
	if (!match) return 0;
	const amount = Number(match[1]);
	const unit = (match[2] ?? "").toLowerCase();
	const multipliers: Record<string, number> = {
		b: 1,
		kb: 1_000,
		kib: 1_024,
		mb: 1_000_000,
		mib: 1_048_576,
		gb: 1_000_000_000,
		gib: 1_073_741_824,
		tb: 1_000_000_000_000,
		tib: 1_099_511_627_776,
	};
	return Math.round(amount * (multipliers[unit] ?? 0));
}

function parsePair(value: string): [number, number] {
	const [left = "", right = ""] = value.split("/");
	return [parseSize(left), parseSize(right)];
}

const DEV_SERVER = [
	/\bvite\b/i,
	/\bnext(?:-server)?\b/i,
	/\bng\s+serve\b/i,
	/\bwebpack\b/i,
	/\bturbo\b.*\bdev\b/i,
	/\bbun\s+(?:run\s+)?dev\b/i,
	/\buvicorn\b/i,
	/\bgunicorn\b/i,
	/\bflask\s+run\b/i,
	/\bmanage\.py\s+runserver\b/i,
	/\bgo\s+run\b/i,
	/\bcargo\s+run\b/i,
];
const MCP = /\bmcp\b/i;
const TERMINAL = /^(?:ba|z|da|k)?sh$/i;

function processKind(command: string, name: string): SandboxUsage["processes"][number]["kind"] {
	if (MCP.test(command) || MCP.test(name)) return "mcp";
	if (DEV_SERVER.some((pattern) => pattern.test(command))) return "dev-server";
	if (TERMINAL.test(name)) return "terminal";
	return "other";
}

/** Parse `ps -eo pid=,ppid=,rss=,pcpu=,etime=,comm=,args=` from inside the container. */
export function parseContainerProcesses(
	output: string,
	workspaceIds: readonly string[],
): SandboxUsage["processes"] {
	const processes: SandboxUsage["processes"] = [];
	for (const line of output.split("\n")) {
		const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s?(.*)$/.exec(line);
		if (!match) continue;
		const pid = Number(match[1]);
		const rssKb = Number(match[3]);
		if (!Number.isInteger(pid) || pid <= 0) continue;
		const command = (match[7] ?? "").trim();
		const fromArgs = command.split(/\s+/, 1)[0];
		const name = basename(fromArgs || match[6] || "process").slice(0, 120);
		if (name === "ps") continue;
		processes.push({
			pid,
			name,
			...(workspaceIds.length === 1 ? { workspaceId: workspaceIds[0] } : {}),
			kind: processKind(command, name),
			rssBytes: Math.max(0, Math.round(rssKb * 1024)),
			cpuPercent: Math.max(0, Math.round((Number(match[4]) || 0) * 10) / 10),
		});
	}
	return processes.sort((a, b) => b.rssBytes - a.rssBytes).slice(0, 40);
}

export class DockerSandboxEngine implements SandboxEngine {
	readonly kind = "docker" as const;
	private readonly users = new Map<string, string>();

	private async userFor(name: string): Promise<string> {
		const cached = this.users.get(name);
		if (cached) return cached;
		const result = await command(["docker", "inspect", name, "--format", "{{.Config.User}}"]);
		const user = result.ok && result.stdout ? result.stdout : sandboxUser();
		this.users.set(name, user);
		return user;
	}

	async user(name: string): Promise<string | null> {
		return this.userFor(name);
	}

	async status(): Promise<SandboxEngineStatus> {
		const binaryPath = resolveDockerBinary();
		const result = await command(["docker", "version", "--format", "{{.Server.Version}}"]);
		if (!result.ok) {
			return buildDockerEngineStatus(
				{
					kind: this.kind,
					available: false,
					detail:
						result.stderr ||
						(binaryPath
							? "Docker daemon is not running."
							: 'Executable not found in $PATH: "docker"'),
				},
				binaryPath,
			);
		}
		return buildDockerEngineStatus(
			{ kind: this.kind, available: true, version: result.stdout },
			binaryPath,
		);
	}

	async ensureImage(image: string): Promise<void> {
		const result = await command(["docker", "image", "inspect", image]);
		if (result.ok) return;
		const definition = SANDBOX_IMAGE_DEFINITIONS[image];
		if (!definition) {
			throw new Error(
				`Sandbox image ${image} is missing. Build it with: docker build -t ${image} sandbox`,
			);
		}
		const dir = mkdtempSync(join(tmpdir(), "thinkrail-sandbox-image-"));
		try {
			writeFileSync(join(dir, "Dockerfile"), definition.dockerfile);
			for (const [name, contents] of Object.entries(definition.files)) {
				writeFileSync(join(dir, name), contents);
			}
			const build = await command(["docker", "build", "-t", image, dir], 600_000);
			if (!build.ok) {
				throw new Error(build.stderr || `Could not build the sandbox image ${image}.`);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}

	async create(spec: SandboxContainerSpec): Promise<{ ingressPort?: number }> {
		const exists = await command(["docker", "container", "inspect", spec.name]);
		if (exists.ok) {
			if (spec.gitBrokerName) {
				const brokerInspect = await command([
					"docker",
					"container",
					"inspect",
					"--format",
					"{{json .Mounts}}",
					spec.gitBrokerName,
				]);
				let needsBrokerRecreate = !brokerInspect.ok;
				if (!needsBrokerRecreate) {
					try {
						const mounts = JSON.parse(brokerInspect.stdout) as Array<{
							Type?: string;
							Source?: string;
							Destination?: string;
						}>;
						const hasStaleBind = mounts.some((m) => {
							if (m.Type !== "bind" || !m.Source) return false;
							const hostSource = m.Source.startsWith("/host_mnt/")
								? m.Source.slice("/host_mnt".length)
								: m.Source;
							return !existsSync(m.Source) && !existsSync(hostSource);
						});
						const credsMount = mounts.find((m) => m.Destination === "/tmp/git-credentials.json");
						const credsMismatch = Boolean(
							spec.gitBrokerCredentialsPath &&
								(!credsMount ||
									(credsMount.Source !== spec.gitBrokerCredentialsPath &&
										credsMount.Source !== `/host_mnt${spec.gitBrokerCredentialsPath}`)),
						);
						needsBrokerRecreate = hasStaleBind || credsMismatch;
					} catch {
						needsBrokerRecreate = true;
					}
				}
				if (needsBrokerRecreate) {
					await this.ensureGitBroker(spec);
				}
			}
			const ingressPort = await this.start(spec.name, {
				environmentId: spec.environmentId,
				names: {
					container: spec.name,
					proxy: spec.proxyName,
					ingress: spec.ingressProxyName,
					git: spec.gitBrokerName ?? spec.name.replace(/^tr-sandbox-/, "tr-sandbox-git-"),
					network: spec.networkName,
					homeVolume: spec.homeVolume,
				},
			}).then(() => this.ingressPort(spec.ingressProxyName));
			return ingressPort === null ? {} : { ingressPort };
		}
		const seenMounts = new Set<string>([spec.mountPath, spec.gitDir]);
		const mounts = [
			`type=bind,src=${spec.mountPath},dst=${spec.mountPath}`,
			...(spec.extraMountPaths ?? [])
				.filter((extra) => {
					if (!extra || seenMounts.has(extra)) return false;
					seenMounts.add(extra);
					return true;
				})
				.map((extra) => `type=bind,src=${extra},dst=${extra}`),
			`type=bind,src=${spec.gitDir},dst=${spec.gitDir},ro`,
			`type=volume,src=${spec.homeVolume},dst=/home/sandbox`,
		];
		if (spec.gitWrapperPath) {
			mounts.push(`type=bind,src=${dirname(spec.gitWrapperPath)},dst=/home/sandbox/bin,ro`);
		}
		const network = await command(["docker", "network", "inspect", spec.networkName]);
		if (!network.ok) {
			const created = await command([
				"docker",
				"network",
				"create",
				"--internal",
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				`thinkrail.environment=${spec.environmentId}`,
				spec.networkName,
			]);
			if (!created.ok) throw new Error(created.stderr || "Could not create the sandbox network.");
		}
		const volume = await command(["docker", "volume", "inspect", spec.homeVolume]);
		if (!volume.ok) {
			const createdVolume = await command([
				"docker",
				"volume",
				"create",
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				`thinkrail.environment=${spec.environmentId}`,
				spec.homeVolume,
			]);
			if (!createdVolume.ok) {
				throw new Error(createdVolume.stderr || "Could not create the sandbox home volume.");
			}
		}
		await this.ensureGitBroker(spec);
		const networkArgs: string[] = ["--network", spec.networkName];
		if (spec.networkMode === "allowlist") {
			await this.ensureProxy(spec);
			networkArgs.push(
				"--env",
				`HTTP_PROXY=http://${spec.proxyName}:8080`,
				"--env",
				`http_proxy=http://${spec.proxyName}:8080`,
				"--env",
				`HTTPS_PROXY=http://${spec.proxyName}:8080`,
				"--env",
				`https_proxy=http://${spec.proxyName}:8080`,
				"--env",
				"NO_PROXY=git-broker,localhost,127.0.0.1,.sandbox.internal",
				"--env",
				"no_proxy=git-broker,localhost,127.0.0.1,.sandbox.internal",
			);
		}
		const identity = sandboxIdentity();
		await this.prepareHome(spec, identity);
		const ingressPort = await this.ensureIngress(spec);
		const args = [
			"docker",
			"run",
			"-d",
			"--name",
			spec.name,
			"--label",
			"thinkrail.sandbox=1",
			"--label",
			`thinkrail.environment=${spec.environmentId}`,
			"--label",
			`thinkrail.workspace=${spec.workspaceId}`,
			"--init",
			"--user",
			sandboxUser(identity),
			"--cap-drop=ALL",
			"--security-opt",
			"no-new-privileges",
			"--read-only",
			"--tmpfs",
			"/tmp:rw,noexec,nosuid,size=512m",
			"--pids-limit",
			String(spec.resources.pids),
			"--memory",
			`${spec.resources.memoryMb}m`,
			"--cpus",
			String(spec.resources.cpus),
			"--env",
			`PATH=${SANDBOX_USER_PATH}`,
			...SANDBOX_TOOLCHAIN_ENV.flatMap(([key, value]) => ["--env", `${key}=${value}`]),
			...(spec.gitBrokerUrl && spec.gitBrokerToken
				? [
						"--env",
						`THINKRAIL_GIT_BROKER=${spec.gitBrokerUrl}`,
						"--env",
						`THINKRAIL_GIT_TOKEN=${spec.gitBrokerToken}`,
					]
				: []),
			...networkArgs,
			"--workdir",
			spec.worktreePath,
			...mounts.flatMap((mount) => ["--mount", mount]),
			spec.image,
			"sleep",
			"infinity",
		];
		const result = await command(args, 60_000);
		if (!result.ok) throw new Error(result.stderr || "Could not create the sandbox container.");
		this.users.set(spec.name, sandboxUser(identity));
		return ingressPort === null ? {} : { ingressPort };
	}

	private async prepareHome(spec: SandboxContainerSpec, identity: SandboxIdentity): Promise<void> {
		if (identity.uid === 1000 && identity.gid === 1000) return;
		const init = `${spec.name}-init`;
		await command(["docker", "rm", "-f", init], 30_000);
		const started = await command(
			[
				"docker",
				"run",
				"-d",
				"--name",
				init,
				"--user",
				"0:0",
				"--entrypoint",
				"sleep",
				"--mount",
				`type=volume,src=${spec.homeVolume},dst=/home/sandbox`,
				spec.image,
				"infinity",
			],
			60_000,
		);
		if (!started.ok) throw new Error(started.stderr || "Could not prepare the sandbox home.");
		try {
			// The first mount copies the image's /home/sandbox into the volume; let that finish before chowning.
			const chown = await command(
				[
					"docker",
					"exec",
					init,
					"sh",
					"-lc",
					`sleep 1; chown -R ${sandboxUser(identity)} /home/sandbox; touch /home/sandbox/.thinkrail-sandbox-home; sync`,
				],
				120_000,
			);
			if (!chown.ok) throw new Error(chown.stderr || "Could not prepare the sandbox home.");
		} finally {
			await command(["docker", "rm", "-f", init], 30_000);
		}
	}

	private async ensureGitBroker(spec: SandboxContainerSpec): Promise<void> {
		if (
			!spec.gitBrokerName ||
			!spec.gitBrokerImage ||
			!spec.gitBrokerScript ||
			!spec.gitBrokerRoot ||
			!spec.gitBrokerToken
		) {
			return;
		}
		await command(["docker", "rm", "-f", spec.gitBrokerName], 30_000);
		const uid = process.getuid?.() ?? 1000;
		const gid = process.getgid?.() ?? 1000;
		const result = await command(
			[
				"docker",
				"run",
				"-d",
				"--name",
				spec.gitBrokerName,
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				`thinkrail.environment=${spec.environmentId}`,
				"--network",
				spec.networkName,
				"--network-alias",
				"git-broker",
				"--user",
				`${uid}:${gid}`,
				"--cap-drop=ALL",
				"--security-opt",
				"no-new-privileges",
				"--read-only",
				"--tmpfs",
				"/tmp:rw,noexec,nosuid,size=256m",
				"--pids-limit",
				"128",
				"--memory",
				"512m",
				"--cpus",
				"0.5",
				"--mount",
				`type=bind,src=${spec.mountPath},dst=${spec.mountPath}`,
				...(spec.extraMountPaths ?? [])
					.filter((extra) => extra && extra !== spec.mountPath && extra !== spec.gitDir)
					.flatMap((extra) => ["--mount", `type=bind,src=${extra},dst=${extra}`]),
				"--mount",
				`type=bind,src=${spec.gitDir},dst=${spec.gitDir}`,
				"--mount",
				`type=bind,src=${spec.gitBrokerScript},dst=/tmp/git-broker.js,ro`,
				...(spec.gitBrokerCredentialsPath
					? [
							"--mount",
							`type=bind,src=${spec.gitBrokerCredentialsPath},dst=/tmp/git-credentials.json,ro`,
						]
					: []),
				...(spec.gitBrokerSshAuthSock
					? [
							"--mount",
							`type=bind,src=${spec.gitBrokerSshAuthSock},dst=/run/ssh-agent.sock`,
							...(spec.gitBrokerSshGroupAdd ? ["--group-add", "0"] : []),
							"--env",
							"SSH_AUTH_SOCK=/run/ssh-agent.sock",
							"--env",
							"GIT_SSH=/tmp/git-bin/ssh-wrapper.sh",
						]
					: []),
				...(spec.gitBrokerSshWrapperPath && spec.gitBrokerSshProxyPath
					? [
							"--mount",
							`type=bind,src=${dirname(spec.gitBrokerSshWrapperPath)},dst=/tmp/git-bin,ro`,
						]
					: []),
				"--env",
				`THINKRAIL_GIT_ROOT=${spec.gitBrokerRoot}`,
				"--env",
				`THINKRAIL_GIT_TOKEN=${spec.gitBrokerToken}`,
				"--env",
				`THINKRAIL_GIT_AUTHOR_NAME=${spec.gitBrokerAuthorName ?? "ThinkRail Sandbox"}`,
				"--env",
				`THINKRAIL_GIT_AUTHOR_EMAIL=${spec.gitBrokerAuthorEmail ?? "sandbox@thinkrail.local"}`,
				"--env",
				"NSS_WRAPPER_PASSWD=/tmp/passwd",
				"--env",
				"NSS_WRAPPER_GROUP=/tmp/group",
				"--env",
				"LD_PRELOAD=/usr/lib/libnss_wrapper.so",
				...(spec.networkMode === "allowlist"
					? [
							"--env",
							`HTTP_PROXY=http://${spec.proxyName}:8080`,
							"--env",
							`http_proxy=http://${spec.proxyName}:8080`,
							"--env",
							`HTTPS_PROXY=http://${spec.proxyName}:8080`,
							"--env",
							`https_proxy=http://${spec.proxyName}:8080`,
							"--env",
							`THINKRAIL_EGRESS_PROXY=http://${spec.proxyName}:8080`,
							"--env",
							"NO_PROXY=git-broker,localhost,127.0.0.1,.sandbox.internal",
							"--env",
							"no_proxy=git-broker,localhost,127.0.0.1,.sandbox.internal",
						]
					: []),
				"--entrypoint",
				"bun",
				spec.gitBrokerImage,
				"/tmp/git-broker.js",
			],
			60_000,
		);
		if (!result.ok) throw new Error(result.stderr || "Could not create the git broker.");
	}

	private async ensureIngress(spec: SandboxContainerSpec): Promise<number | null> {
		await command(["docker", "rm", "-f", spec.ingressProxyName], 30_000);
		const created = await command(
			[
				"docker",
				"run",
				"-d",
				"--name",
				spec.ingressProxyName,
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				`thinkrail.environment=${spec.environmentId}`,
				"--network",
				"bridge",
				"--user",
				"1000:1000",
				"--cap-drop=ALL",
				"--security-opt",
				"no-new-privileges",
				"--read-only",
				"--tmpfs",
				"/tmp:rw,noexec,nosuid,size=64m",
				"--pids-limit",
				"128",
				"-p",
				"127.0.0.1::8080",
				"--env",
				`SANDBOX_APP=${spec.name}`,
				"--env",
				"SANDBOX_INGRESS_PORT=8080",
				spec.ingressImage,
			],
			60_000,
		);
		if (!created.ok) throw new Error(created.stderr || "Could not create the sandbox ingress.");
		const attached = await command([
			"docker",
			"network",
			"connect",
			spec.networkName,
			spec.ingressProxyName,
		]);
		if (!attached.ok && !attached.stderr.includes("already exists")) {
			throw new Error(attached.stderr || "Could not attach the sandbox ingress.");
		}
		return this.ingressPort(spec.ingressProxyName);
	}

	private async ensureProxy(spec: {
		environmentId: string;
		proxyName: string;
		proxyImage: string;
		networkName: string;
		allowlist: readonly string[];
		privateCidrs?: readonly string[];
		proxyConfigDir?: string;
	}): Promise<void> {
		await command(["docker", "rm", "-f", spec.proxyName], 30_000);
		const allowlist = JSON.stringify(spec.allowlist);
		const privateCidrs = JSON.stringify(spec.privateCidrs ?? []);
		const created = await command(
			[
				"docker",
				"run",
				"-d",
				"--name",
				spec.proxyName,
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				`thinkrail.environment=${spec.environmentId}`,
				"--network",
				"bridge",
				"--user",
				"1000:1000",
				"--cap-drop=ALL",
				"--security-opt",
				"no-new-privileges",
				"--read-only",
				"--tmpfs",
				"/tmp:rw,noexec,nosuid,size=64m",
				"--pids-limit",
				"128",
				...(spec.proxyConfigDir
					? [
							"--mount",
							`type=bind,src=${spec.proxyConfigDir},dst=/config,ro`,
							"--env",
							"SANDBOX_ALLOWLIST_FILE=/config/allowlist.json",
							"--env",
							"SANDBOX_PRIVATE_CIDRS_FILE=/config/private-cidrs.json",
						]
					: []),
				"--env",
				`SANDBOX_ALLOWLIST=${allowlist}`,
				"--env",
				`SANDBOX_PRIVATE_CIDRS=${privateCidrs}`,
				spec.proxyImage,
			],
			60_000,
		);
		if (!created.ok) throw new Error(created.stderr || "Could not create the sandbox proxy.");
		const attached = await command([
			"docker",
			"network",
			"connect",
			spec.networkName,
			spec.proxyName,
		]);
		if (!attached.ok && !attached.stderr.includes("already exists")) {
			throw new Error(attached.stderr || "Could not attach the sandbox proxy.");
		}
	}

	async updateProxyAllowlist(spec: {
		environmentId: string;
		proxyName: string;
		proxyImage: string;
		networkName: string;
		allowlist: readonly string[];
		privateCidrs?: readonly string[];
		proxyConfigDir?: string;
	}): Promise<void> {
		const inspected = await command([
			"docker",
			"inspect",
			"--format",
			"{{.State.Running}}|{{.Config.Image}}|{{json .Mounts}}",
			spec.proxyName,
		]);
		if (inspected.ok) {
			const [running, image, mountsRaw = "[]"] = inspected.stdout.split("|");
			if (
				running === "true" &&
				image === spec.proxyImage &&
				spec.proxyConfigDir &&
				mountsRaw.includes('"/config"')
			) {
				// The proxy watches /config/allowlist.json mtime and reloads live.
				return;
			}
		}
		await this.ensureImage(spec.proxyImage);
		await this.ensureProxy(spec);
	}

	async start(name: string, context?: SandboxResourceContext): Promise<void> {
		const names = context?.names;
		if (names?.network) {
			const net = await command(["docker", "network", "inspect", names.network]);
			if (!net.ok) {
				throw new Error(net.stderr || `Sandbox network ${names.network} not found.`);
			}
		}
		const broker = names?.git ?? name.replace(/^tr-sandbox-/, "tr-sandbox-git-");
		if ((await command(["docker", "container", "inspect", broker])).ok) {
			const brokerRes = await command(["docker", "start", broker]);
			if (!brokerRes.ok) throw new Error(brokerRes.stderr || `Could not start ${broker}.`);
		}
		const proxy = names?.proxy ?? name.replace(/^tr-sandbox-/, "tr-sandbox-proxy-");
		if ((await command(["docker", "container", "inspect", proxy])).ok) {
			const proxyRes = await command(["docker", "start", proxy]);
			if (!proxyRes.ok) throw new Error(proxyRes.stderr || `Could not start ${proxy}.`);
		}
		const ingress = names?.ingress ?? name.replace(/^tr-sandbox-/, "tr-sandbox-ingress-");
		if ((await command(["docker", "container", "inspect", ingress])).ok) {
			const ingressRes = await command(["docker", "start", ingress]);
			if (!ingressRes.ok) throw new Error(ingressRes.stderr || `Could not start ${ingress}.`);
		}
		const result = await command(["docker", "start", name]);
		if (!result.ok) throw new Error(result.stderr || `Could not start ${name}.`);
	}

	async stop(name: string, context?: SandboxResourceContext): Promise<void> {
		const names = context?.names;
		const result = await command(["docker", "stop", "-t", "5", name], 30_000);
		const broker = names?.git ?? name.replace(/^tr-sandbox-/, "tr-sandbox-git-");
		if ((await command(["docker", "container", "inspect", broker])).ok) {
			await command(["docker", "stop", "-t", "5", broker], 30_000);
		}
		const proxy = names?.proxy ?? name.replace(/^tr-sandbox-/, "tr-sandbox-proxy-");
		if ((await command(["docker", "container", "inspect", proxy])).ok) {
			await command(["docker", "stop", "-t", "5", proxy], 30_000);
		}
		const ingress = names?.ingress ?? name.replace(/^tr-sandbox-/, "tr-sandbox-ingress-");
		if ((await command(["docker", "container", "inspect", ingress])).ok) {
			await command(["docker", "stop", "-t", "5", ingress], 30_000);
		}
		if (!result.ok) throw new Error(result.stderr || `Could not stop ${name}.`);
	}

	async removeContainer(name: string): Promise<void> {
		await command(["docker", "rm", "-f", name], 30_000);
	}

	async remove(name: string, context?: SandboxResourceContext): Promise<void> {
		const environmentId = context?.environmentId ?? name.replace(/^tr-sandbox-/, "");
		const names = context?.names ?? legacySandboxResourceNames(environmentId);
		this.users.delete(name);
		for (const container of [name, names.git, names.proxy, names.ingress]) {
			await command(["docker", "rm", "-f", container], 30_000);
		}
		await command(["docker", "network", "rm", names.network], 30_000);
		await command(["docker", "volume", "rm", "-f", names.homeVolume], 30_000);
		if (context?.names) {
			const legacy = legacySandboxResourceNames(environmentId);
			for (const legacyName of [legacy.container, legacy.git, legacy.proxy, legacy.ingress]) {
				await command(["docker", "rm", "-f", legacyName], 30_000);
			}
			await command(["docker", "network", "rm", legacy.network], 30_000);
			await command(["docker", "volume", "rm", "-f", legacy.homeVolume], 30_000);
		}
		await this.removeLabeled(environmentId);
	}

	private async removeLabeled(environmentId: string): Promise<void> {
		const label = `label=thinkrail.environment=${environmentId}`;
		const listIds = async (args: string[]) =>
			(await command(["docker", ...args, "--filter", label])).stdout.split("\n").filter(Boolean);
		const containers = await listIds(["ps", "-aq"]);
		if (containers.length > 0) await command(["docker", "rm", "-f", ...containers], 30_000);
		const networks = await listIds(["network", "ls", "-q"]);
		if (networks.length > 0) await command(["docker", "network", "rm", ...networks], 30_000);
		const volumes = await listIds(["volume", "ls", "-q"]);
		if (volumes.length > 0) await command(["docker", "volume", "rm", "-f", ...volumes], 30_000);
	}

	private async pruneStaleImages(): Promise<number> {
		const ls = await command(["docker", "images", "--format", "{{.Repository}}:{{.Tag}}"]);
		if (!ls.ok) return 0;
		let removed = 0;
		const keep = new Set(Object.keys(SANDBOX_IMAGE_DEFINITIONS));
		for (const line of ls.stdout.split("\n")) {
			const ref = line.trim();
			if (!ref || ref.includes("<none>")) continue;
			const [repo = ""] = ref.split(":");
			const managed = repo === "thinkrail/sandbox-base" || repo.startsWith("thinkrail-sandbox-");
			if (managed && !keep.has(ref)) {
				const rm = await command(["docker", "image", "rm", "-f", ref], 30_000);
				if (rm.ok) removed++;
			}
		}
		return removed;
	}

	async pruneCache(): Promise<{
		imagesRemoved: number;
		imagesReclaimed: string;
		buildCacheReclaimed: string;
	}> {
		const staleRemoved = await this.pruneStaleImages();
		const imgPrune = await command(["docker", "image", "prune", "-f"], 60_000);
		const imgDeleted = (imgPrune.stdout.match(/^deleted:/gm) ?? []).length;
		const imgReclaimed =
			/Total reclaimed space:\s*([^\n\r]+)/i.exec(imgPrune.stdout)?.[1]?.trim() ?? "0B";
		const builderPrune = await command(["docker", "builder", "prune", "-f"], 120_000);
		const buildReclaimed =
			/Total reclaimed space:\s*([^\n\r]+)/i.exec(builderPrune.stdout)?.[1]?.trim() ??
			/Total:\s*([^\n\r]+)/i.exec(builderPrune.stdout)?.[1]?.trim() ??
			"0B";
		return {
			imagesRemoved: staleRemoved + imgDeleted,
			imagesReclaimed: imgReclaimed,
			buildCacheReclaimed: buildReclaimed,
		};
	}

	async orphans(knownIds: readonly string[]): Promise<string[]> {
		const known = new Set(knownIds);
		const ids = new Set<string>();
		const uuidPrefix =
			/^tr-sandbox-(?:|proxy-|ingress-|git-|net-|home-)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-|$)/;
		const addFromNames = (names: string, filter: (name: string) => boolean) => {
			for (const raw of names.split("\n")) {
				const name = raw.trim();
				if (!name || !filter(name)) continue;
				const match = uuidPrefix.exec(name);
				if (match?.[1]) ids.add(match[1]);
			}
		};
		const containers = await command([
			"docker",
			"ps",
			"-a",
			"--filter",
			"label=thinkrail.sandbox=1",
			"--format",
			'{{.Names}}|{{.Label "thinkrail.environment"}}',
		]);
		for (const line of containers.stdout.split("\n")) {
			const [name = "", label = ""] = line.split("|");
			if (label) {
				ids.add(label);
				continue;
			}
			addFromNames(name, (candidate) => candidate.startsWith("tr-sandbox-"));
		}
		const networks = await command([
			"docker",
			"network",
			"ls",
			"--filter",
			"label=thinkrail.sandbox=1",
			"--format",
			'{{.Name}}|{{.Label "thinkrail.environment"}}',
		]);
		for (const line of networks.stdout.split("\n")) {
			const [name = "", label = ""] = line.split("|");
			if (label) {
				ids.add(label);
				continue;
			}
			addFromNames(name, (candidate) => candidate.startsWith("tr-sandbox-net-"));
		}
		const volumes = await command([
			"docker",
			"volume",
			"ls",
			"--filter",
			"label=thinkrail.sandbox=1",
			"--format",
			'{{.Name}}|{{.Label "thinkrail.environment"}}',
		]);
		for (const line of volumes.stdout.split("\n")) {
			const [name = "", label = ""] = line.split("|");
			if (label) {
				ids.add(label);
				continue;
			}
			addFromNames(name, (candidate) => candidate.startsWith("tr-sandbox-home-"));
		}
		await this.pruneStaleImages();
		return [...ids].filter((id) => id.length > 0 && !known.has(id));
	}

	async inspect(name: string): Promise<{ running: boolean; state: SandboxState; detail?: string }> {
		const result = await command(["docker", "inspect", "--format", "{{json .State}}", name]);
		if (!result.ok) return { running: false, state: "error", detail: result.stderr };
		try {
			const state = JSON.parse(result.stdout) as { Running?: boolean; Status?: string };
			if (state.Running) return { running: true, state: "running" };
			if (state.Status === "exited" || state.Status === "created")
				return { running: false, state: "stopped" };
			return { running: false, state: "stopped" };
		} catch {
			return { running: false, state: "error", detail: "Could not parse docker inspect." };
		}
	}

	async hasMount(name: string, targetPath: string): Promise<boolean> {
		const result = await command(["docker", "inspect", "--format", "{{json .Mounts}}", name]);
		if (!result.ok) return true;
		try {
			const mounts = JSON.parse(result.stdout) as Array<{ Type?: string; Destination?: string }>;
			const normalized = targetPath.replace(/\/+$/, "");
			return mounts.some((m) => {
				if (m.Type !== "bind" || !m.Destination) return false;
				const dest = m.Destination.replace(/\/+$/, "");
				return normalized === dest || normalized.startsWith(`${dest}/`);
			});
		} catch {
			return true;
		}
	}

	async exec(
		name: string,
		command: string,
		cwd: string,
		options: SandboxExecOptions,
	): Promise<{ exitCode: number | null }> {
		const env = Object.entries(options.env ?? {}).flatMap(([key, value]) => [
			"-e",
			`${key}=${value}`,
		]);
		const proc = Bun.spawn(
			[
				resolveDockerBinary() ?? "docker",
				"exec",
				"-i",
				"--workdir",
				cwd,
				"--user",
				await this.userFor(name),
				...env,
				name,
				"bash",
				"-lc",
				command,
			],
			{ stdout: "pipe", stderr: "pipe", env: dockerSpawnEnv() },
		);
		let killed = false;
		const kill = () => {
			if (killed) return;
			killed = true;
			proc.kill();
		};
		const timer = options.timeout && options.timeout > 0 ? setTimeout(kill, options.timeout) : null;
		options.signal?.addEventListener("abort", kill, { once: true });
		try {
			const [, , exitCode] = await Promise.all([
				pump(proc.stdout, options.onData),
				pump(proc.stderr, options.onData),
				proc.exited,
			]);
			return { exitCode: killed ? null : exitCode };
		} finally {
			if (timer) clearTimeout(timer);
			options.signal?.removeEventListener("abort", kill);
		}
	}

	async spawn(
		name: string,
		command: readonly string[],
		cwd: string,
		options: { env?: Record<string, string>; signal?: AbortSignal },
	): Promise<SandboxProcess> {
		const env = Object.entries(options.env ?? {}).flatMap(([key, value]) => [
			"-e",
			`${key}=${value}`,
		]);
		const proc = Bun.spawn(
			[
				resolveDockerBinary() ?? "docker",
				"exec",
				"-i",
				"--workdir",
				cwd,
				"--user",
				await this.userFor(name),
				...env,
				name,
				...command,
			],
			{ stdin: "pipe", stdout: "pipe", stderr: "pipe", env: dockerSpawnEnv() },
		);
		options.signal?.addEventListener("abort", () => proc.kill(), { once: true });
		return {
			write: (data) => proc.stdin.write(data),
			end: () => proc.stdin.end(),
			stdout: proc.stdout,
			stderr: proc.stderr,
			exited: proc.exited,
			kill: () => proc.kill(),
		};
	}

	async createTcpBridge(spec: {
		name: string;
		environmentId: string;
		networkName: string;
		targetName: string;
		targetPort: number;
		image: string;
	}): Promise<number> {
		const existing = await command([
			"docker",
			"inspect",
			"--format",
			"{{.State.Running}}",
			spec.name,
		]);
		if (existing.ok && existing.stdout.trim() === "true") {
			const current = await command(["docker", "port", spec.name, "9000"]);
			const reused = /:(\d+)\s*$/.exec(current.stdout.split("\n")[0] ?? "");
			if (current.ok && reused?.[1]) return Number(reused[1]);
		}
		await command(["docker", "rm", "-f", spec.name], 30_000);
		const created = await command(
			[
				"docker",
				"run",
				"-d",
				"--name",
				spec.name,
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				`thinkrail.environment=${spec.environmentId}`,
				"--label",
				"thinkrail.kind=tcp",
				"--network",
				"bridge",
				"--publish",
				"127.0.0.1:0:9000",
				"--cap-drop=ALL",
				"--security-opt",
				"no-new-privileges",
				"--read-only",
				"--pids-limit",
				"64",
				"--memory",
				"128m",
				"--cpus",
				"0.25",
				"--env",
				`SANDBOX_TCP_TARGET=${spec.targetName}`,
				"--env",
				`SANDBOX_TCP_TARGET_PORT=${spec.targetPort}`,
				spec.image,
			],
			60_000,
		);
		if (!created.ok) throw new Error(created.stderr || "Could not create the sandbox TCP bridge.");
		const attached = await command(["docker", "network", "connect", spec.networkName, spec.name]);
		if (!attached.ok && !attached.stderr.includes("already exists")) {
			await command(["docker", "rm", "-f", spec.name], 30_000);
			throw new Error(attached.stderr || "Could not attach the sandbox TCP bridge.");
		}
		const port = await command(["docker", "port", spec.name, "9000"]);
		const match = /:(\d+)\s*$/.exec(port.stdout.split("\n")[0] ?? "");
		if (!port.ok || !match?.[1]) {
			await command(["docker", "rm", "-f", spec.name], 30_000);
			throw new Error("Could not read the sandbox TCP bridge port.");
		}
		return Number(match[1]);
	}

	async removeTcpBridge(name: string): Promise<void> {
		await command(["docker", "rm", "-f", name], 30_000);
	}

	async createBrowser(spec: {
		name: string;
		environmentId: string;
		networkName: string;
		image: string;
		appName: string;
		proxyName?: string;
		memoryMb: number;
		cpus: number;
		pids: number;
	}): Promise<void> {
		const existing = await command([
			"docker",
			"inspect",
			"--format",
			"{{.State.Running}}",
			spec.name,
		]);
		if (existing.ok) {
			if (existing.stdout.trim() === "true") return;
			await command(["docker", "start", spec.name], 30_000);
			const started = await command([
				"docker",
				"inspect",
				"--format",
				"{{.State.Running}}",
				spec.name,
			]);
			if (started.ok && started.stdout.trim() === "true") return;
		}
		await command(["docker", "rm", "-f", spec.name], 30_000);
		const created = await command(
			[
				"docker",
				"run",
				"-d",
				"--name",
				spec.name,
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				`thinkrail.environment=${spec.environmentId}`,
				"--label",
				"thinkrail.kind=browser",
				"--network",
				spec.networkName,
				"--read-only",
				"--cap-drop=ALL",
				"--security-opt",
				"no-new-privileges",
				"--tmpfs",
				"/tmp:rw,noexec,nosuid,size=1024m",
				"--tmpfs",
				"/dev/shm:rw,noexec,nosuid,size=256m",
				"--tmpfs",
				"/home/browser:rw,noexec,nosuid,size=256m",
				"--pids-limit",
				String(spec.pids),
				"--memory",
				`${spec.memoryMb}m`,
				"--cpus",
				String(spec.cpus),
				"--env",
				"HOME=/tmp",
				...(spec.proxyName
					? [
							"--env",
							`HTTP_PROXY=http://${spec.proxyName}:8080`,
							"--env",
							`HTTPS_PROXY=http://${spec.proxyName}:8080`,
							"--env",
							`NO_PROXY=${spec.appName},localhost,127.0.0.1`,
						]
					: []),
				spec.image,
				...(spec.proxyName
					? [
							`--proxy-server=http://${spec.proxyName}:8080`,
							`--proxy-bypass-list=localhost;127.0.0.1;${spec.appName}`,
						]
					: []),
				"about:blank",
			],
			60_000,
		);
		if (!created.ok) throw new Error(created.stderr || "Could not create the sandbox browser.");
	}

	async removeBrowser(name: string): Promise<void> {
		await command(["docker", "rm", "-f", name], 30_000);
	}

	async removeBrowsers(environmentId: string): Promise<void> {
		const listed = await command([
			"docker",
			"ps",
			"-aq",
			"--filter",
			`label=thinkrail.environment=${environmentId}`,
			"--filter",
			"label=thinkrail.kind=browser",
		]);
		const ids = listed.stdout.split("\n").filter(Boolean);
		if (ids.length > 0) await command(["docker", "rm", "-f", ...ids], 30_000);
	}

	async removeTcpBridges(environmentId: string): Promise<void> {
		const listed = await command([
			"docker",
			"ps",
			"-aq",
			"--filter",
			`label=thinkrail.environment=${environmentId}`,
			"--filter",
			"label=thinkrail.kind=tcp",
		]);
		const ids = listed.stdout.split("\n").filter(Boolean);
		if (ids.length > 0) await command(["docker", "rm", "-f", ...ids], 30_000);
	}

	async createServiceLink(spec: {
		bridgeName: string;
		linkId: string;
		sourceEnvironmentId: string;
		sourceNetworkName: string;
		targetEnvironmentId: string;
		targetNetworkName: string;
		targetContainerName: string;
		targetPort: number;
		listenPort: number;
		aliasHost: string;
		image: string;
	}): Promise<void> {
		await this.ensureImage(spec.image);
		await command(["docker", "rm", "-f", spec.bridgeName], 30_000);
		const created = await command(
			[
				"docker",
				"run",
				"-d",
				"--name",
				spec.bridgeName,
				"--label",
				"thinkrail.sandbox=1",
				"--label",
				"thinkrail.kind=service-link",
				"--label",
				`thinkrail.link=${spec.linkId}`,
				"--label",
				`thinkrail.environment=${spec.sourceEnvironmentId}`,
				"--label",
				`thinkrail.target-environment=${spec.targetEnvironmentId}`,
				"--network",
				spec.targetNetworkName,
				"--user",
				"1000:1000",
				"--cap-drop=ALL",
				"--security-opt",
				"no-new-privileges",
				"--read-only",
				"--pids-limit",
				"64",
				"--memory",
				"128m",
				"--env",
				`SANDBOX_TCP_TARGET=${spec.targetContainerName}`,
				"--env",
				`SANDBOX_TCP_TARGET_PORT=${spec.targetPort}`,
				"--env",
				`SANDBOX_TCP_LISTEN_PORT=${spec.listenPort}`,
				spec.image,
			],
			60_000,
		);
		if (!created.ok) {
			throw new Error(created.stderr || "Could not create the sandbox service link bridge.");
		}
		const attached = await command([
			"docker",
			"network",
			"connect",
			"--alias",
			spec.aliasHost,
			spec.sourceNetworkName,
			spec.bridgeName,
		]);
		if (!attached.ok && !attached.stderr.includes("already exists")) {
			await command(["docker", "rm", "-f", spec.bridgeName], 30_000).catch(() => {});
			throw new Error(
				attached.stderr || "Could not attach the service link bridge to the source network.",
			);
		}
	}

	async removeServiceLink(bridgeName: string): Promise<void> {
		await command(["docker", "rm", "-f", bridgeName], 30_000);
	}

	async logs(name: string, tail: number): Promise<string[]> {
		const result = await command(["docker", "logs", "--tail", String(tail), name], 30_000);
		if (!result.ok) return [];
		return `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.length > 0);
	}

	async ingressPort(name: string): Promise<number | null> {
		for (let attempt = 0; attempt < 100; attempt += 1) {
			const result = await command(["docker", "port", name, "8080"]);
			if (result.ok && result.stdout) {
				const port = Number(result.stdout.split("\n")[0]?.split(":").at(-1));
				if (Number.isInteger(port) && port > 0) return port;
			}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		return null;
	}

	async usage(name: string, environmentId: string, workspaceIds: string[]): Promise<SandboxUsage> {
		const [result, table] = await Promise.all([
			command(
				[
					"docker",
					"stats",
					"--no-stream",
					"--format",
					"{{.MemUsage}}|{{.CPUPerc}}|{{.PIDs}}|{{.NetIO}}|{{.BlockIO}}",
					name,
				],
				5_000,
			),
			command(
				[
					"docker",
					"exec",
					"--user",
					await this.userFor(name),
					name,
					"ps",
					"-eo",
					"pid=,ppid=,rss=,pcpu=,etime=,comm=,args=",
				],
				5_000,
			),
		]);
		if (!result.ok) throw new Error(result.stderr || "Could not read sandbox usage.");
		const [memory = "0B / 0B", cpu = "0%", pids = "0", net = "0B / 0B", block = "0B / 0B"] =
			result.stdout.split("|");
		const [memoryBytes, memoryLimitBytes] = parsePair(memory);
		const [networkRxBytes, networkTxBytes] = parsePair(net);
		const [blockReadBytes, blockWriteBytes] = parsePair(block);
		return {
			environmentId,
			workspaceIds,
			state: "running",
			cgroup: {
				memoryBytes,
				memoryLimitBytes,
				cpuPercent: Number.parseFloat(cpu) || 0,
				pids: Number.parseInt(pids, 10) || 0,
				blockReadBytes,
				blockWriteBytes,
				networkRxBytes,
				networkTxBytes,
			},
			runtimeOverheadBytes: 0,
			processes: table.ok ? parseContainerProcesses(table.stdout, workspaceIds) : [],
		};
	}

	async diskUsage(name: string): Promise<number> {
		const result = await command(
			["docker", "exec", "--user", await this.userFor(name), name, "du", "-sb", "/home/sandbox"],
			10_000,
		);
		if (!result.ok) return 0;
		const bytes = Number.parseInt(result.stdout.split(/\s+/, 1)[0] ?? "0", 10);
		return Number.isFinite(bytes) ? bytes : 0;
	}
}

export const __testing = { command, parseContainerProcesses, parseSize, parsePair };
