import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type Executable = { execute: (...args: unknown[]) => Promise<unknown> };

import type { ToolRevealPush } from "@thinkrail/contracts";
import { thinkrailToolsExtension } from "./thinkrailTools";
import { setToolRevealPublisher } from "./toolReveal";

let dataDir = "";
let worktree = "";
let savedDataDir: string | undefined;
const pushes: ToolRevealPush[] = [];

function fakePi(): Map<string, Executable> {
	const tools = new Map<string, Executable>();
	const pi = {
		registerTool: (tool: { name: string; execute: Executable["execute"] }) =>
			tools.set(tool.name, tool),
	} as unknown as ExtensionAPI;
	thinkrailToolsExtension(pi);
	return tools;
}

beforeEach(() => {
	savedDataDir = process.env.THINKRAIL_DATA_DIR;
	dataDir = mkdtempSync(join(tmpdir(), "thinkrail-tools-data-"));
	worktree = mkdtempSync(join(tmpdir(), "thinkrail-tools-ws-"));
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

function context(extra: Record<string, unknown> = {}): ExtensionContext {
	return { cwd: worktree, ...extra } as unknown as ExtensionContext;
}

describe("thinkrail tools against a real workspace", () => {
	test("opens a file at a line and normalizes the path", async () => {
		const tools = fakePi();
		const result = (await tools
			.get("thinkrail_open_file")
			?.execute(
				"1",
				{ path: "./src/app.ts", line: 12, column: 3 },
				undefined,
				undefined,
				context(),
			)) as { details: unknown };
		expect(pushes).toEqual([
			{
				tool: "files",
				workspaceId: "w1",
				file: { path: "src/app.ts", line: 12, column: 3 },
			},
		]);
		expect(result.details).toMatchObject({ opened: "src/app.ts", line: 12, column: 3 });
	});

	test("opens a panel for the workspace", async () => {
		const tools = fakePi();
		await tools
			.get("thinkrail_open_tool")
			?.execute("1", { tool: "git" }, undefined, undefined, context());
		expect(pushes).toEqual([{ tool: "git", workspaceId: "w1" }]);
	});

	test("reports live usage and reveals the Context panel", async () => {
		const tools = fakePi();
		const ctx = context({
			model: { provider: "anthropic", id: "claude", name: "Claude" },
			thinkingLevel: "medium",
			getContextUsage: () => ({ tokens: 12_000, contextWindow: 200_000, percent: 6 }),
			sessionManager: {
				getEntries: () => [
					{
						type: "usage",
						usage: {
							input: 10,
							output: 5,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 15,
							cost: { total: 0.01 },
						},
					},
				],
			},
		});
		const result = (await tools
			.get("thinkrail_usage")
			?.execute("1", { show: true }, undefined, undefined, ctx)) as { details: unknown };
		expect(pushes).toEqual([{ tool: "context", workspaceId: "w1" }]);
		expect(result.details).toMatchObject({
			model: { provider: "anthropic", id: "claude", name: "Claude" },
			thinking: "medium",
			context: { tokens: 12_000, contextWindow: 200_000, percent: 6 },
			usage: { input: 10, output: 5, totalTokens: 15, cost: 0.01, reports: 1 },
		});
	});
});
