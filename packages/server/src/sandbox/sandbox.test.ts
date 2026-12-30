import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DEFAULT_SANDBOX_SETTINGS,
	type SandboxEngineStatus,
	type SandboxState,
	type SandboxUsage,
} from "@thinkrail/contracts";
import { SandboxBashOperations } from "./bash";
import {
	__testing as __sandboxEngineTesting,
	type SandboxContainerSpec,
	type SandboxEngine,
} from "./engine";
import { __testing as __sandboxGitTesting } from "./git";
import {
	extractDeniedHosts,
	hostMatchesAllowlist,
	normalizeSandboxHost,
	normalizeSandboxLinkAlias,
	normalizeSandboxPrivateCidr,
	SandboxManager,
	type SandboxTarget,
} from "./manager";
import { SANDBOX_NAME_MAX_LENGTH, sandboxProjectSlug, sandboxResourceNames } from "./names";
import { sandboxEnv, sandboxInspectorUrl } from "./run";
import { SandboxStore } from "./store";

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

class FakeEngine implements SandboxEngine {
	readonly kind = "docker" as const;
	created: SandboxContainerSpec[] = [];
	execCalls: Array<{ command: string; cwd: string; env?: Record<string, string> }> = [];
	started: string[] = [];
	stopped: string[] = [];
	removed: string[] = [];
	usageCalls: string[] = [];
	logCalls: string[] = [];
	logLines: string[] = [];
	orphanIds: string[] = [];
	diskBytes = 0;
	running = false;
	failImage = false;
	failUsage = false;
	startError: string | null = null;
	mountedPaths: string[] | null = null;
	runAs = "1000:1000";
	proxyUpdates: Array<{
		environmentId: string;
		allowlist: readonly string[];
		proxyConfigDir?: string;
	}> = [];

	async status(): Promise<SandboxEngineStatus> {
		return { kind: this.kind, available: true, version: "test" };
	}
	async ensureImage() {
		if (this.failImage) throw new Error("missing image");
	}
	async create(spec: SandboxContainerSpec) {
		this.created.push(spec);
		this.running = true;
		this.mountedPaths = [spec.mountPath, ...(spec.extraMountPaths ?? [])];
		return { ingressPort: 49152 };
	}
	async start(name: string) {
		this.started.push(name);
		if (this.startError) {
			const msg = this.startError;
			this.startError = null;
			throw new Error(msg);
		}
		this.running = true;
	}
	async hasMount(_name: string, targetPath: string): Promise<boolean> {
		if (!this.mountedPaths) return true;
		const normalized = targetPath.replace(/\/+$/, "");
		return this.mountedPaths.some((p) => {
			const dest = p.replace(/\/+$/, "");
			return normalized === dest || normalized.startsWith(`${dest}/`);
		});
	}
	async stop(name: string) {
		this.stopped.push(name);
		this.running = false;
	}
	async remove(name: string) {
		this.removed.push(name);
		this.running = false;
	}
	async orphans() {
		return this.orphanIds;
	}
	async inspect(): Promise<{ running: boolean; state: SandboxState; detail?: string }> {
		return {
			running: this.running,
			state: this.running ? "running" : "stopped",
		};
	}
	async user() {
		return this.runAs;
	}
	async ingressPort(): Promise<number | null> {
		return 49152;
	}

	async exec(
		_name: string,
		command: string,
		cwd: string,
		options: { onData: (data: Buffer) => void; env?: Record<string, string> },
	): Promise<{ exitCode: number | null }> {
		this.execCalls.push({ command, cwd, ...(options.env ? { env: options.env } : {}) });
		options.onData(Buffer.from(command));
		return { exitCode: 0 };
	}
	async diskUsage() {
		return this.diskBytes;
	}
	async logs(name: string) {
		this.logCalls.push(name);
		return this.logLines;
	}
	async updateProxyAllowlist(spec: {
		environmentId: string;
		proxyName: string;
		proxyImage: string;
		networkName: string;
		allowlist: readonly string[];
		proxyConfigDir?: string;
	}) {
		this.proxyUpdates.push({
			environmentId: spec.environmentId,
			allowlist: [...spec.allowlist],
			...(spec.proxyConfigDir ? { proxyConfigDir: spec.proxyConfigDir } : {}),
		});
	}
	readonly createdLinks: Array<{ aliasHost: string; targetPort: number; listenPort: number }> = [];
	readonly removedLinks: string[] = [];
	async createTcpBridge() {
		return 49200;
	}
	async removeTcpBridge() {}
	async removeTcpBridges() {}
	async createServiceLink(spec: { aliasHost: string; targetPort: number; listenPort: number }) {
		this.createdLinks.push({
			aliasHost: spec.aliasHost,
			targetPort: spec.targetPort,
			listenPort: spec.listenPort,
		});
	}
	async removeServiceLink(bridgeName: string) {
		this.removedLinks.push(bridgeName);
	}
	async createBrowser() {}
	async removeBrowser() {}
	async removeBrowsers() {}
	async spawn() {
		const empty = () =>
			new ReadableStream<Uint8Array>({ start: (controller) => controller.close() });
		return {
			write: () => {},
			end: () => {},
			stdout: empty(),
			stderr: empty(),
			exited: Promise.resolve(0),
			kill: () => {},
		};
	}
	async usage(name: string, environmentId: string, workspaceIds: string[]): Promise<SandboxUsage> {
		this.usageCalls.push(name);
		if (this.failUsage) throw new Error("container is not running");
		return {
			environmentId,
			workspaceIds,
			state: "running",
			cgroup: {
				memoryBytes: 1024,
				memoryLimitBytes: 2048,
				cpuPercent: 1,
				pids: 2,
				blockReadBytes: 0,
				blockWriteBytes: 0,
				networkRxBytes: 0,
				networkTxBytes: 0,
			},
			runtimeOverheadBytes: 0,
			processes: [],
		};
	}
}

