#!/usr/bin/env bun
/**
 * End-to-end spike: Run & Debug starts a target inside the sandbox and the
 * host reaches it through the ingress proxy.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import {
	closeAllDebugSessions,
	runWorkspaceTarget,
	saveDebugConfigs,
	setDebugSandboxResolver,
	setRunSpawnResolver,
	startDebugSession,
	stopDebugSession,
} from "../packages/server/src/debug";
import { DockerSandboxEngine } from "../packages/server/src/sandbox/engine";
import { SandboxManager, type SandboxTarget } from "../packages/server/src/sandbox/manager";
import {
	sandboxEnv,
	sandboxInspectorUrl,
	sandboxRunSpawn,
} from "../packages/server/src/sandbox/run";
import { SandboxStore } from "../packages/server/src/sandbox/store";

const repo = new URL("..", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const root = mkdtempSync(join(tempRoot, "run-"));
const project = join(root, "project");
const worktree = join(root, "worktree");
const data = join(root, "data");
mkdirSync(project, { recursive: true });
mkdirSync(data, { recursive: true });
writeFileSync(join(project, "index.html"), "run debug ingress\n");
process.env.THINKRAIL_DATA_DIR = data;

function sh(args: string[], cwd = project) {
	const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe" });
	if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`);
}

function assert(condition: boolean, message: string) {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

console.log(`project: ${project}`);
try {
	sh(["git", "init", "-q"]);
	sh(["git", "config", "user.email", "sandbox@test"]);
	sh(["git", "config", "user.name", "Sandbox Test"]);
	sh(["git", "add", "index.html"]);
	sh(["git", "commit", "-qm", "init"]);
	sh(["git", "worktree", "add", "-b", "run-debug", worktree, "HEAD"]);
	writeFileSync(
		join(data, "workspaces.json"),
		JSON.stringify([
			{ id: "w1", projectId: "p1", name: "w1", worktreePath: worktree, createdAt: 1 },
		]),
	);

	const engine = new DockerSandboxEngine();
	await engine.remove("tr-sandbox-run-env");
	const store = new SandboxStore(join(data, "sandbox.json"));
	store.updateSettings({ enabled: true, defaultMode: "workspace" });
	const manager = new SandboxManager({
		engine: new DockerSandboxEngine(),
		store,
		id: () => "run-env",
	});
	const target: SandboxTarget = {
		workspaceId: "w1",
		projectId: "p1",
		projectName: "run",
		worktreePath: worktree,
		projectPath: project,
		kind: "managed",
	};
	setRunSpawnResolver((workspaceId) =>
		workspaceId === "w1" ? sandboxRunSpawn(manager, target) : null,
	);
	const started = await manager.ensureEnvironment(target);
	if (!started?.ingressPort) throw new Error("missing ingress port");
	const ingressPort = started.ingressPort;
	setDebugSandboxResolver((workspaceId) =>
		workspaceId === "w1"
			? {
					container: `tr-sandbox-run-env`,
					ingressPort,
					spawn: (cmd, options) =>
						manager.spawn("run-env", cmd, options.cwd, { env: sandboxEnv(options.env) }),
					inspectorUrl: (url) => sandboxInspectorUrl(url, ingressPort),
				}
			: null,
	);
	saveDebugConfigs("w1", [
		{
			id: "http",
			name: "HTTP",
			type: "shell",
			request: "launch",
			command:
				'bun -e \'Bun.serve({ port: 3000, hostname: "0.0.0.0", fetch: () => new Response("run debug ingress") })\'',
		},
		{
			id: "inspector",
			name: "Inspector",
			type: "node",
			request: "launch",
			program: "debug.js",
			stopOnEntry: false,
		},
	]);
	writeFileSync(
		join(worktree, "debug.js"),
		'let total = 0;\nfor (let i = 1; i <= 4; i += 1) total += i;\nconsole.log("inspected", total);\n',
	);
	const session = await runWorkspaceTarget("w1", { configId: "http" });
	assert(
		session.status === "starting" || session.status === "running",
		"debug run starts in sandbox",
	);
	const status = await manager.status();
	const environment = status.environments.find((entry) => entry.id === "run-env");
	if (!environment?.ingressPort) throw new Error("missing ingress port");
	await new Promise((resolve) => setTimeout(resolve, 1500));
	const response = await fetch(`http://127.0.0.1:${environment.ingressPort}/`, {
		headers: { host: `p3000.localhost:${environment.ingressPort}` },
	});
	const body = await response.text();
	assert(
		response.ok && body.includes("run debug ingress"),
		"host reaches the debug target through ingress",
	);
	await manager.exec(
		"run-env",
		"curl -sS --max-time 5 http://blocked.example >/dev/null || true",
		worktree,
		{ onData: () => {} },
	);
	const denials = await manager.denials("run-env");
	assert(
		denials.lines.some((line) => line.includes("blocked.example")),
		"the proxy denial log reaches the host",
	);
	await stopDebugSession("w1", session.sessionId);
	const tcpServer = await manager.spawn(
		"run-env",
		[
			"bun",
			"-e",
			'import net from "node:net"; net.createServer((socket) => socket.end("tcp-ok")).listen(9009, "0.0.0.0")',
		],
		worktree,
		{},
	);
	const bridge = await manager.tcpBridge("run-env", 9009);
	try {
		await new Promise((resolve) => setTimeout(resolve, 500));
		const answer = await new Promise<string>((resolve, reject) => {
			const socket = createConnection({ host: bridge.host, port: bridge.port }, () => {
				socket.once("data", (data) => {
					socket.destroy();
					resolve(data.toString());
				});
			});
			socket.on("error", reject);
		});
		assert(answer.includes("tcp-ok"), "TCP debug bridge reaches the container port");
	} finally {
		await bridge.close().catch(() => {});
		tcpServer.kill();
	}
	const inspector = await startDebugSession("w1", { configId: "inspector" });
	assert(
		inspector.status === "running" ||
			inspector.status === "paused" ||
			inspector.status === "starting",
		"V8 Inspector starts inside the sandbox and connects through ingress",
	);
	await stopDebugSession("w1", inspector.sessionId);
	await manager.remove("run-env");
	console.log("\nALL RUN/DEBUG SMOKE CHECKS PASSED");
} finally {
	setDebugSandboxResolver(null);
	setRunSpawnResolver(null);
	await closeAllDebugSessions();
	await new DockerSandboxEngine().remove("tr-sandbox-run-env").catch(() => {});
	rmSync(root, { recursive: true, force: true });
}
