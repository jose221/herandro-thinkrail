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
			pi.registerTool({
				name: "rpc_progress",
				label: "RPC progress",
				description: "Probe progress and call ids",
				parameters: Type.Object({}),
				async execute(id, _params, _signal, onUpdate) {
					onUpdate?.({ content: [{ type: "text", text: "tick" }] });
					return { content: [{ type: "text", text: id }] };
				},
			});
			pi.registerTool({
				name: "rpc_cancel",
				label: "RPC cancel",
				description: "Probe cancellation",
				parameters: Type.Object({}),
				async execute(_id, _params, signal) {
					await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
					return { content: [{ type: "text", text: "aborted" }] };
				},
			});
		},
	],
	interactiveTools: {
		rpc_probe: {
			describeResponse: (_args, response) => "response:" + String(response),
		},
	},
	artifactTools: {
		rpc_probe: {
			presented: () => ["artifacts/a.md"],
			picked: async () => ["artifacts/b.md"],
		},
	},
	childExtensions: [
		(pi) => {
			pi.registerTool({
				name: "child_probe",
				label: "Child probe",
				description: "Probe the child worker",
				parameters: Type.Object({}),
				async execute() {
					return { content: [{ type: "text", text: "child" }] };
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
	let enabled = true;
	const session: ExtensionSessionServices = {
		setting: (key) => key === "enabled" && enabled,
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
		const context = {
			cwd: worktree,
			hasUI: true,
			ui: { notify: (message: string) => notified.push(message) },
		} as unknown as Parameters<NonNullable<typeof tool.execute>>[4];
		const result = await tool.execute("call-1", { text: "hello" }, undefined, () => {}, context);
		assert(
			result.content.some((block) => block.type === "text" && block.text === "true"),
			"workspaceFiles and setting RPCs reach the host",
		);
		assert(ensured[0] === worktree, "the worker receives the session cwd");
		assert(notified[0] === "probe hello", "ctx.ui reaches the host");

		enabled = false;
		await host.updateSettings();
		const updated = await tool.execute("call-1b", { text: "again" }, undefined, () => {}, context);
		assert(
			updated.content.some((block) => block.type === "text" && block.text === "false"),
			"live setting changes reach a running session worker",
		);

		const progressTool = tools.find((candidate) => candidate.name === "rpc_progress");
		assert(progressTool !== undefined, "the progress tool is registered");
		const updates: unknown[] = [];
		const progress = await progressTool.execute(
			"call-2",
			{},
			undefined,
			(update) => updates.push(update),
			context,
		);
		assert(updates.length === 1, "tool updates cross the worker RPC");
		assert(
			progress.content.some((block) => block.type === "text" && block.text === "call-2"),
			"the worker receives the host tool call id",
		);

		const cancelTool = tools.find((candidate) => candidate.name === "rpc_cancel");
		assert(cancelTool !== undefined, "the cancellation tool is registered");
		const controller = new AbortController();
		const pending = cancelTool.execute("call-3", {}, controller.signal, undefined, context);
		setTimeout(() => controller.abort(), 50);
		const cancelled = await pending;
		assert(
			cancelled.content.some((block) => block.type === "text" && block.text === "aborted"),
			"tool cancellation reaches the worker",
		);

		const interactive = extension.interactiveTools?.rpc_probe;
		assert(interactive !== undefined, "interactive tools are proxied");
		assert(
			(await interactive.describeResponse?.({}, "ok")) === "response:ok",
			"interactive responses cross the worker RPC",
		);
		const artifacts = extension.artifactTools?.rpc_probe;
		assert(artifacts !== undefined, "artifact tools are proxied");
		assert(
			(await artifacts.presented?.({}, {}))?.[0] === "artifacts/a.md",
			"artifact presented paths cross the worker RPC",
		);
		assert(
			(await artifacts.picked?.({}, {}))?.[0] === "artifacts/b.md",
			"artifact picked paths cross the worker RPC",
		);

		const childTools: Array<Parameters<ExtensionAPI["registerTool"]>[0]> = [];
		const childPi = {
			registerTool: (tool: Parameters<ExtensionAPI["registerTool"]>[0]) => childTools.push(tool),
		} as unknown as ExtensionAPI;
		for (const factory of extension.childExtensions ?? []) await factory(childPi);
		const childTool = childTools.find((candidate) => candidate.name === "child_probe");
		assert(childTool !== undefined, "child extensions register through the worker");
		const childResult = await childTool.execute("child-1", {}, undefined, () => {}, {
			cwd: worktree,
			hasUI: true,
			ui: { notify: () => {} },
		} as unknown as Parameters<NonNullable<typeof childTool.execute>>[4]);
		assert(
			childResult.content.some((block) => block.type === "text" && block.text === "child"),
			"child extension tools execute in the worker",
		);
	} finally {
		host.stopAll();
	}
	console.log("\nALL EXTENSION RPC CHECKS PASSED");
} finally {
	rmSync(root, { recursive: true, force: true });
}