function fixture(now: () => number = () => 100) {
	const dir = mkdtempSync(join(tmpdir(), "tr-sandbox-"));
	dirs.push(dir);
	const store = new SandboxStore(join(dir, "sandbox.json"));
	const engine = new FakeEngine();
	const manager = new SandboxManager({
		engine,
		store,
		id: () => "env-1",
		now,
	});
	const target: SandboxTarget = {
		workspaceId: "ws-1",
		projectId: "p-1",
		projectName: "Project",
		worktreePath: "/projects/app/workspace-1",
		projectPath: "/projects/app",
		kind: "managed",
	};
	return { dir, store, engine, manager, target };
}

test("disabled sandbox never calls the engine", async () => {
	const { manager, engine, target } = fixture();
	expect(await manager.ensureEnvironment(target)).toBeNull();
	expect(engine.created).toHaveLength(0);
});

test("project mode creates one container, mounts the worktree root and .git read-only", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	expect(environment?.state).toBe("running");
	expect(environment?.mode).toBe("project");
	expect(engine.created).toHaveLength(1);
	const spec = engine.created[0];
	if (!spec) throw new Error("expected a container spec");
	expect(spec.mountPath).toBe("/projects/app");
	expect(spec.gitDir).toBe("/projects/app/.git");
	expect(spec.worktreePath).toBe("/projects/app/workspace-1");
	expect(spec.resources.cpus).toBe(DEFAULT_SANDBOX_SETTINGS.defaultResources.cpus);
	expect(spec.networkMode).toBe("allowlist");
	expect(spec.proxyName).toBe("tr-sandbox-proxy-env-1-project");
	expect(spec.allowlist).toContain("registry.npmjs.org");
});

test("ensure is idempotent and attaches a second worktree of the same project", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const first = await manager.ensureEnvironment(target);
	const second = await manager.ensureEnvironment({ ...target, workspaceId: "ws-2" });
	expect(second?.id).toBe(first?.id);
	expect(second?.workspaceIds).toEqual(["ws-1", "ws-2"]);
	expect(engine.created).toHaveLength(1);
	expect(engine.started.length).toBeLessThanOrEqual(1);
});

test("workspace mode uses its own environment and mounts only the worktree", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true, defaultMode: "workspace" });
	const environment = await manager.ensureEnvironment(target);
	expect(environment?.mode).toBe("workspace");
	expect(engine.created[0]?.mountPath).toBe("/projects/app/workspace-1");
});

test("stop and remove reach the engine and update the store", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	await manager.stop(environment.id);
	expect(engine.stopped).toEqual(["tr-sandbox-env-1-project"]);
	expect(store.environments()[0]?.state).toBe("stopped");
	await manager.remove(environment.id);
	expect(engine.removed).toEqual(["tr-sandbox-env-1-project"]);
	expect(store.environments()).toHaveLength(0);
});

test("orphan pruning removes unknown environments and leaves known ones", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	engine.orphanIds = [environment.id, "gone"];
	expect(await manager.pruneOrphans()).toEqual(["gone"]);
	expect(engine.removed).toEqual(["tr-sandbox-gone"]);
	engine.orphanIds = ["another"];
	store.updateSettings({ enabled: false });
	expect(await manager.pruneOrphans()).toEqual([]);
	expect(engine.removed).toEqual(["tr-sandbox-gone"]);
});

test("a missing image becomes a visible error and does not fall back", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	engine.failImage = true;
	await expect(manager.ensureEnvironment(target)).rejects.toThrow("missing image");
	expect(store.environments()[0]?.state).toBe("error");
	expect(store.environments()[0]?.lastError).toContain("missing image");
});

