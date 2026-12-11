#!/usr/bin/env bun
/**
 * Real Docker smoke: an MCP stdio server runs inside the sandbox and pi's
 * MCP client reaches it through the sandbox transport.
 * Run with `bun sandbox/mcp-smoke.ts` while Docker is running.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { McpClient } from "@earendil-works/pi-mcp";
import { DockerSandboxEngine } from "./engine";
import { SandboxManager, type SandboxTarget } from "./manager";
import { sandboxMcpTransport } from "./mcp";
import { SandboxStore } from "./store";

const repo = new URL("../../../../", import.meta.url).pathname;
const tempRoot = join(repo, "sandbox", ".tmp");
mkdirSync(tempRoot, { recursive: true });
const project = mkdtempSync(join(tempRoot, "mcp-project-"));
const worktree = join(project, "worktree");
const storePath = join(project, "sandbox.json");

function sh(args: string[], cwd = project): string {
	const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe" });
	const out = result.stdout.toString().trim();
	const err = result.stderr.toString().trim();
	if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${err || out}`);
	return out;
}

function assert(condition: boolean, message: string): void {
	if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
	console.log(`ok: ${message}`);
}

const MCP_SERVER = `
import readline from "node:readline";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
	let message;
	try { message = JSON.parse(line); } catch { return; }
	if (message.method === "initialize") {
		send({
			jsonrpc: "2.0",
			id: message.id,
			result: {
				protocolVersion: message.params.protocolVersion,
				capabilities: { tools: {} },
				serverInfo: { name: "sandbox-fixture", version: "1.0.0" },
			},
		});
		return;
	}
	if (message.method === "tools/list") {
		send({
			jsonrpc: "2.0",
			id: message.id,
			result: {
				tools: [
					{
						name: "echo",
						description: "Echo text from inside the sandbox",
						inputSchema: { type: "object", properties: { text: { type: "string" } } },
					},
				],
			},
		});
		return;
	}
	if (message.method === "tools/call") {
		send({
			jsonrpc: "2.0",
			id: message.id,
			result: { content: [{ type: "text", text: String(message.params.arguments?.text ?? "") }] },
		});
		return;
	}
	if (message.id !== undefined) {
		send({ jsonrpc: "2.0", id: message.id, result: {} });
	}
});
`;

console.log(`project: ${project}`);
let manager: SandboxManager | undefined;
let environmentId: string | undefined;
try {
	sh(["git", "init", "-q"]);
	sh(["git", "config", "user.email", "sandbox@test"]);
	sh(["git", "config", "user.name", "Sandbox Test"]);
	writeFileSync(join(project, "README.md"), "hello\n");
	writeFileSync(join(project, "mcp-server.mjs"), MCP_SERVER);
	sh(["git", "add", "README.md", "mcp-server.mjs"]);
	sh(["git", "commit", "-qm", "init"]);
	sh(["git", "worktree", "add", "-b", "sandbox-test", worktree, "HEAD"]);
	writeFileSync(join(worktree, "mcp-server.mjs"), MCP_SERVER);

	const store = new SandboxStore(storePath);
	store.updateSettings({ enabled: true, network: { ...store.settings().network, mode: "none" } });
	manager = new SandboxManager({ engine: new DockerSandboxEngine(), store });
	const target: SandboxTarget = {
		workspaceId: "ws-mcp",
		projectId: "p-mcp",
		projectName: "MCP fixture",
		worktreePath: worktree,
		projectPath: project,
		kind: "managed",
	};
	const environment = await manager.ensureEnvironment(target);
	if (!environment) throw new Error("expected a sandbox environment");
	environmentId = environment.id;
	assert(environment.state === "running", "sandbox environment is running");

	const transport = sandboxMcpTransport(manager, target)(
		{
			name: "fixture",
			config: { command: "node", args: ["mcp-server.mjs"] },
			source: "global",
		},
		worktree,
		undefined,
	);
	const client = new McpClient({ name: "thinkrail-smoke", version: "1.0.0" });
	try {
		await client.connect(transport);
		assert(
			client.serverInfo?.name === "sandbox-fixture",
			"MCP server initialized inside the sandbox",
		);
		const tools = await client.listTools();
		assert(
			tools.some((tool) => tool.name === "echo"),
			"MCP tools are listed",
		);
		const usage = (await manager.usages("ws-mcp"))[0];
		assert(
			usage?.processes.some((entry) => entry.kind === "mcp") === true,
			"usage attributes the MCP process inside the container",
		);
		const result = await client.callTool("echo", { text: "inside" });
		const content = Array.isArray(result.content) ? result.content[0] : undefined;
		assert(
			content?.type === "text" && content.text === "inside",
			"MCP tool calls return through the sandbox transport",
		);
	} finally {
		await client.close();
	}

	console.log("\nALL MCP SANDBOX CHECKS PASSED");
} finally {
	if (manager && environmentId) await manager.remove(environmentId).catch(() => {});
	rmSync(project, { recursive: true, force: true });
}
