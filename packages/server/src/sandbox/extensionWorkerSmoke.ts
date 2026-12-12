#!/usr/bin/env bun
/** Build and exercise the sandboxed extension worker bundle without Docker. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildExtensionWorker } from "./extensionWorker";

const repo = new URL("../../../../", import.meta.url).pathname;
const outDir = mkdtempSync(join(tmpdir(), "thinkrail-ext-worker-"));

function assert(condition: boolean, message: string): asserts condition {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

function startWorker(bundlePath: string, env: Record<string, string> = {}) {
	const proc = Bun.spawn(["bun", bundlePath], {
		env: { ...process.env, ...env },
		stdin: "pipe",
		stdout: "pipe",
		stderr: "pipe",
	});
	let sequence = 0;
	let buffer = "";
	const waiters = new Map<number, (message: unknown) => void>();
	const reader = proc.stdout.getReader();
	void (async () => {
		const decoder = new TextDecoder();
		while (true) {
			const { done, value } = await reader.read();
			if (done) return;
			buffer += decoder.decode(value, { stream: true });
			let index = buffer.indexOf("\n");
			while (index >= 0) {
				const line = buffer.slice(0, index);
				buffer = buffer.slice(index + 1);
				try {
					const message = JSON.parse(line) as { id?: number };
					if (typeof message.id === "number") waiters.get(message.id)?.(message);
				} catch {}
				index = buffer.indexOf("\n");
			}
		}
	})();
	return {
		request(method: string, params: unknown) {
			const id = ++sequence;
			return new Promise<unknown>((resolve) => {
				waiters.set(id, resolve);
				proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
				proc.stdin.flush();
			});
		},
		stop() {
			proc.kill();
		},
		stderr: () => new Response(proc.stderr).text(),
	};
}

try {
	const { bundlePath } = await buildExtensionWorker(
		join(repo, "extension-examples/palette/server/index.ts"),
		outDir,
	);
	console.log(`bundle: ${bundlePath}`);
	const worker = startWorker(bundlePath, { THINKRAIL_EXTENSION_SESSION: "1" });
	try {
		const described = (await worker.request("session", {})) as {
			ok: boolean;
			result?: { tools?: Array<{ name: string }> };
			error?: string;
		};
		if (!described.ok) throw new Error(described.error);
		assert(
			described.result?.tools?.some((tool) => tool.name === "color_palette") === true,
			"the worker describes the extension tool",
		);
		const called = (await worker.request("call", {
			name: "color_palette",
			params: { base: "#3b82f6", harmony: "triadic" },
		})) as { ok: boolean; result?: { content?: Array<{ text?: string }> }; error?: string };
		if (!called.ok) throw new Error(called.error);
		assert(
			called.result?.content?.some((block) => block.text?.includes("#3b82f6")) === true,
			"the worker executes the extension tool",
		);
	} finally {
		worker.stop();
	}
	console.log("\nALL EXTENSION WORKER CHECKS PASSED");
} finally {
	rmSync(outDir, { recursive: true, force: true });
}