test("the environment limit is enforced", async () => {
	const { store, manager, target } = fixture();
	store.updateSettings({ enabled: true, maxEnvironments: 1 });
	await manager.ensureEnvironment(target);
	await expect(
		manager.ensureEnvironment({
			...target,
			workspaceId: "ws-2",
			projectId: "p-2",
			projectName: "Other",
			worktreePath: "/other/workspace-1",
			projectPath: "/other",
		}),
	).rejects.toThrow("Sandbox limit reached");

	// Raising maxEnvironments via updateSettings unblocks creating another sandbox
	expect(() => manager.updateSettings({ maxEnvironments: 0 })).toThrow("maxEnvironments");
	expect(() => manager.updateSettings({ maxEnvironments: 99 })).toThrow("maxEnvironments");
	manager.updateSettings({ maxEnvironments: 2 });
	const second = await manager.ensureEnvironment({
		...target,
		workspaceId: "ws-2",
		projectId: "p-2",
		projectName: "Other",
		worktreePath: "/other/workspace-1",
		projectPath: "/other",
	});
	expect(second).not.toBeNull();
});

test("status reports engine availability and environment state", async () => {
	const { store, manager, target } = fixture();
	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	const status = await manager.status();
	expect(status.engine).toEqual({ kind: "docker", available: true, version: "test" });
	expect(status.environments.find((entry) => entry.id === environment.id)?.state).toBe("running");
});

test("the container user is read from the engine for old environments", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	engine.runAs = "1000:1000";
	expect(await manager.user(environment.id)).toBe("1000:1000");
});

test("usage is delegated to the engine", async () => {
	const { store, manager, target } = fixture();
	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	const usage = await manager.usage(environment.id);
	expect(usage.environmentId).toBe(environment.id);
	expect(usage.name).toBe("Project");
	expect(usage.cgroup.memoryBytes).toBe(1024);
});

test("denials returns only proxy DENY lines from a running environment", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	engine.logLines = [
		"sandbox proxy listening on :8080; 4 allowlist entries",
		"DENY CONNECT evil.example:443",
		"DENY GET tracker.example",
	];
	expect(await manager.denials(environment.id, 1)).toEqual({
		environmentId: environment.id,
		lines: ["DENY GET tracker.example"],
	});
	expect(engine.logCalls).toEqual(["tr-sandbox-proxy-env-1-project"]);
	await manager.stop(environment.id);
	expect((await manager.denials(environment.id)).lines).toEqual([]);
});

test("container ps rows become attributed sandbox processes", () => {
	const processes = __sandboxEngineTesting.parseContainerProcesses(
		[
			"      1       0    4096   0.0  00:10 sleep            sleep infinity",
			"     42       1   51200  12.5  00:09 node             node /app/mcp-server.js",
			"     43       1    8192   0.0  00:09 bash             bash -lc npm run dev",
			"     44       1    1024   0.0  00:00 ps               ps -eo pid=,ppid=,rss=,pcpu=,etime=,comm=,args=",
		].join("\n"),
		["ws-1"],
	);
	expect(processes).toHaveLength(3);
	expect(processes[0]).toMatchObject({
		pid: 42,
		name: "node",
		kind: "mcp",
		workspaceId: "ws-1",
		rssBytes: 50 * 1024 * 1024,
	});
	expect(processes[1]).toMatchObject({ pid: 43, name: "bash", kind: "terminal" });
	expect(processes[2]).toMatchObject({ pid: 1, name: "sleep", kind: "other" });
});

test("idle reaping stops an environment after its timeout", async () => {
	let now = 100;
	const { store, engine, manager, target } = fixture(() => now);
	store.updateSettings({
		enabled: true,
		idleTimeoutMinutes: 15,
		maxRuntimeMinutes: 0,
		stopVmWhenIdle: true,
	});
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	now += 14 * 60_000;
	expect(await manager.reap()).toEqual([]);
	now += 2 * 60_000;
	expect(await manager.reap()).toEqual([environment.id]);
	expect(engine.stopped).toEqual([`tr-sandbox-${environment.id}-project`]);
	expect(store.environments()[0]?.state).toBe("stopped");
});

test("reaping stops an environment past its disk limit", async () => {
	const { store, engine, manager, target } = fixture();
	store.updateSettings({ enabled: true, idleTimeoutMinutes: 0, maxRuntimeMinutes: 0 });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	engine.diskBytes = (environment.resources.diskMb + 1) * 1024 * 1024;
	expect(await manager.reap()).toEqual([environment.id]);
	expect(store.environments()[0]?.state).toBe("stopped");
	expect(store.environments()[0]?.lastError).toContain("disk limit");
});

test("touch keeps an environment alive and max runtime still stops it", async () => {
	let now = 100;
	const { store, manager, target } = fixture(() => now);
	store.updateSettings({
		enabled: true,
		idleTimeoutMinutes: 60,
		maxRuntimeMinutes: 30,
		stopVmWhenIdle: true,
	});
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	now += 16 * 60_000;
	manager.touch(environment.id);
	expect(await manager.reap()).toEqual([]);
	now += 15 * 60_000;
	expect(await manager.reap()).toEqual([environment.id]);
});

