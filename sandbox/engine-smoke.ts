#!/usr/bin/env bun
/**
 * Phase 0/1 spike: exercise the real DockerSandboxEngine against a git
 * worktree. Run with `bun sandbox/engine-smoke.ts` while Docker is running.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SANDBOX_RESOURCES } from "@thinkrail/contracts";
import { DockerSandboxEngine } from "../packages/server/src/sandbox/engine";

const repo = new URL("..", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const project = mkdtempSync(join(tempRoot, "project-"));
const worktree = join(project, "worktree");
const image = "thinkrail/sandbox-base:5";
const ingressImage = "thinkrail-sandbox-ingress:2";
const name = "tr-sandbox-engine-smoke";
const homeVolume = "tr-sandbox-engine-smoke-home";
const ingressName = "tr-sandbox-ingress-smoke";
const networkName = "tr-test-net";

function sh(args: string[], cwd = project) {
	const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe" });
	const out = result.stdout.toString().trim();
	const err = result.stderr.toString().trim();
	if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${err || out}`);
	return out;
}

function raw(args: string[], check = true) {
	const result = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" });
	const out = result.stdout.toString().trim();
	const err = result.stderr.toString().trim();
	if (check && result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${err || out}`);
	return { out, err, code: result.exitCode ?? 0 };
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
	writeFileSync(join(project, "README.md"), "hello\n");
	sh(["git", "add", "README.md"]);
	sh(["git", "commit", "-qm", "init"]);
	sh(["git", "worktree", "add", "-b", "sandbox-test", worktree, "HEAD"]);
	writeFileSync(join(worktree, "inside.txt"), "from host\n");

	const engine = new DockerSandboxEngine();
	const status = await engine.status();
	assert(status.available, "docker engine is available");
	await engine.ensureImage(image);
	await engine.ensureImage(ingressImage);
	raw(["docker", "rm", "-f", name], false);
	raw(["docker", "volume", "rm", "-f", homeVolume], false);

	await engine.create({
		name,
		image,
		worktreePath: worktree,
		mountPath: worktree,
		projectPath: project,
		gitDir: join(project, ".git"),
		homeVolume,
		resources: { ...DEFAULT_SANDBOX_RESOURCES, cpus: 1, memoryMb: 256, pids: 128 },
		workspaceId: "ws-smoke",
		environmentId: "env-smoke",
		networkMode: "none",
		networkName,
		proxyName: "tr-test-proxy",
		proxyImage: "thinkrail-sandbox-proxy:2",
		ingressProxyName: ingressName,
		ingressImage,
		allowlist: [],
	});

	const inspected = await engine.inspect(name);
	assert(
		inspected.running && inspected.state === "running",
		"engine reports the container running",
	);

	const inside = raw([
		"docker",
		"exec",
		name,
		"bash",
		"-lc",
		[
			"set -eu",
			"id -u",
			`test ! -e '${join(homedir(), ".ssh")}'`,
			`test ! -e '${join(homedir(), ".thinkrail")}'`,
			"test ! -e /var/run/docker.sock",
			"cat inside.txt",
			"echo worktree-ok > write-check.txt",
			"cat write-check.txt",
			"git status --short",
			"! touch /workspace-denied",
			"! touch .git/denied",
			"echo worktree-ok",
		].join("\n"),
	]).out;
	const uid = process.getuid?.() ?? 1000;
	assert(inside.split("\n")[0] === String(uid), "container runs as the host uid");
	assert(inside.includes("worktree-ok"), "worktree is writable and .git is read-only");

	const chunks: Buffer[] = [];
	const exec = await engine.exec(name, "id -u; pwd; cat inside.txt", worktree, {
		onData: (data) => chunks.push(data),
		timeout: 10_000,
	});
	const execOutput = Buffer.concat(chunks).toString("utf8");
	assert(
		exec.exitCode === 0 && execOutput.split("\n")[0] === String(uid),
		"engine exec runs as the host uid",
	);
	assert(execOutput.includes(worktree), "engine exec lands in the worktree cwd");

	const usage = await engine.usage(name, "env-smoke", ["ws-smoke"]);
	assert(usage.cgroup.memoryLimitBytes > 0, "engine reads a memory limit");
	assert(usage.cgroup.pids >= 1, "engine reads pids");
	assert(usage.processes.length > 0, "engine lists processes inside the container");
	assert(
		usage.processes.some((entry) => entry.name === "sleep"),
		"engine attributes the container's own process",
	);

	await engine.stop(name);
	const stopped = await engine.inspect(name);
	assert(!stopped.running, "engine stops the container");

	console.log("\nALL ENGINE SMOKE CHECKS PASSED");
} finally {
	raw(["docker", "rm", "-f", name], false);
	raw(["docker", "rm", "-f", ingressName], false);
	raw(["docker", "network", "rm", networkName], false);
	raw(["docker", "volume", "rm", "-f", homeVolume], false);
	rmSync(project, { recursive: true, force: true });
}
