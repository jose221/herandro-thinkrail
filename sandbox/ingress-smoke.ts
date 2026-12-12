#!/usr/bin/env bun
/**
 * Phase 1 spike: publish a sandbox service on loopback through the ingress
 * proxy, the way the embedded browser will open a dev server.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SANDBOX_RESOURCES } from "@thinkrail/contracts";
import { DockerSandboxEngine } from "../packages/server/src/sandbox/engine";

const repo = new URL("..", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const project = mkdtempSync(join(tempRoot, "ingress-"));
const worktree = join(project, "worktree");
const image = "thinkrail/sandbox-base:1";
const proxyImage = "thinkrail-sandbox-proxy:1";
const ingressImage = "thinkrail-sandbox-ingress:2";
const name = "tr-sandbox-ingress-smoke";
const proxyName = "tr-sandbox-proxy-ingress-smoke";
const ingressName = "tr-sandbox-ingress-ingress-smoke";
const networkName = "tr-sandbox-net-ingress-smoke";

function sh(args: string[]) {
	const result = Bun.spawnSync(args, { cwd: project, stdout: "pipe", stderr: "pipe" });
	if (result.exitCode !== 0) {
		throw new Error(`${args.join(" ")}: ${result.stderr.toString() || result.stdout.toString()}`);
	}
}

function assert(condition: boolean, message: string) {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

console.log(`project: ${project}`);
try {
	writeFileSync(join(project, "index.html"), "sandbox ingress\n");
	sh(["git", "init", "-q"]);
	sh(["git", "config", "user.email", "sandbox@test"]);
	sh(["git", "config", "user.name", "Sandbox Test"]);
	sh(["git", "add", "index.html"]);
	sh(["git", "commit", "-qm", "init"]);
	sh(["git", "worktree", "add", "-b", "ingress-test", worktree, "HEAD"]);

	const engine = new DockerSandboxEngine();
	await engine.ensureImage(image);
	await engine.ensureImage(proxyImage);
	await engine.ensureImage(ingressImage);
	await engine.remove(name);

	const created = await engine.create({
		name,
		image,
		worktreePath: worktree,
		mountPath: worktree,
		projectPath: project,
		gitDir: join(project, ".git"),
		homeVolume: "tr-sandbox-home-ingress-smoke",
		resources: { ...DEFAULT_SANDBOX_RESOURCES, cpus: 1, memoryMb: 256, pids: 128 },
		workspaceId: "ws-ingress",
		environmentId: "ingress-smoke",
		networkMode: "none",
		networkName,
		proxyName,
		proxyImage,
		ingressProxyName: ingressName,
		ingressImage,
		allowlist: [],
	});
	assert(typeof created.ingressPort === "number", "create returns the published ingress port");

	await engine.exec(
		name,
		"nohup python3 -m http.server 3000 --bind 0.0.0.0 >/tmp/http.log 2>&1 &",
		worktree,
		{ onData: () => {}, timeout: 10_000 },
	);
	await new Promise((resolve) => setTimeout(resolve, 1000));
	const hostPort = created.ingressPort;
	const response = await fetch(`http://127.0.0.1:${hostPort}/`, {
		headers: { host: `p3000.localhost:${hostPort}` },
	});
	const body = await response.text();
	assert(
		response.ok && body.includes("sandbox ingress"),
		"ingress reaches the app container by port",
	);
	const hostnameResponse = await fetch(`http://p3000.localhost:${hostPort}/`).catch(() => null);
	assert(hostnameResponse?.ok === true, "*.localhost resolves to the ingress port");

	await engine.remove(name);
	const ingressGone = Bun.spawnSync(["docker", "container", "inspect", ingressName], {
		stdout: "ignore",
		stderr: "ignore",
	});
	assert(ingressGone.exitCode !== 0, "remove cleans up the ingress container");

	console.log("\nALL INGRESS SMOKE CHECKS PASSED");
} finally {
	await new DockerSandboxEngine().remove(name).catch(() => {});
	rmSync(project, { recursive: true, force: true });
}
