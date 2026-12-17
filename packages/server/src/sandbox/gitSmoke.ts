#!/usr/bin/env bun
/**
 * Real Docker smoke: the agent shell's git commands go through the host broker
 * while .git stays read-only for direct commands inside the container.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SandboxBashOperations } from "./bash";
import { DockerSandboxEngine } from "./engine";
import { SidecarGitBroker } from "./gitBroker";
import { SandboxManager, type SandboxTarget } from "./manager";
import { sandboxResourceNames } from "./names";
import { SandboxStore } from "./store";

const repo = new URL("../../../../", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const project = mkdtempSync(join(tempRoot, "git-project-"));
const worktree = join(project, "worktree");
const storePath = join(project, "sandbox.json");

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

console.log(`project: ${project}`);
let manager: SandboxManager | undefined;
let environmentId: string | undefined;
try {
	sh(["git", "init", "-q"]);
	sh(["git", "config", "user.email", "sandbox@test"]);
	sh(["git", "config", "user.name", "Sandbox Test"]);
	writeFileSync(join(project, "README.md"), "hello\n");
	sh(["git", "add", "README.md"]);
	sh(["git", "commit", "-qm", "init"]);
	sh(["git", "remote", "add", "origin", "https://github.com/octocat/Hello-World.git"]);
	sh(["git", "worktree", "add", "-b", "sandbox-test", worktree, "HEAD"]);

	const store = new SandboxStore(storePath);
	store.updateSettings({
		enabled: true,
		network: { ...store.settings().network, mode: "allowlist" },
	});
	manager = new SandboxManager({
		engine: new DockerSandboxEngine(),
		store,
		gitBroker: new SidecarGitBroker(project),
	});
	const target: SandboxTarget = {
		workspaceId: "ws-git",
		projectId: "p-git",
		projectName: "Git fixture",
		worktreePath: worktree,
		projectPath: project,
		kind: "managed",
	};
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected a sandbox environment");
	environmentId = environment.id;

	const bash = new SandboxBashOperations(manager, target, "project");
	const run = async (command: string): Promise<{ code: number | null; output: string }> => {
		const chunks: Buffer[] = [];
		const result = await bash.exec(command, worktree, {
			onData: (data) => chunks.push(data),
			timeout: 20_000,
		});
		return { code: result.exitCode, output: Buffer.concat(chunks).toString("utf8") };
	};

	const status = await run("git status --short");
	assert(status.code === 0, "git status runs through the broker");
	assert(status.output.trim() === "", "the worktree starts clean");

	writeFileSync(join(worktree, "inside.txt"), "from the sandbox\n");
	const added = await run("git add inside.txt");
	assert(added.code === 0, "git add runs through the broker");
	const staged = await run("git status --short");
	assert(staged.output.includes("A  inside.txt"), "the broker stages the sandbox edit");

	const commit = await run("git commit -m 'broker commit'");
	assert(commit.code === 0, "git commit runs through the broker");
	const log = await run("git log -1 --format=%s");
	assert(log.output.trim() === "broker commit", "the broker commit is in the host repository");

	const fetched: Buffer[] = [];
	const remote = await manager.exec(environment.id, "git ls-remote origin HEAD", worktree, {
		onData: (data) => fetched.push(data),
		timeout: 30_000,
	});
	assert(
		remote.exitCode === 0 && Buffer.concat(fetched).toString().includes("HEAD"),
		"HTTPS Git traffic from the sidecar goes through the egress proxy",
	);

	const names = sandboxResourceNames(environment);
	if (process.env.SSH_AUTH_SOCK) {
		const sidecar = names.git;
		const keyList = Bun.spawnSync(["docker", "exec", sidecar, "ssh-add", "-l"], {
			stdout: "pipe",
			stderr: "pipe",
		});
		assert(keyList.exitCode === 0, "the SSH agent reaches the Git sidecar");

		const ssh = Bun.spawnSync([
			"docker",
			"exec",
			sidecar,
			"sh",
			"-lc",
			"ssh -o 'ProxyCommand=bun /tmp/git-bin/ssh-proxy.ts %h %p' -o PreferredAuthentications=none -o StrictHostKeyChecking=no -o UserKnownHostsFile=/tmp/ssh-known_hosts -o BatchMode=yes -T git@github.com",
		]);
		const sshOutput = `${ssh.stdout.toString()}${ssh.stderr.toString()}`;
		assert(
			ssh.exitCode !== 0 && sshOutput.includes("Permission denied"),
			"SSH reaches github.com through the egress proxy",
		);
	}

	const refused = await run("git config user.name attacker").then(
		() => null,
		(error: unknown) => (error instanceof Error ? error : new Error(String(error))),
	);
	assert(refused instanceof Error, "git config is refused by the broker");
	assert(refused.message.includes("not allowed"), "the refusal explains the policy");

	const container = names.container;
	const containerStatus = Bun.spawnSync(
		["docker", "exec", "--workdir", worktree, container, "git", "status", "--short"],
		{ stdout: "pipe", stderr: "pipe" },
	);
	if (containerStatus.exitCode !== 0) {
		console.error("container git stderr:", containerStatus.stderr.toString());
		console.error("container git stdout:", containerStatus.stdout.toString());
	}
	assert(containerStatus.exitCode === 0, "the container-side git wrapper reaches the broker");
	const containerRefusal = Bun.spawnSync(
		["docker", "exec", "--workdir", worktree, container, "git", "config", "user.name", "x"],
		{ stdout: "pipe", stderr: "pipe" },
	);
	assert(containerRefusal.exitCode !== 0, "the container-side wrapper refuses git config");

	const inside = Bun.spawnSync(
		[
			"docker",
			"exec",
			"--workdir",
			worktree,
			container,
			"bash",
			"-lc",
			'gitdir="$(/usr/bin/git rev-parse --git-dir)" && test -r "$gitdir" && test ! -w "$gitdir"',
		],
		{ stdout: "pipe", stderr: "pipe" },
	);
	assert(inside.exitCode === 0, ".git stays read-only for direct commands in the container");

	console.log("\nALL GIT BROKER CHECKS PASSED");
} finally {
	if (manager && environmentId) await manager.remove(environmentId).catch(() => {});
	rmSync(project, { recursive: true, force: true });
}