test("usage snapshots only cover running environments in scope", async () => {
	const { store, manager, engine, target } = fixture();
	expect(await manager.usages("ws-1")).toEqual([]);
	expect(engine.usageCalls).toEqual([]);

	store.updateSettings({ enabled: true });
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected an environment");
	const usage = await manager.usages("ws-1");
	expect(usage).toHaveLength(1);
	expect(usage[0]).toMatchObject({ environmentId: environment.id, name: "Project" });
	expect(await manager.usages("ws-2")).toEqual([]);

	await manager.stop(environment.id);
	expect(await manager.usages("ws-1")).toEqual([]);
});

test("usage snapshots skip environments whose container is gone", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	await manager.ensureEnvironment(target);
	engine.failUsage = true;
	expect(await manager.usages("ws-1")).toEqual([]);
});

test("sandbox child environments keep only safe variables", () => {
	const env = sandboxEnv(
		{ PATH: "/host/bin", HOME: "/Users/jane", LANG: "es_MX.UTF-8", OPENAI_API_KEY: "secret" },
		{ DEBUG: "1" },
	);
	expect(env).toMatchObject({
		HOME: "/home/sandbox",
		LANG: "es_MX.UTF-8",
		DEBUG: "1",
		CHROME_BIN: "/usr/bin/chromium",
		PUPPETEER_EXECUTABLE_PATH: "/usr/bin/chromium",
	});
	expect(env.PATH).toContain("/home/sandbox/.bun/bin");
	expect(env.PATH).toContain("/usr/bin");
	expect(env.GOPATH).toBe("/home/sandbox/go");
	expect(env.OPENAI_API_KEY).toBeUndefined();
});

test("inspector URLs use the environment ingress", () => {
	expect(sandboxInspectorUrl("ws://127.0.0.1:9229/abc-def", 50000)).toBe(
		"ws://p9229.localhost:50000/abc-def",
	);
	expect(sandboxInspectorUrl("ws://127.0.0.1:9333", 50000)).toBe("ws://p9333.localhost:50000/");
});

test("the git broker parses simple commands and refuses host-only options", () => {
	expect(__sandboxGitTesting.parseGitCommand("git status --short")).toEqual(["status", "--short"]);
	expect(__sandboxGitTesting.parseGitCommand("git commit -m 'from the sandbox'")).toEqual([
		"commit",
		"-m",
		"from the sandbox",
	]);
	expect(__sandboxGitTesting.parseGitCommand("git log --grep=$HOME")).toBeNull();
	expect(__sandboxGitTesting.parseGitCommand("cd repo && git status")).toBeNull();
	expect(__sandboxGitTesting.parseGitCommand("npm test")).toBeNull();
	expect(
		__sandboxGitTesting.gitBrokerRefusal(["config", "user.name", "x"], "/repo", "/repo"),
	).toContain("not allowed");
	expect(
		__sandboxGitTesting.gitBrokerRefusal(["commit", "-c", "core.hooksPath=x"], "/repo", "/repo"),
	).toContain("host-only");
	expect(
		__sandboxGitTesting.gitBrokerRefusal(["diff", "--no-index", "/etc/passwd"], "/repo", "/repo"),
	).toContain("host-only");
	expect(
		__sandboxGitTesting.gitBrokerRefusal(["push", "origin", "main"], "/outside", "/repo"),
	).toContain("escapes");
	expect(
		__sandboxGitTesting.gitBrokerRefusal(["-C", "/outside", "pull"], "/repo", "/repo"),
	).toContain("escapes");
	expect(
		__sandboxGitTesting.gitBrokerRefusal(["-C", "sub", "status"], "/repo", "/repo"),
	).toBeNull();
});

test("sandbox bash routes commands into the environment and filters env", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const ops = new SandboxBashOperations(manager, target, "project");
	const chunks: Buffer[] = [];
	const result = await ops.exec("npm test", target.worktreePath, {
		onData: (data) => chunks.push(data),
		env: { PATH: "/host/bin", TERM: "xterm", SECRET_TOKEN: "nope" },
		timeout: 1000,
	});
	expect(result.exitCode).toBe(0);
	expect(Buffer.concat(chunks).toString()).toBe("npm test");
	expect(engine.execCalls[0]?.cwd).toBe(target.worktreePath);
	expect(engine.execCalls[0]?.env).toEqual({ HOME: "/home/sandbox", TERM: "xterm" });
});

test("sandbox bash refuses a cwd outside the mounted workspace", async () => {
	const { store, manager, target } = fixture();
	store.updateSettings({ enabled: true });
	const ops = new SandboxBashOperations(manager, target, "workspace");
	await expect(
		ops.exec("cat /etc/passwd", "/projects/app/workspace-2", { onData: () => {} }),
	).rejects.toThrow("escapes the workspace");
});

