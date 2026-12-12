import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { ServerExtension } from "@thinkrail/extension-api/server";
import { Type } from "typebox";
import { buildExtensionWorker } from "./extensionWorker";

type ToolDefinition = Parameters<ExtensionAPI["registerTool"]>[0];
type ToolExecute = NonNullable<ToolDefinition["execute"]>;

interface WorkerTool {
	name: string;
	label: string;
	description: string;
	parameters: unknown;
	promptSnippet?: string;
	source: "global" | "session";
}

interface WorkerCommand {
	name: string;
	description?: string;
	argumentHint?: string;
}

interface WorkerDescription {
	name: string;
	title?: string;
	description?: string;
	settings?: ServerExtension["settings"];
	skillPackages?: string[];
	tools: WorkerTool[];
	commands: WorkerCommand[];
	events: string[];
}

interface WorkerClient {
	request(method: string, params: unknown): Promise<unknown>;
	stop(): void;
}

function startClient(name: string, bundlePath: string, root: string, image: string): WorkerClient {
	const uid = process.getuid?.() ?? 1000;
	const gid = process.getgid?.() ?? 1000;
	const proc = Bun.spawn(
		[
			"docker",
			"run",
			"-i",
			"--rm",
			"--name",
			name,
			"--network",
			"none",
			"--user",
			`${uid}:${gid}`,
			"--cap-drop=ALL",
			"--security-opt",
			"no-new-privileges",
			"--read-only",
			"--tmpfs",
			"/tmp:rw,noexec,nosuid,size=256m",
			"--mount",
			`type=bind,src=${root},dst=${root},ro`,
			"--mount",
			`type=bind,src=${bundlePath},dst=/tmp/worker.mjs,ro`,
			"--workdir",
			root,
			"--env",
			`THINKRAIL_EXTENSION_CWD=${root}`,
			"--env",
			"THINKRAIL_EXTENSION_SCRATCH=/tmp",
			"--env",
			"THINKRAIL_EXTENSION_ARTIFACTS=/tmp",
			"--entrypoint",
			"bun",
			image,
			"/tmp/worker.mjs",
		],
		{ stdin: "pipe", stdout: "pipe", stderr: "pipe" },
	);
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
		request(method, params) {
			const id = ++sequence;
			return new Promise((resolve) => {
				waiters.set(id, resolve);
				proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
				proc.stdin.flush();
			});
		},
		stop() {
			proc.kill();
			Bun.spawnSync(["docker", "rm", "-f", name], { stdout: "ignore", stderr: "ignore" });
		},
	};
}

function safePayload(value: unknown): unknown {
	const seen = new WeakSet<object>();
	return JSON.parse(
		JSON.stringify(value, (_key, entry: unknown) => {
			if (typeof entry === "function" || typeof entry === "symbol") return undefined;
			if (typeof entry === "object" && entry !== null) {
				if (seen.has(entry)) return undefined;
				seen.add(entry);
			}
			return entry;
		}) ?? "null",
	) as unknown;
}

function proxyFactory(
	client: WorkerClient,
	tools: readonly WorkerTool[],
	commands: readonly WorkerCommand[],
	events: readonly string[],
): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		for (const tool of tools) {
			pi.registerTool({
				name: tool.name,
				label: tool.label,
				description: tool.description,
				parameters: Type.Unsafe(tool.parameters ?? { type: "object" }),
				...(tool.promptSnippet ? { promptSnippet: tool.promptSnippet } : {}),
				execute: async (_toolCallId, params) => {
					const response = (await client.request("call", {
						name: tool.name,
						params,
					})) as { ok: boolean; result?: unknown; error?: string };
					if (!response.ok) throw new Error(response.error ?? "Extension tool failed");
					return response.result as Awaited<ReturnType<ToolExecute>>;
				},
			} as ToolDefinition);
		}
		for (const command of commands) {
			pi.registerCommand(command.name, {
				...(command.description ? { description: command.description } : {}),
				...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
				handler: async (args) => {
					await client.request("command", { name: command.name, args });
				},
			});
		}
		if (events.length > 0) {
			const registerEvent = pi.on.bind(pi) as (
				event: string,
				handler: (payload: unknown, ctx: unknown) => Promise<unknown>,
			) => () => void;
			for (const event of events) {
				registerEvent(event, async (payload: unknown) => {
					const response = (await client.request("event", {
						name: event,
						payload: safePayload(payload),
					})) as { ok: boolean; result?: unknown; error?: string };
					if (!response.ok) throw new Error(response.error ?? "Extension hook failed");
					return response.result;
				});
			}
		}
	};
}

/** One isolated worker sidecar per installed extension; tools are proxied to the host. */
export class SandboxExtensionHost {
	private readonly dataDir: string;
	private readonly image: string;
	private readonly workers = new Map<string, WorkerClient>();

	constructor(options: { dataDir: string; image?: string }) {
		this.dataDir = options.dataDir;
		this.image = options.image ?? "thinkrail/sandbox-base:1";
	}

	async load(entry: string, root: string): Promise<ServerExtension> {
		const hash = createHash("sha1").update(`${entry}:${Date.now()}`).digest("hex").slice(0, 20);
		const outDir = join(this.dataDir, "sandbox-ext", hash);
		mkdirSync(outDir, { recursive: true });
		const { bundlePath } = await buildExtensionWorker(entry, outDir);
		const name = `tr-sandbox-ext-${hash}`;
		const client = startClient(name, bundlePath, root, this.image);
		this.workers.set(hash, client);
		try {
			const response = (await client.request("describe", {})) as {
				ok: boolean;
				result?: WorkerDescription;
				error?: string;
			};
			if (!response.ok || !response.result) {
				throw new Error(response.error ?? "Extension worker did not describe itself");
			}
			const description = response.result;
			const global = description.tools.filter((tool) => tool.source === "global");
			const session = description.tools.filter((tool) => tool.source === "session");
			const commands = description.commands ?? [];
			const events = description.events ?? [];
			const globalFactory = proxyFactory(client, global, commands, events);
			const sessionFactory = proxyFactory(client, session, [], []);
			return {
				name: description.name,
				...(description.title ? { title: description.title } : {}),
				...(description.description ? { description: description.description } : {}),
				...(description.settings ? { settings: description.settings } : {}),
				...(description.skillPackages ? { skillPackages: description.skillPackages } : {}),
				extensions:
					global.length > 0 || commands.length > 0 || events.length > 0 ? [globalFactory] : [],
				...(session.length > 0 ? { sessionExtensions: () => [sessionFactory] } : {}),
			};
		} catch (error) {
			client.stop();
			this.workers.delete(hash);
			rmSync(outDir, { recursive: true, force: true });
			throw error;
		}
	}

	stopAll(): void {
		for (const worker of this.workers.values()) worker.stop();
		this.workers.clear();
	}
}
