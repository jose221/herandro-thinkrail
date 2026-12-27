/**
 * Optional per-project sandbox. It is an execution environment, not a
 * workspace: one environment can host every worktree of a project.
 */
export type SandboxMode = "off" | "project" | "stack" | "workspace";

export type SandboxState = "stopped" | "starting" | "running" | "idle" | "stopping" | "error";

export type SandboxEngineKind = "docker" | "podman";

export interface SandboxResources {
	cpus: number;
	memoryMb: number;
	pids: number;
	diskMb: number;
}

export type SandboxNetworkMode = "none" | "allowlist" | "full";

export type SandboxAllowScope = "temporary" | "project" | "global";

export interface SandboxNetworkPolicy {
	mode: SandboxNetworkMode;
	allow: string[];
	/**
	 * Optional explicit private/VPN CIDR ranges (RFC1918, CGNAT/Tailscale 100.64.0.0/10, IPv6 ULA).
	 * Loopback and link-local/metadata addresses remain forbidden even when configured.
	 */
	privateCidrs?: string[];
	allowHost: boolean;
	allowLan: boolean;
	phases?: {
		install?: "none" | "allowlist";
		run?: "none" | "allowlist";
		services?: "allowlist" | "full";
	};
}

export interface SandboxSettings {
	enabled: boolean;
	engine: SandboxEngineKind;
	defaultMode: SandboxMode;
	idleTimeoutMinutes: number;
	maxRuntimeMinutes: number;
	maxEnvironments: number;
	diskQuotaGb: number;
	defaultResources: SandboxResources;
	network: SandboxNetworkPolicy;
	stopVmWhenIdle: boolean;
}

export interface ProjectSandboxPolicy {
	mode: SandboxMode;
	stackId?: string;
	idleTimeoutMinutes?: number;
	resources?: Partial<SandboxResources>;
	network?: Partial<SandboxNetworkPolicy>;
}

export interface WorkspaceSandboxOverride {
	mode?: SandboxMode;
	stackId?: string;
	ephemeral?: boolean;
}

export interface SandboxEnvironment {
	id: string;
	name: string;
	mode: Exclude<SandboxMode, "off">;
	projectIds: string[];
	workspaceIds: string[];
	image: string;
	state: SandboxState;
	resources: SandboxResources;
	network: SandboxNetworkPolicy;
	/** Hosts approved only until this environment stops or is recreated. */
	temporaryAllow?: string[];
	createdAt: number;
	lastUsedAt: number;
	/** Host loopback port of the per-environment ingress proxy, when running. */
	ingressPort?: number;
	lastError?: string;
}

export type SandboxEnginePlatform = "darwin" | "win32" | "linux";

export type SandboxEngineInstallState = "ready" | "daemon-stopped" | "missing";

export interface SandboxEngineStatus {
	kind: SandboxEngineKind;
	available: boolean;
	version?: string;
	detail?: string;
	platform?: SandboxEnginePlatform;
	binaryPath?: string;
	state?: SandboxEngineInstallState;
	installCommand?: string;
	installMethodLabel?: string;
	canInstall?: boolean;
	canStartDaemon?: boolean;
	downloadUrl?: string;
}

/**
 * Unidirectional TCP service link between two sandbox environments.
 * Exposes only `targetPort` from `targetEnvironmentId` inside `sourceEnvironmentId`'s
 * network at `<alias>.sandbox.internal:<listenPort>`.
 */
export interface SandboxServiceLink {
	id: string;
	sourceEnvironmentId: string;
	targetEnvironmentId: string;
	targetPort: number;
	alias: string;
	listenPort: number;
	createdAt: number;
}

export interface SandboxStatus {
	settings: SandboxSettings;
	engine: SandboxEngineStatus;
	environments: SandboxEnvironment[];
	links?: SandboxServiceLink[];
}

export interface SandboxEngineActionResult {
	ok: boolean;
	status: SandboxStatus;
	output: string;
}

/** Egress requests the environment's allowlist proxy refused, newest last. */
export interface SandboxDenials {
	environmentId: string;
	lines: string[];
}

export interface SandboxUsage {
	environmentId: string;
	/** Environment name for display; the manager fills it in. */
	name?: string;
	workspaceIds: string[];
	state: SandboxState;
	cgroup: {
		memoryBytes: number;
		memoryLimitBytes: number;
		cpuPercent: number;
		pids: number;
		blockReadBytes: number;
		blockWriteBytes: number;
		networkRxBytes: number;
		networkTxBytes: number;
	};
	runtimeOverheadBytes: number;
	processes: Array<{
		pid: number;
		name: string;
		workspaceId?: string;
		kind: "agent" | "terminal" | "dev-server" | "lsp" | "mcp" | "android" | "other";
		rssBytes: number;
		cpuPercent: number;
	}>;
}

export const DEFAULT_SANDBOX_RESOURCES: SandboxResources = {
	cpus: 2,
	memoryMb: 2048,
	pids: 512,
	diskMb: 10_240,
};

export const DEFAULT_SANDBOX_ALLOW: readonly string[] = [
	"registry.npmjs.org",
	"registry.yarnpkg.com",
	"github.com",
	"api.github.com",
	"codeload.github.com",
	"objects.githubusercontent.com",
	"pypi.org",
	"files.pythonhosted.org",
	"proxy.golang.org",
	"sum.golang.org",
	"crates.io",
	"static.crates.io",
	"accounts.google.com",
	"oauth2.googleapis.com",
	"www.googleapis.com",
];

export const DEFAULT_SANDBOX_NETWORK: SandboxNetworkPolicy = {
	mode: "allowlist",
	allow: [...DEFAULT_SANDBOX_ALLOW],
	privateCidrs: [],
	allowHost: false,
	allowLan: false,
	phases: { install: "allowlist", run: "allowlist", services: "allowlist" },
};

export const SANDBOX_MAX_ENVIRONMENTS = { min: 1, max: 32, default: 4 } as const;

export interface SandboxPruneResult {
	orphansRemoved: number;
	imagesRemoved: number;
	imagesReclaimed: string;
	buildCacheReclaimed: string;
	status: SandboxStatus;
}

export const DEFAULT_SANDBOX_SETTINGS: SandboxSettings = {
	enabled: false,
	engine: "docker",
	defaultMode: "project",
	idleTimeoutMinutes: 15,
	maxRuntimeMinutes: 480,
	maxEnvironments: SANDBOX_MAX_ENVIRONMENTS.default,
	diskQuotaGb: 40,
	defaultResources: DEFAULT_SANDBOX_RESOURCES,
	network: DEFAULT_SANDBOX_NETWORK,
	stopVmWhenIdle: true,
};
