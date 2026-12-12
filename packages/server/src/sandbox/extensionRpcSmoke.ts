#!/usr/bin/env bun
/** Real Docker smoke: session services and ctx.ui cross the extension worker RPC. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ExtensionSessionServices } from "@thinkrail/extension-api/server";
import { SandboxExtensionHost } from "./extensionHost";

const root = mkdtempSync(join(tmpdir(), "thinkrail-ext-rpc-"));
const dataDir = join(root, "data");
const worktree = join(root, "worktree");
const extensionRoot = join(root, "extension");
const scratchDir = join(worktree, ".thinkrail/context");

function assert(condition: boolean, message: string): asserts condition {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

try {
	mkdirSync(join(extensionRoot, "server"), { recursive: true });
	mkdirSync(scratchDir, { recursive: true });
	writeFileSync(
		join(extensionRoot, "package.json"),
		`${JSON.stringify(
			{
				name: "fixture-rpc",
				version: "1.0.0",
				thinkrail: { api: "1.0", server: "./server/index.ts", title: "RPC fixture" },
			},
			null,
			"\t",
		)}\n`,
	);
	writeFileSync(
		join(extensionRoot, "server/index.ts"),
		`import { defineServerExtension } from "@thinkrail/extension-api/server";
import { Type } from "typebox";

export default defineServerExtension({
	name: "fixture-rpc",
	extensions: [],
	sessionExtensions: (session) => [
		(pi) => {
			pi.registerTool({
				name: "rpc_probe",
				label: "RPC probe",
				description: "Probe session services",
				parameters: Type.Object({ text: Type.String() }),
				async execute(_id, params, _signal, _onUpdate, ctx) {
					await session.workspaceFiles.ensureArtifactsDir(ctx.cwd);
					await ctx.ui.notify("probe " + params.text);
					return {
						content: [{ type: "text", text: String(session.setting("enabled")) }],
					};
				},
			});
		},
	],
	settings: { enabled: { type: "boolean", default: true } },
});
`,
	);
	const notified: string[] = [];
	const ensured: string[] = [];
	const session: ExtensionSessionServices = {
		setting: (key) => key === "enabled",
		expectToolResponse: () => {},
		awaitToolResponse: async () => ({ kind: "abandoned" }),
		workspaceFiles: {
			check: async () => {},
			checkArtifacts: async () => [],
			ensureArtifactsDir: async (cwd) => {
				ensured.push(cwd);
			},
			scratchDir,
			artifactsDir: join(scratchDir, "artifacts"),
		},
	};
	const host = new SandboxExtensionHost({ dataDir });
	try {
		const extension = await host.load(join(extensionRoot, "server/index.ts"), extensionRoot);
		const tools: Array<Parameters<ExtensionAPI["registerTool"]>[0]> = [];
		const pi = {
			registerTool: (tool: Parameters<ExtensionAPI["registerTool"]>[0]) => tools.push(tool),
		} as unknown as ExtensionAPI;
		for (const factory of extension.extensions) await factory(pi);
		for (const factory of extension.sessionExtensions?.(session) ?? []) await factory(pi);
		const tool = tools.find((candidate) => candidate.name === "rpc_probe");
		assert(tool !== undefined, "the session tool is registered");
		const result = await tool.execute("call-1", { text: "hello" }, undefined, () => {}, {
			cwd: worktree,
			hasUI: true,
			ui: { notify: (message: string) => notified.push(message) },
		} as unknown as Parameters<NonNullable<typeof tool.execute>>[4]);
		console.log("result", result);
		assert(
			result.content.some((block) => block.type === "text" && block.text === "true"),
			"workspaceFiles and setting RPCs reach the host",
		);
		assert(ensured[0] === worktree, "the worker receives the session cwd");
		assert(notified[0] === "probe hello", "ctx.ui reaches the host");
	} finally {
		host.stopAll();
	}
	console.log("\nALL EXTENSION RPC CHECKS PASSED");
} finally {
	rmSync(root, { recursive: true, force: true });
}
