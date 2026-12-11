#!/usr/bin/env bun
/**
 * Phase 0 spike: prove the hardened container boundary before wiring it into
 * the host. Run with `bun sandbox/smoke.ts` while Docker is running.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const workspace = mkdtempSync(join(tempRoot, "workspace-"));
const image = "thinkrail-sandbox-smoke:1";

function run(args: string[], opts: { check?: boolean; quiet?: boolean } = {}) {
	const result = Bun.spawnSync(args, {
		stdout: "pipe",
		stderr: "pipe",
		cwd: repo,
	});
	const out = result.stdout.toString().trim();
	const err = result.stderr.toString().trim();
	if (!opts.quiet && out) console.log(out);
	if (!opts.quiet && err) console.error(err);
	if (opts.check !== false && result.exitCode !== 0) {
		throw new Error(`${args.join(" ")} exited ${result.exitCode}`);
	}
	return { out, err, code: result.exitCode ?? 0 };
}

function container(args: string[]) {
	return run([
		"docker",
		"run",
		"--rm",
		"--user",
		"1000:1000",
		"--cap-drop=ALL",
		"--security-opt",
		"no-new-privileges",
		"--read-only",
		"--tmpfs",
		"/tmp:rw,noexec,nosuid,size=64m",
		"--pids-limit=256",
		"--memory=512m",
		"--cpus=2",
		"--network=none",
		"--mount",
		`type=bind,src=${workspace},dst=/workspace`,
		image,
		...args,
	]);
}

function assert(condition: boolean, message: string) {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

console.log(`workspace: ${workspace}`);
writeFileSync(join(workspace, "hello.txt"), "hello from host\n");
symlinkSync("/Users", join(workspace, "escape-users"));
symlinkSync("/var/run/docker.sock", join(workspace, "escape-docker"));

try {
	console.log("\n[1/5] building image");
	run(["docker", "build", "-t", image, "sandbox"], { quiet: true });

	console.log("\n[2/5] identity, filesystem and capabilities");
	const probe = container([
		"bash",
		"-lc",
		[
			"set -eu",
			"echo uid=$(id -u) gid=$(id -g)",
			"echo cap=$(grep '^CapEff:' /proc/self/status | awk '{print $2}')",
			"test ! -e /Users",
			"test ! -e /var/run/docker.sock",
			"test ! -e /home/sandbox/.ssh",
			"test -w /workspace",
			"test -w /tmp",
			"! touch /root-denied",
			"cat /workspace/hello.txt",
			"echo inside > /workspace/inside.txt",
			"! cat /workspace/escape-users 2>/dev/null",
			"! cat /workspace/escape-docker 2>/dev/null",
			"echo probe-ok",
		].join("\n"),
	]).out;
	assert(probe.includes("uid=1000 gid=1000"), "runs as the sandbox uid");
	assert(probe.includes("cap=0000000000000000"), "no effective capabilities");
	assert(probe.includes("probe-ok"), "filesystem boundary and writes");

	console.log("\n[3/5] network is absent");
	const network = container([
		"bash",
		"-lc",
		"if curl -fsS --max-time 3 https://registry.npmjs.org >/dev/null 2>&1; then exit 9; fi; echo network-blocked",
	]).out;
	assert(network.includes("network-blocked"), "no egress with --network=none");

	console.log("\n[4/5] cgroup limits");
	const limits = container([
		"bash",
		"-lc",
		[
			"echo memory.max=$(cat /sys/fs/cgroup/memory.max)",
			"echo pids.max=$(cat /sys/fs/cgroup/pids.max)",
			"echo cpu.max=$(cat /sys/fs/cgroup/cpu.max)",
		].join("\n"),
	]).out;
	assert(limits.includes("memory.max=536870912"), "memory limit is enforced");
	assert(limits.includes("pids.max=256"), "pids limit is enforced");

	console.log("\n[5/5] host-side stats");
	const stats = run([
		"docker",
		"run",
		"-d",
		"--name",
		"thinkrail-sandbox-smoke",
		"--user",
		"1000:1000",
		"--cap-drop=ALL",
		"--security-opt",
		"no-new-privileges",
		"--read-only",
		"--tmpfs",
		"/tmp:rw,noexec,nosuid,size=64m",
		"--pids-limit=256",
		"--memory=512m",
		"--cpus=2",
		"--network=none",
		"--mount",
		`type=bind,src=${workspace},dst=/workspace`,
		image,
		"sleep",
		"30",
	]);
	const id = stats.out;
	try {
		const read = run([
			"docker",
			"stats",
			"--no-stream",
			"--format",
			"{{.MemUsage}}|{{.CPUPerc}}|{{.PIDs}}",
			id,
		]).out;
		console.log(`stats: ${read}`);
		assert(read.length > 0, "docker stats reports the sandbox");
	} finally {
		run(["docker", "rm", "-f", id], { quiet: true });
	}

	console.log("\nALL SANDBOX SMOKE CHECKS PASSED");
} finally {
	rmSync(workspace, { recursive: true, force: true });
}