test("start and ensureEnvironment auto-start a stopped Docker daemon when available", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tr-sandbox-"));
	dirs.push(dir);
	const store = new SandboxStore(join(dir, "sandbox.json"));
	store.updateSettings({ enabled: true });

	let daemonStarted = false;
	const engine = new FakeEngine();
	engine.status = async () =>
		daemonStarted
			? { kind: "docker", available: true, version: "29.0.0", state: "ready" }
			: {
					kind: "docker",
					available: false,
					state: "daemon-stopped",
					canStartDaemon: true,
					detail: "Docker daemon stopped",
				};

	let startCalls = 0;
	const manager = new SandboxManager({
		engine,
		store,
		id: () => "env-wake",
		startDaemon: async () => {
			startCalls += 1;
			daemonStarted = true;
			return { ok: true, output: "started" };
		},
	});

	const env = await manager.ensureEnvironment({
		workspaceId: "ws-1",
		projectId: "p-1",
		projectName: "Project",
		worktreePath: "/projects/app/workspace-1",
		projectPath: "/projects/app",
		kind: "managed",
	});
	expect(startCalls).toBe(1);
	expect(env?.state).toBe("running");
});

test("start and ensureEnvironment recreate the container when the previous container no longer exists", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });

	const first = await manager.ensureEnvironment(target);
	if (!first) throw new Error("expected first environment");
	expect(engine.created).toHaveLength(1);

	const origInspect = engine.inspect.bind(engine);
	let missing = true;
	engine.inspect = async () =>
		missing
			? { running: false, state: "error" as const, detail: "No such container" }
			: origInspect();

	const origCreate = engine.create.bind(engine);
	engine.create = async (spec) => {
		missing = false;
		return origCreate(spec);
	};

	const restarted = await manager.start(first.id, target);
	expect(restarted.state).toBe("running");
	expect(engine.removed).toContain(`tr-sandbox-${first.id}-project`);
	expect(engine.started).toHaveLength(0);
	expect(engine.created).toHaveLength(2);
});

test("normalizeSandboxHost and extractDeniedHosts validate hosts and reject unsafe targets", () => {
	expect(normalizeSandboxHost(" Go.Dev. ")).toBe("go.dev");
	expect(normalizeSandboxHost("*.golang.org")).toBe("*.golang.org");
	expect(normalizeSandboxHost("*")).toBeNull();
	expect(normalizeSandboxHost("*.*")).toBeNull();
	expect(normalizeSandboxHost("localhost")).toBeNull();
	expect(normalizeSandboxHost("127.0.0.1")).toBeNull();
	expect(normalizeSandboxHost("192.168.1.10")).toBeNull();
	expect(normalizeSandboxHost("https://go.dev/dl")).toBeNull();
	expect(hostMatchesAllowlist("dl.golang.org", ["*.golang.org"])).toBe(true);
	expect(hostMatchesAllowlist("golang.org", ["*.golang.org"])).toBe(false);
	expect(
		extractDeniedHosts([
			"DENY CONNECT go.dev:443",
			"DENY GET http://dl.google.com/go/go1.24.linux.tar.gz",
			"DENY CONNECT go.dev:443",
			"DENY CONNECT 127.0.0.1:8080",
		]),
	).toEqual(["go.dev", "dl.google.com"]);
});

test("ensureEnvironment resolves gitBroker credentials against projectPath in project mode", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tr-sandbox-"));
	dirs.push(dir);
	const store = new SandboxStore(join(dir, "sandbox.json"));
	store.updateSettings({ enabled: true });
	const engine = new FakeEngine();
	let ensuredRoot = "";
	const manager = new SandboxManager({
		engine,
		store,
		id: () => "env-git",
		gitBroker: {
			ensure: async (_id, root) => {
				ensuredRoot = root;
				return {
					url: "http://git-broker:8080/git",
					token: "tok",
					scriptPath: "/tmp/git-broker.js",
					wrapperPath: "/tmp/git",
					authorName: "Test",
					authorEmail: "test@example.com",
				};
			},
			stop: async () => {},
		},
	});
	await manager.ensureEnvironment({
		workspaceId: "ws-1",
		projectId: "p-1",
		projectName: "App",
		worktreePath: "/worktrees/app/workspace-1",
		projectPath: "/projects/app",
		kind: "managed",
	});
	expect(ensuredRoot).toBe("/projects/app");

	await manager.stop("env-git");
	ensuredRoot = "";
	await manager.ensureEnvironment({
		workspaceId: "ws-1",
		projectId: "p-1",
		projectName: "App",
		worktreePath: "/worktrees/app/workspace-1",
		projectPath: "/projects/app",
		kind: "managed",
	});
	expect(ensuredRoot).toBe("/projects/app");
});

