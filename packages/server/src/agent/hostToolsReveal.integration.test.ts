import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type Executable = { execute: (...args: unknown[]) => Promise<unknown> };

import type { ToolRevealPush } from "@thinkrail/contracts";
import { debugToolsExtension } from "./debugTools";
import { gitControlToolsExtension } from "./gitControlTools";
import { setToolRevealPublisher } from "./toolReveal";

let dataDir = "";
let worktree = "";
let savedDataDir: string | undefined;
const pushes: ToolRevealPush[] = [];

function fakePi(register: (pi: ExtensionAPI) => void): Map<string, Executable> {
	const tools = new Map<string, Executable>();
	const pi = {
		registerTool: (tool: { name: string; execute: Executable["execute"] }) =>
			tools.set(tool.name, tool),
	} as unknown as ExtensionAPI;
	register(pi);
	return tools;
}

beforeEach(() => {
	savedDataDir = process.env.THINKRAIL_DATA_DIR;
	dataDir = mkdtempSync(join(tmpdir(), "thinkrail-reveal-data-"));
	worktree = mkdtempSync(join(tmpdir(), "thinkrail-reveal-ws-"));
	process.env.THINKRAIL_DATA_DIR = dataDir;
	writeFileSync(
		join(dataDir, "projects.json"),
		JSON.stringify([{ id: "p1", name: "Project", path: worktree, slug: "project", lastOpened: 1 }]),
	);
	writeFileSync(
		join(dataDir, "workspaces.json"),
		JSON.stringify([
			{ id: "w1", projectId: "p1", name: "w1", worktreePath: worktree, createdAt: 1 },
		]),
	);
	mkdirSync(join(worktree, "src"), { recursive: true });
	writeFileSync(join(worktree, "src", "app.ts"), "export const app = 1;\n");
	for (const args of [
		["git", "init", "-q", "-b", "main"],
		["git", "config", "user.email", "test@thinkrail.test"],
		["git", "config", "user.name", "Test"],
		["git", "add", "-A"],
		["git", "commit", "-qm", "init"],
	]) {
		Bun.spawnSync(args, { cwd: worktree });
	}
	pushes.length = 0;
	setToolRevealPublisher((push) => pushes.push(push));
});

afterEach(() => {
	setToolRevealPublisher(null);
	if (savedDataDir === undefined) delete process.env.THINKRAIL_DATA_DIR;
	else process.env.THINKRAIL_DATA_DIR = savedDataDir;
	rmSync(dataDir, { recursive: true, force: true });
	rmSync(worktree, { recursive: true, force: true });
});

const ctx = (): ExtensionContext => ({ cwd: worktree }) as unknown as ExtensionContext;

describe("host tools reveal their panel", () => {
	test("a breakpoint change reveals the Debug panel", async () => {
		const tools = fakePi(debugToolsExtension);
		await tools
			.get("debug_add_breakpoint")
			?.execute("1", { path: "src/app.ts", line: 1 }, undefined, undefined, ctx());
		expect(pushes).toContainEqual({ tool: "debug", workspaceId: "w1" });
	});

	test("reading git status reveals the Git panel", async () => {
		const tools = fakePi(gitControlToolsExtension);
		const result = (await tools
			.get("git_control_status")
			?.execute("1", {}, undefined, undefined, ctx())) as { details: unknown };
		expect(result.details).toMatchObject({ branch: "main" });
		expect(pushes).toContainEqual({ tool: "git", workspaceId: "w1" });
	});
});
