#!/usr/bin/env bun
/** Real Docker smoke: an installed extension's tool runs in the extension sidecar. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ExtensionSessionServices, ServerExtension } from "@thinkrail/extension-api/server";
import { SandboxExtensionHost } from "./extensionHost";

const repo = new URL("../../../../", import.meta.url).pathname;
const dataDir = mkdtempSync(join(tmpdir(), "thinkrail-ext-host-"));

function assert(condition: boolean, message: string): asserts condition {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

try {
	const root = join(repo, "extension-examples/palette");
	const entry = join(root, "server/index.ts");
	const host = new SandboxExtensionHost({ dataDir });
	try {
		const extension: ServerExtension = await host.load(entry, root);
		assert(
			extension.name === "@thinkrail/example-extension-palette",
			"the worker describes the extension",
		);
		const tools: Array<Parameters<ExtensionAPI["registerTool"]>[0]> = [];
		const pi = {
			registerTool: (tool: Parameters<ExtensionAPI["registerTool"]>[0]) => tools.push(tool),
		} as unknown as ExtensionAPI;
		const session = {
			setting: () => true,
			expectToolResponse: () => {},
			awaitToolResponse: async () => ({ kind: "abandoned" }),
			workspaceFiles: {
				check: async () => {},
				checkArtifacts: async () => [],
				ensureArtifactsDir: async () => {},
				scratchDir: "/tmp",
				artifactsDir: "/tmp",
			},
		} satisfies ExtensionSessionServices;
		const factories = [
			...(extension.extensions ?? []),
			...(extension.sessionExtensions?.(session) ?? []),
		];
		for (const factory of factories) await factory(pi);
		const tool = tools.find((candidate) => candidate.name === "color_palette");
		assert(tool !== undefined, "the host registers the extension tool");
		const result = await tool.execute(
			"call-1",
			{ base: "#3b82f6", harmony: "triadic" },
			undefined,
			() => {},
			{} as Parameters<NonNullable<typeof tool.execute>>[4],
		);
		assert(
			result.content.some((block) => block.type === "text" && block.text.includes("#3b82f6")),
			"the sidecar executes the extension tool",
		);
	} finally {
		host.stopAll();
	}
	console.log("\nALL EXTENSION HOST CHECKS PASSED");
} finally {
	rmSync(dataDir, { recursive: true, force: true });
}