test("allowHosts supports temporary, project, and global scopes with live allowlist updates", async () => {
	const { dir, store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const env = await manager.ensureEnvironment(target);
	if (!env) throw new Error("expected environment");

	const allowFile = join(dir, "sandbox-proxy", env.id, "allowlist.json");
	expect(existsSync(allowFile)).toBe(true);

	const temp = await manager.allowHosts(target, ["go.dev"], "temporary");
	expect(temp.added).toEqual(["go.dev"]);
	expect(manager.isHostAllowed(env.id, "go.dev")).toBe(true);
	expect(store.projectPolicy(target.projectId)).toBeUndefined();
	expect(store.settings().network.allow).not.toContain("go.dev");
	expect(JSON.parse(readFileSync(allowFile, "utf8"))).toContain("go.dev");
	expect(engine.proxyUpdates).toHaveLength(1);

	await manager.stop(env.id);
	expect(manager.isHostAllowed(env.id, "go.dev")).toBe(false);
	expect(JSON.parse(readFileSync(allowFile, "utf8"))).not.toContain("go.dev");

	await manager.start(env.id, target);
	const proj = await manager.allowHosts(target, ["dl.google.com"], "project");
	expect(proj.added).toEqual(["dl.google.com"]);
	expect(store.projectPolicy(target.projectId)?.network?.allow).toContain("dl.google.com");
	expect(store.settings().network.allow).not.toContain("dl.google.com");

	const glob = await manager.allowHosts(target, ["storage.googleapis.com"], "global");
	expect(glob.added).toEqual(["storage.googleapis.com"]);
	expect(store.settings().network.allow).toContain("storage.googleapis.com");
});

test("sandbox bash reports newly denied proxy hosts when a command fails", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const env = await manager.ensureEnvironment(target);
	if (!env) throw new Error("expected environment");
	engine.logLines = ["sandbox proxy listening on :8080; 15 allowlist entries"];
	engine.exec = async (_name, _command, _cwd, options) => {
		engine.logLines.push("DENY CONNECT go.dev:443");
		options.onData(Buffer.from("curl: (56) Received HTTP code 403 from proxy after CONNECT\n"));
		return { exitCode: 56 };
	};

	const chunks: Buffer[] = [];
	const ops = new SandboxBashOperations(manager, target, "project");
	const res = await ops.exec("curl -fsS https://go.dev/dl/", target.worktreePath, {
		onData: (data) => chunks.push(data),
	});
	expect(res.exitCode).toBe(56);
	const output = Buffer.concat(chunks).toString();
	expect(output).toContain("go.dev");
	expect(output).toContain("sandbox_request_network");
});

test("resource names stay DNS-safe and carry the project slug", () => {
	const environment = {
		id: "3f2b8c1e-1234-4abc-9def-0123456789ab",
		name: "Herandro ThinkRail — Proyecto con un nombre muy, muy largo",
	};
	const names = sandboxResourceNames(environment);
	for (const name of Object.values(names)) {
		expect(name.length).toBeLessThanOrEqual(SANDBOX_NAME_MAX_LENGTH);
		expect(name).toMatch(/^[a-z0-9-]+$/);
		expect(name).not.toMatch(/-$/);
	}
	expect(names.container).toBe("tr-sandbox-3f2b8c1e-herandro-thinkrail-proye");
	expect(sandboxProjectSlug("¡¡!!")).toBe("project");
});

test("normalizeSandboxPrivateCidr allows only safe RFC1918, CGNAT/VPN, and IPv6 ULA ranges", () => {
	expect(normalizeSandboxPrivateCidr("10.0.0.0/16")).toBe("10.0.0.0/16");
	expect(normalizeSandboxPrivateCidr("10.0.1.25")).toBe("10.0.1.25/32");
	expect(normalizeSandboxPrivateCidr("172.20.0.0/16")).toBe("172.20.0.0/16");
	expect(normalizeSandboxPrivateCidr("192.168.10.0/24")).toBe("192.168.10.0/24");
	expect(normalizeSandboxPrivateCidr("100.64.0.0/10")).toBe("100.64.0.0/10");
	expect(normalizeSandboxPrivateCidr("fd00::/8")).toBe("fd00::/8");
	expect(normalizeSandboxPrivateCidr("FD12::1")).toBe("fd12::1/128");

	expect(normalizeSandboxPrivateCidr("127.0.0.1")).toBeNull();
	expect(normalizeSandboxPrivateCidr("127.0.0.0/8")).toBeNull();
	expect(normalizeSandboxPrivateCidr("169.254.169.254")).toBeNull();
	expect(normalizeSandboxPrivateCidr("169.254.0.0/16")).toBeNull();
	expect(normalizeSandboxPrivateCidr("0.0.0.0/0")).toBeNull();
	expect(normalizeSandboxPrivateCidr("10.0.0.0/7")).toBeNull();
	expect(normalizeSandboxPrivateCidr("8.8.8.8/8")).toBeNull();
	expect(normalizeSandboxPrivateCidr("::1")).toBeNull();
	expect(normalizeSandboxPrivateCidr("fe80::/10")).toBeNull();
	expect(normalizeSandboxPrivateCidr("::ffff:10.0.1.25")).toBeNull();
	expect(normalizeSandboxPrivateCidr("::ffff:169.254.169.254")).toBeNull();
	expect(normalizeSandboxPrivateCidr("not-a-cidr")).toBeNull();
});

