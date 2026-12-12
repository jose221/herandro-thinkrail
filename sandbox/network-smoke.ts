#!/usr/bin/env bun
/**
 * Phase 1 spike: the engine's allowlist proxy lets registries through and
 * refuses everything else. Run with `bun sandbox/network-smoke.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SANDBOX_RESOURCES } from "@thinkrail/contracts";
import { DockerSandboxEngine } from "../packages/server/src/sandbox/engine";

const repo = new URL("..", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const project = mkdtempSync(join(tempRoot, "network-"));
const worktree = join(project, "worktree");
const image = "thinkrail/sandbox-base:3";
const proxyImage = "thinkrail-sandbox-proxy:1";
const name = "tr-sandbox-network-smoke";
const proxyName = "tr-sandbox-proxy-network-smoke";
const networkName = "tr-sandbox-net-network-smoke";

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
	writeFileSync(join(project, "README.md"), "network smoke\n");
	sh(["git", "init", "-q"]);
	sh(["git", "config", "user.email", "sandbox@test"]);
	sh(["git", "config", "user.name", "Sandbox Test"]);
	sh(["git", "add", "README.md"]);
	sh(["git", "commit", "-qm", "init"]);
	sh(["git", "worktree", "add", "-b", "network-test", worktree, "HEAD"]);

	const engine = new DockerSandboxEngine();
	await engine.ensureImage(image);
	await engine.ensureImage(proxyImage);
	await engine.remove(name);

	await engine.create({
		name,
		image,
		worktreePath: worktree,
		mountPath: worktree,
		projectPath: project,
		gitDir: join(project, ".git"),
		homeVolume: "tr-sandbox-home-network-smoke",
		resources: { ...DEFAULT_SANDBOX_RESOURCES, cpus: 1, memoryMb: 256, pids: 128 },
		workspaceId: "ws-network",
		environmentId: "network-smoke",
		networkMode: "allowlist",
		networkName,
		proxyName,
		proxyImage,
		ingressProxyName: "tr-sandbox-ingress-network-smoke",
		ingressImage: "thinkrail-sandbox-ingress:2",
		allowlist: ["registry.npmjs.org"],
	});

	const allowed: Buffer[] = [];
	const allowedResult = await engine.exec(
		name,
		"curl -fsS --max-time 20 https://registry.npmjs.org/ | head -c 20",
		worktree,
		{ onData: (data) => allowed.push(data), timeout: 30_000 },
	);
	const allowedText = Buffer.concat(allowed).toString();
	assert(
		allowedResult.exitCode === 0 && allowedText.includes("{"),
		"allowlisted registry is reachable",
	);

	const installed: Buffer[] = [];
	const installResult = await engine.exec(
		name,
		"npm init -y >/dev/null 2>&1 && npm install is-odd --no-audit --no-fund --silent",
		worktree,
		{ onData: (data) => installed.push(data), timeout: 90_000 },
	);
	assert(installResult.exitCode === 0, "npm install works through the allowlist");

	const denied: Buffer[] = [];
	await engine.exec(
		name,
		"curl -sS --max-time 10 -o /dev/null -w '%{http_code}' https://example.com/ || true",
		worktree,
		{ onData: (data) => denied.push(data), timeout: 20_000 },
	);
	const deniedText = Buffer.concat(denied).toString();
	assert(!deniedText.includes("200"), "unlisted domain is refused");

	await engine.remove(name);
	const proxyGone = Bun.spawnSync(["docker", "container", "inspect", proxyName], {
		stdout: "ignore",
		stderr: "ignore",
	});
	assert(proxyGone.exitCode !== 0, "remove cleans up the proxy container");

	console.log("\nALL NETWORK SMOKE CHECKS PASSED");
} finally {
	await new DockerSandboxEngine().remove(name).catch(() => {});
	rmSync(project, { recursive: true, force: true });
}
