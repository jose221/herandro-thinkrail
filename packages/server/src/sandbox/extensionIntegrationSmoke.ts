#!/usr/bin/env bun
/** Real Docker smoke: an installed folder extension loads through the worker host. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { installedExtensions, serverExtensions, startInstalledExtensions } from "../extensions";
import { SandboxExtensionHost } from "./extensionHost";

const repo = new URL("../../../../", import.meta.url).pathname;
const dataDir = mkdtempSync(join(tmpdir(), "thinkrail-ext-integration-"));
const palette = join(repo, "extension-examples/palette");

function assert(condition: boolean, message: string): asserts condition {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

try {
	writeFileSync(
		join(dataDir, "extensions.json"),
		`${JSON.stringify({ extensions: [palette] }, null, "\t")}\n`,
	);
	const host = new SandboxExtensionHost({ dataDir });
	const stop = startInstalledExtensions({
		dataDir,
		onChange: () => {},
		loadServer: (entry, root) => host.load(entry, root),
	});
	try {
		for (let attempt = 0; attempt < 600; attempt += 1) {
			if (installedExtensions()?.servers().length) break;
			await Bun.sleep(100);
		}
		if (!installedExtensions()?.servers().length) {
			console.error(
				"extension records:",
				installedExtensions()
					?.records()
					.map(({ source, state, error }) => ({ source, state, error })),
			);
		}
		assert(
			(installedExtensions()?.servers().length ?? 0) > 0,
			"the installed extension loads through the worker",
		);
		const entry = serverExtensions().find(
			(candidate) => candidate.extension.name === "@thinkrail/example-extension-palette",
		);
		assert(entry !== undefined, "the worker extension is registered in the host registry");
		const tools: Array<Parameters<ExtensionAPI["registerTool"]>[0]> = [];
		const pi = {
			registerTool: (tool: Parameters<ExtensionAPI["registerTool"]>[0]) => tools.push(tool),
		} as unknown as ExtensionAPI;
		for (const factory of entry.extension.extensions) await factory(pi);
		for (const factory of entry.extension.sessionExtensions?.({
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
		}) ?? []) {
			await factory(pi);
		}
		const tool = tools.find((candidate) => candidate.name === "color_palette");
		assert(tool !== undefined, "the host exposes the worker tool");
		const result = await tool.execute(
			"call-1",
			{ base: "#3b82f6", harmony: "triadic" },
			undefined,
			() => {},
			{} as Parameters<NonNullable<typeof tool.execute>>[4],
		);
		assert(
			result.content.some((block) => block.type === "text" && block.text.includes("#3b82f6")),
			"the worker tool runs through the host registry",
		);
	} finally {
		stop();
		host.stopAll();
	}
	console.log("\nALL EXTENSION INTEGRATION CHECKS PASSED");
} finally {
	rmSync(dataDir, { recursive: true, force: true });
}