test("privateCidrs validates on update and syncs private-cidrs.json alongside allowlist.json", async () => {
	const { dir, store, manager, target } = fixture();
	expect(() =>
		manager.updateSettings({
			network: { ...store.settings().network, privateCidrs: ["169.254.169.254"] },
		}),
	).toThrow(/Invalid or disallowed private CIDR/);

	manager.updateSettings({
		enabled: true,
		network: {
			...store.settings().network,
			privateCidrs: ["10.0.0.0/16", "10.0.1.25", "10.0.1.25/32"],
		},
	});
	expect(store.settings().network.privateCidrs).toEqual(["10.0.0.0/16", "10.0.1.25/32"]);

	const env = await manager.ensureEnvironment(target);
	if (!env) throw new Error("expected environment");
	const cidrsFile = join(dir, "sandbox-proxy", env.id, "private-cidrs.json");
	expect(existsSync(cidrsFile)).toBe(true);
	expect(JSON.parse(readFileSync(cidrsFile, "utf8"))).toEqual(["10.0.0.0/16", "10.0.1.25/32"]);

	manager.updateSettings({
		network: { ...store.settings().network, privateCidrs: ["100.64.0.0/10"] },
	});
	await manager.syncRunningAllowlists();
	expect(JSON.parse(readFileSync(cidrsFile, "utf8"))).toEqual(["100.64.0.0/10"]);

	await expect(manager.allowPrivateCidrs(target, ["127.0.0.1"], "project")).rejects.toThrow(
		/Invalid or disallowed private CIDR/,
	);
	const projectRes = await manager.allowPrivateCidrs(
		target,
		["10.1.0.0/16", "10.1.0.5"],
		"project",
	);
	expect(projectRes.added).toEqual(["10.1.0.0/16", "10.1.0.5/32"]);
	expect(JSON.parse(readFileSync(cidrsFile, "utf8"))).toEqual([
		"100.64.0.0/10",
		"10.1.0.0/16",
		"10.1.0.5/32",
	]);

	const globalRes = await manager.allowPrivateCidrs(target, ["192.168.50.0/24"], "global");
	expect(globalRes.added).toEqual(["192.168.50.0/24"]);
	expect(store.settings().network.privateCidrs).toEqual(["100.64.0.0/10", "192.168.50.0/24"]);
});

test("sandbox service links validate aliases, prevent self-links, and clean up on removal", async () => {
	const { store, manager, engine } = fixture();
	store.updateSettings({ enabled: true });
	const frontTarget: SandboxTarget = {
		workspaceId: "ws-front",
		projectId: "p-front",
		projectName: "Front",
		worktreePath: "/worktrees/front/w1",
		projectPath: "/projects/front",
		kind: "managed",
	};
	const apiTarget: SandboxTarget = {
		workspaceId: "ws-api",
		projectId: "p-api",
		projectName: "API",
		worktreePath: "/worktrees/api/w1",
		projectPath: "/projects/api",
		kind: "managed",
	};
	const front = await manager.ensureEnvironment(frontTarget);
	if (!front) throw new Error("expected environment");
	const api = {
		...front,
		id: "env-api-2",
		name: "API",
		projectIds: [apiTarget.projectId],
		workspaceIds: [apiTarget.workspaceId],
	};
	store.upsertEnvironment(api);

	expect(normalizeSandboxLinkAlias("Hotels-API.sandbox.internal")).toBe("hotels-api");
	expect(normalizeSandboxLinkAlias("localhost")).toBeNull();
	expect(normalizeSandboxLinkAlias("bad_alias!")).toBeNull();

	await expect(
		manager.createServiceLink({
			sourceEnvironmentId: front.id,
			targetEnvironmentId: front.id,
			targetPort: 5001,
			alias: "self",
		}),
	).rejects.toThrow(/different/);

	const link = await manager.createServiceLink({
		sourceEnvironmentId: front.id,
		targetEnvironmentId: api.id,
		targetPort: 5001,
		alias: "Hotels-API",
	});
	expect(link.alias).toBe("hotels-api");
	expect(link.listenPort).toBe(5001);
	expect(engine.createdLinks).toEqual([
		{ aliasHost: "hotels-api.sandbox.internal", targetPort: 5001, listenPort: 5001 },
	]);
	expect(manager.serviceLinks()).toHaveLength(1);

	await manager.remove(api.id);
	expect(engine.removedLinks).toHaveLength(1);
	expect(manager.serviceLinks()).toHaveLength(0);
});

