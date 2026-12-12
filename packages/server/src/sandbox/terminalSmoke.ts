#!/usr/bin/env bun
/**
 * Real Docker smoke: a workspace terminal runs as a PTY around `docker exec -it`
 * and resize reaches the container TTY.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DockerSandboxEngine } from "./engine";
import { SandboxManager, type SandboxTarget } from "./manager";
import { SandboxStore } from "./store";
import { sandboxTerminalPty } from "./terminal";
import {
	closeSandboxTerminal,
	openSandboxTerminal,
	resizeSandboxTerminal,
	sandboxTerminalStatus,
	setSandboxTerminalPublisher,
	writeSandboxTerminal,
} from "./terminalSession";

const repo = new URL("../../../../", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const project = mkdtempSync(join(tempRoot, "terminal-project-"));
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
	sh(["git", "worktree", "add", "-b", "sandbox-test", worktree, "HEAD"]);

	const store = new SandboxStore(storePath);
	store.updateSettings({ enabled: true, network: { ...store.settings().network, mode: "none" } });
	manager = new SandboxManager({ engine: new DockerSandboxEngine(), store });
	const target: SandboxTarget = {
		workspaceId: "ws-terminal",
		projectId: "p-terminal",
		projectName: "Terminal fixture",
		worktreePath: worktree,
		projectPath: project,
		kind: "managed",
	};
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected a sandbox environment");
	environmentId = environment.id;

	const pty = await sandboxTerminalPty(manager, target, { cols: 80, rows: 24 });
	let output = "";
	const marker = "THINKRAIL_TERMINAL_OK";
	const done = new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`terminal timed out: ${output}`)), 20_000);
		pty.onData((data) => {
			output += data;
			if (output.includes(marker)) {
				clearTimeout(timer);
				resolve();
			}
		});
	});
	pty.write("printf '%s\\n' \"$THINKRAIL_TERMINAL_MARKER\"\n");
	pty.write(
		`export THINKRAIL_TERMINAL_MARKER=${marker}; printf '%s\\n' "$THINKRAIL_TERMINAL_MARKER"\n`,
	);
	await done;
	assert(output.includes(marker), "the terminal shell responds");

	pty.resize(100, 30);
	output = "";
	const resized = new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`resize timed out: ${output}`)), 20_000);
		pty.onData((data) => {
			output += data;
			if (output.includes("30 100")) {
				clearTimeout(timer);
				resolve();
			}
		});
	});
	pty.write("stty size\n");
	await resized;
	assert(output.includes("30 100"), "terminal resize reaches the container TTY");

	pty.kill();

	let status = sandboxTerminalStatus(manager, target);
	assert(status.state === "running", "the sandbox terminal status is running");
	let sandboxOutput = "";
	let activeId = "";
	let wake: (() => void) | null = null;
	setSandboxTerminalPublisher((channel, data) => {
		if (channel !== "sandbox.terminal.data") return;
		const push = data as { id?: string; data?: string };
		if (push.id !== activeId || typeof push.data !== "string") return;
		sandboxOutput += push.data;
		wake?.();
	});
	const opened = await openSandboxTerminal(manager, target, { cols: 80, rows: 24 });
	activeId = opened.id;
	assert(opened.created, "the sandbox terminal session is created");
	const sandboxMarker = "THINKRAIL_SANDBOX_TERMINAL_OK";
	const dataDone = new Promise<void>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`sandbox terminal timed out: ${sandboxOutput}`)),
			20_000,
		);
		wake = () => {
			if (!sandboxOutput.includes(sandboxMarker)) return;
			clearTimeout(timer);
			resolve();
		};
	});
	writeSandboxTerminal(opened.id, `printf '%s\\n' ${sandboxMarker}\n`);
	await dataDone;
	assert(
		sandboxOutput.includes(sandboxMarker),
		"sandbox terminal commands run inside the environment",
	);

	sandboxOutput = "";
	const resizedOpen = new Promise<void>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`sandbox resize timed out: ${sandboxOutput}`)),
			20_000,
		);
		wake = () => {
			if (!sandboxOutput.includes("30 100")) return;
			clearTimeout(timer);
			resolve();
		};
	});
	resizeSandboxTerminal(opened.id, 100, 30);
	writeSandboxTerminal(opened.id, "stty size\n");
	await resizedOpen;
	closeSandboxTerminal(opened.id);
	await manager.stop(environment.id);
	status = sandboxTerminalStatus(manager, target);
	assert(status.state === "not-running", "stopping the sandbox reports no running terminal");
	console.log("\nALL TERMINAL SANDBOX CHECKS PASSED");
} finally {
	if (manager && environmentId) await manager.remove(environmentId).catch(() => {});
	rmSync(project, { recursive: true, force: true });
}
