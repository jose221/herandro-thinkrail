#!/usr/bin/env bun
/**
 * Real Docker smoke: Chromium runs in a sandbox sidecar and the host drives it
 * over CDP through the loopback TCP bridge.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DockerSandboxEngine } from "../packages/server/src/sandbox/engine";
import { SandboxManager, type SandboxTarget } from "../packages/server/src/sandbox/manager";
import { sandboxResourceNames } from "../packages/server/src/sandbox/names";
import { SandboxStore } from "../packages/server/src/sandbox/store";

const repo = new URL("..", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const root = mkdtempSync(join(tempRoot, "browser-"));
const project = join(root, "project");
const worktree = join(root, "worktree");
const data = join(root, "data");
mkdirSync(project, { recursive: true });
mkdirSync(data, { recursive: true });
process.env.THINKRAIL_DATA_DIR = data;

function sh(args: string[], cwd = project): string {
	const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe" });
	const out = result.stdout.toString().trim();
	const err = result.stderr.toString().trim();
	if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${err || out}`);
	return out;
}

function assert(condition: boolean, message: string): asserts condition {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

let manager: SandboxManager | undefined;
try {
	sh(["git", "init", "-q"]);
	sh(["git", "config", "user.email", "sandbox@test"]);
	sh(["git", "config", "user.name", "Sandbox Test"]);
	writeFileSync(join(project, "README.md"), "browser smoke\n");
	sh(["git", "add", "README.md"]);
	sh(["git", "commit", "-qm", "init"]);
	sh(["git", "worktree", "add", "-b", "sandbox-browser", worktree, "HEAD"]);
	writeFileSync(
		join(data, "workspaces.json"),
		JSON.stringify([
			{ id: "w1", projectId: "p1", name: "w1", worktreePath: worktree, createdAt: 1 },
		]),
	);

	const engine = new DockerSandboxEngine();
	await engine.remove("tr-sandbox-browser-env");
	const store = new SandboxStore(join(data, "sandbox.json"));
	store.updateSettings({ enabled: true, defaultMode: "workspace" });
	manager = new SandboxManager({ engine, store, id: () => "browser-env" });
	const target: SandboxTarget = {
		workspaceId: "w1",
		projectId: "p1",
		projectName: "browser",
		worktreePath: worktree,
		projectPath: project,
		kind: "managed",
	};
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected a sandbox environment");
	const names = sandboxResourceNames(environment);

	const server = await manager.spawn(
		environment.id,
		[
			"bun",
			"-e",
			'Bun.serve({ port: 3000, hostname: "0.0.0.0", fetch: () => new Response("browser-ok") })',
		],
		worktree,
		{},
	);
	try {
		await wait(500);
		const browser = await manager.browser(environment.id, "w1");
		assert(
			browser.rewriteUrl("http://localhost:3000") === `http://${names.container}:3000/`,
			"local URLs are rewritten to the environment app container",
		);
		assert(
			browser.rewriteUrl("http://p5173.localhost:58000") === `http://${names.container}:5173/`,
			"ingress-style URLs are rewritten too",
		);

		const ws = new WebSocket(browser.wsUrl);
		await new Promise<void>((resolve, reject) => {
			ws.onopen = () => resolve();
			ws.onerror = () => reject(new Error("CDP WebSocket failed"));
		});
		let nextId = 0;
		const pending = new Map<number, (value: Record<string, unknown>) => void>();
		ws.onmessage = (event) => {
			const message = JSON.parse(String(event.data)) as {
				id?: number;
				result?: Record<string, unknown>;
			};
			if (typeof message.id === "number") pending.get(message.id)?.(message.result ?? {});
		};
		const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
			new Promise<Record<string, unknown>>((resolve) => {
				const id = ++nextId;
				pending.set(id, resolve);
				ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
			});
		const created = await send("Target.createTarget", {
			url: browser.rewriteUrl("http://localhost:3000"),
		});
		const targetId = String(created.targetId ?? "");
		assert(targetId.length > 0, "the sandbox browser creates a target");
		const attached = await send("Target.attachToTarget", { targetId, flatten: true });
		const sessionId = String(attached.sessionId ?? "");
		assert(sessionId.length > 0, "CDP attaches to the sandbox target");
		await wait(1000);
		const evaluated = await send(
			"Runtime.evaluate",
			{ expression: "document.body.innerText", returnByValue: true },
			sessionId,
		);
		const result = evaluated.result as { value?: unknown } | undefined;
		assert(result?.value === "browser-ok", "the sandbox browser renders the app");
		ws.close();
		await browser.close();
		assert(
			Bun.spawnSync(
				[
					"docker",
					"ps",
					"-aq",
					"--filter",
					"label=thinkrail.environment=browser-env",
					"--filter",
					"label=thinkrail.kind=browser",
				],
				{ stdout: "pipe" },
			)
				.stdout.toString()
				.trim() === "",
			"closing the browser removes its sidecar",
		);
		await manager.remove(environment.id);
	} finally {
		server.kill();
	}
	console.log("\nALL BROWSER SANDBOX CHECKS PASSED");
} finally {
	await manager?.remove("browser-env").catch(() => {});
	rmSync(root, { recursive: true, force: true });
}