test("recreates environment automatically when docker start fails due to a missing network", async () => {
	let seq = 0;
	const dir = mkdtempSync(join(tmpdir(), "tr-sandbox-"));
	dirs.push(dir);
	const store = new SandboxStore(join(dir, "sandbox.json"));
	const engine = new FakeEngine();
	const manager = new SandboxManager({
		engine,
		store,
		id: () => `env-${++seq}`,
		now: () => 100,
	});
	const target: SandboxTarget = {
		workspaceId: "ws-1",
		projectId: "p-1",
		projectName: "TBFront",
		worktreePath: "/worktrees/tbfront/workspace-1",
		projectPath: "/projects/tbfront",
		kind: "managed",
	};

	store.updateSettings({ enabled: true });
	const first = await manager.ensureEnvironment(target);
	if (!first) throw new Error("expected environment");
	await manager.ensureEnvironment({ ...target, workspaceId: "ws-2" });
	await manager.stop(first.id);

	engine.startError = "Error response from daemon: network tr-sandbox-net-env-1-tbfront not found";
	const recovered = await manager.ensureEnvironment(target);
	expect(recovered?.state).toBe("running");
	expect(recovered?.id).toBe("env-2");
	expect(recovered?.workspaceIds).toEqual(["ws-1", "ws-2"]);
	expect(engine.removed).toHaveLength(1);
	expect(engine.created).toHaveLength(2);
});

test("recreates sandbox when docker start fails due to missing git broker credentials bind mount", async () => {
	let seq = 0;
	const dir = mkdtempSync(join(tmpdir(), "tr-sandbox-"));
	dirs.push(dir);
	const store = new SandboxStore(join(dir, "sandbox.json"));
	const engine = new FakeEngine();
	const manager = new SandboxManager({
		engine,
		store,
		id: () => `env-${++seq}`,
		now: () => 100,
	});
	const target: SandboxTarget = {
		workspaceId: "ws-1",
		projectId: "p-1",
		projectName: "pt-qa-automation",
		worktreePath: "/worktrees/pt-qa-automation/workspace-1",
		projectPath: "/projects/pt-qa-automation",
		kind: "managed",
	};

	store.updateSettings({ enabled: true });
	const first = await manager.ensureEnvironment(target);
	if (!first) throw new Error("expected environment");
	await manager.stop(first.id);

	engine.startError =
		'Error response from daemon: invalid mount config for type "bind": bind source path does not exist: /host_mnt/Users/jose220/.thinkrail/sandbox-git/credentials/env-1.json failed to start containers: tr-sandbox-git-env-1-pt-qa-automation';
	const recovered = await manager.ensureEnvironment(target);
	expect(recovered?.state).toBe("running");
	expect(recovered?.id).toBe("env-2");
	expect(recovered?.workspaceIds).toEqual(["ws-1"]);
	expect(engine.removed).toHaveLength(1);
	expect(engine.created).toHaveLength(2);
});

test("non-recoverable start errors still fail closed without recreating", async () => {
	const { store, manager, engine, target } = fixture();
	store.updateSettings({ enabled: true });
	const first = await manager.ensureEnvironment(target);
	if (!first) throw new Error("expected environment");
	await manager.stop(first.id);

	engine.startError = "Error response from daemon: permission denied";
	await expect(manager.ensureEnvironment(target)).rejects.toThrow(/permission denied/);
	expect(engine.created).toHaveLength(1);
});

test("recreates project sandbox when switching from Default workspace to a managed worktree not yet mounted", async () => {
	let seq = 0;
	const dir = mkdtempSync(join(tmpdir(), "tr-sandbox-"));
	dirs.push(dir);
	const store = new SandboxStore(join(dir, "sandbox.json"));
	const engine = new FakeEngine();
	const manager = new SandboxManager({
		engine,
		store,
		id: () => `env-${++seq}`,
		now: () => 100,
	});
	store.updateSettings({ enabled: true });

	const defaultTarget: SandboxTarget = {
		workspaceId: "ws-default",
		projectId: "p-school",
		projectName: "herandro-school",
		worktreePath: "/projects/herandro-school",
		projectPath: "/projects/herandro-school",
		kind: "default",
	};
	const managedTarget: SandboxTarget = {
		workspaceId: "ws-1",
		projectId: "p-school",
		projectName: "herandro-school",
		worktreePath: "/worktrees/herandro-school/workspace-1",
		projectPath: "/projects/herandro-school",
		kind: "managed",
	};

	const first = await manager.ensureEnvironment(defaultTarget);
	expect(first?.id).toBe("env-1");
	expect(engine.created[0]?.mountPath).toBe("/projects/herandro-school");

	const second = await manager.ensureEnvironment(managedTarget);
	expect(second?.id).toBe("env-2");
	expect(second?.workspaceIds).toEqual(["ws-1", "ws-default"]);
	expect(engine.created[1]?.mountPath).toBe("/worktrees/herandro-school");
	expect(engine.created[1]?.extraMountPaths).toEqual(["/projects/herandro-school"]);
});
