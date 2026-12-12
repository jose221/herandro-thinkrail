import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, sep } from "node:path";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { ExtensionSessionServices, ServerExtension } from "@thinkrail/extension-api/server";
import { Type } from "typebox";
import { buildExtensionWorker } from "./extensionWorker";

type ToolDefinition = Parameters<ExtensionAPI["registerTool"]>[0];
type ToolExecute = NonNullable<ToolDefinition["execute"]>;
type ToolContext = Parameters<ToolExecute>[4];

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
	interactiveTools?: string[];
	artifactTools?: string[];
}

interface WorkerClient {
	request(method: string, params: unknown): Promise<unknown>;
	stop(): void;
}

interface ClientCallbacks {
	contexts: Map<string, unknown>;
	api: { current: ExtensionAPI | null };
	session?: ExtensionSessionServices;
}

type ContextRecord = Record<string, unknown> & {
	ui?: Record<string, unknown>;
	sessionManager?: Record<string, unknown>;
};

function worktreeOf(scratchDir: string): string | null {
	const marker = `${sep}.thinkrail${sep}`;
	const index = scratchDir.indexOf(marker);
	return index > 0 ? scratchDir.slice(0, index) : null;
}

function startClient(
	name: string,
	bundlePath: string,
	root: string,
	image: string,
	options: {
		worktree?: string;
		session?: ExtensionSessionServices;
		extraEnv?: Record<string, string>;
	},
): { client: WorkerClient; callbacks: ClientCallbacks } {
	const uid = process.getuid?.() ?? 1000;
	const gid = process.getgid?.() ?? 1000;
	const callbacks: ClientCallbacks = {
		contexts: new Map(),
		api: { current: null },
		...(options.session ? { session: options.session } : {}),
	};
	const mounts = [
		`type=bind,src=${root},dst=${root},ro`,
		`type=bind,src=${bundlePath},dst=/tmp/worker.mjs,ro`,
	];
	if (options.worktree && options.worktree !== root) {
		mounts.push(`type=bind,src=${options.worktree},dst=${options.worktree}`);
	}
	const env = Object.entries(options.extraEnv ?? {}).flatMap(([key, value]) => [
		"--env",
		`${key}=${value}`,
	]);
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
			...mounts.flatMap((mount) => ["--mount", mount]),
			"--workdir",
			options.worktree ?? root,
			"--env",
			`THINKRAIL_EXTENSION_CWD=${options.worktree ?? root}`,
			...env,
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
				let message: Record<string, unknown> | null = null;
				try {
					message = JSON.parse(line) as Record<string, unknown>;
				} catch {}
				if (message && typeof message.method === "string") {
					const id = message.id;
					void handleRequest(message.method, message.params).then(
						(result) => {
							if (id !== undefined)
								proc.stdin.write(`${JSON.stringify({ id, ok: true, result })}\n`);
						},
						(error: unknown) => {
							if (id !== undefined) {
								proc.stdin.write(
									`${JSON.stringify({
										id,
										ok: false,
										error: error instanceof Error ? error.message : String(error),
									})}\n`,
								);
							}
						},
					);
				} else if (message && typeof message.id === "number") {
					waiters.get(message.id)?.(message);
				}
				index = buffer.indexOf("\n");
			}
		}
	})();

	async function handleRequest(method: string, params: unknown): Promise<unknown> {
		const payload = (params ?? {}) as Record<string, unknown>;
		if (method === "ctx") {
			const callId = String(payload.callId ?? "");
			const context = callbacks.contexts.get(callId) as ContextRecord | undefined;
			if (!context) throw new Error("Unknown extension call context");
			const name = String(payload.name ?? "");
			const args = Array.isArray(payload.args) ? payload.args : [];
			const [head, ...rest] = name.split(".");
			const target =
				head === "ui" ? context.ui : head === "sessionManager" ? context.sessionManager : context;
			if (!target) throw new Error(`Extension context has no ${head}`);
			const key = head === "ui" || head === "sessionManager" ? rest.join(".") : name;
			const fn = target[key];
			if (typeof fn !== "function") throw new Error(`Extension context has no ${name}`);
			return await (fn as (...values: unknown[]) => unknown).apply(target, args);
		}
		if (method === "session") {
			const session = callbacks.session;
			if (!session) throw new Error("No extension session is attached");
			const name = String(payload.name ?? "");
			const args = Array.isArray(payload.args) ? payload.args : [];
			if (name === "setting") return session.setting(String(args[0]));
			if (name === "expectToolResponse") {
				session.expectToolResponse(String(args[0]));
				return undefined;
			}
			if (name === "awaitToolResponse")
				return session.awaitToolResponse(String(args[0]), undefined);
			if (name === "workspaceFiles.check")
				return session.workspaceFiles.check(String(args[0]), String(args[1]));
			if (name === "workspaceFiles.checkArtifacts")
				return session.workspaceFiles.checkArtifacts(args[0] as string[], String(args[1]));
			if (name === "workspaceFiles.ensureArtifactsDir")
				return session.workspaceFiles.ensureArtifactsDir(String(args[0]));
			throw new Error(`Unknown extension session service: ${name}`);
		}
		if (method === "api") {
			const api = callbacks.api.current;
			if (!api) throw new Error("No extension API is attached");
			const name = String(payload.name ?? "");
			const args = Array.isArray(payload.args) ? payload.args : [];
			const fn = (api as unknown as Record<string, unknown>)[name];
			if (typeof fn !== "function") throw new Error(`Extension API has no ${name}`);
			return await (fn as (...values: unknown[]) => unknown).apply(api, args);
		}
		throw new Error(`Unknown extension worker request: ${method}`);
	}

	return {
		callbacks,
		client: {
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
	callbacks: ClientCallbacks,
	tools: readonly WorkerTool[],
	commands: readonly WorkerCommand[],
	events: readonly string[],
): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		callbacks.api.current = pi;
		for (const tool of tools) {
			pi.registerTool({
				name: tool.name,
				label: tool.label,
				description: tool.description,
				parameters: Type.Unsafe(tool.parameters ?? { type: "object" }),
				...(tool.promptSnippet ? { promptSnippet: tool.promptSnippet } : {}),
				execute: async (_toolCallId, params, _signal, _onUpdate, ctx) => {
					const callId = randomUUID();
					callbacks.contexts.set(callId, ctx);
					try {
						const response = (await client.request("call", {
							callId,
							cwd: ctx.cwd,
							name: tool.name,
							params,
						})) as { ok: boolean; result?: unknown; error?: string };
						if (!response.ok) throw new Error(response.error ?? "Extension tool failed");
						return response.result as Awaited<ReturnType<ToolExecute>>;
					} finally {
						callbacks.contexts.delete(callId);
					}
				},
			} as ToolDefinition);
		}
		for (const command of commands) {
			pi.registerCommand(command.name, {
				...(command.description ? { description: command.description } : {}),
				...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
				handler: async (args, ctx) => {
					const callId = randomUUID();
					callbacks.contexts.set(callId, ctx);
					try {
						const response = (await client.request("command", {
							callId,
							cwd: ctx.cwd,
							name: command.name,
							args,
						})) as { ok: boolean; error?: string };
						if (!response.ok) throw new Error(response.error ?? "Extension command failed");
					} finally {
						callbacks.contexts.delete(callId);
					}
				},
			});
		}
		if (events.length > 0) {
			const registerEvent = pi.on.bind(pi) as (
				event: string,
				handler: (payload: unknown, ctx: unknown) => Promise<unknown>,
			) => () => void;
			for (const event of events) {
				registerEvent(event, async (payload: unknown, ctx: unknown) => {
					const callId = randomUUID();
					callbacks.contexts.set(callId, ctx as ToolContext);
					try {
						const response = (await client.request("event", {
							callId,
							cwd: (ctx as { cwd?: string }).cwd,
							name: event,
							payload: safePayload(payload),
						})) as { ok: boolean; result?: unknown; error?: string };
						if (!response.ok) throw new Error(response.error ?? "Extension hook failed");
						return response.result;
					} finally {
						callbacks.contexts.delete(callId);
					}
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
	private readonly bundles = new Map<string, string>();

	constructor(options: { dataDir: string; image?: string }) {
		this.dataDir = options.dataDir;
		this.image = options.image ?? "thinkrail/sandbox-base:1";
	}

	private async bundle(entry: string, root: string): Promise<string> {
		const key = `${entry}\0${root}`;
		const existing = this.bundles.get(key);
		if (existing) return existing;
		const hash = createHash("sha1").update(key).digest("hex").slice(0, 20);
		const outDir = join(this.dataDir, "sandbox-ext", hash);
		mkdirSync(outDir, { recursive: true });
		const { bundlePath } = await buildExtensionWorker(entry, outDir);
		this.bundles.set(key, bundlePath);
		return bundlePath;
	}

	async load(entry: string, root: string): Promise<ServerExtension> {
		const bundlePath = await this.bundle(entry, root);
		const hash = createHash("sha1").update(`${entry}:${Date.now()}`).digest("hex").slice(0, 20);
		const name = `tr-sandbox-ext-${hash}`;
		const { client, callbacks } = startClient(name, bundlePath, root, this.image, {
			extraEnv: {
				THINKRAIL_EXTENSION_SCRATCH: "/tmp",
				THINKRAIL_EXTENSION_ARTIFACTS: "/tmp",
			},
		});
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
			const sessionTools = description.tools.filter((tool) => tool.source === "session");
			const commands = description.commands ?? [];
			const events = description.events ?? [];
			const globalFactory = proxyFactory(client, callbacks, global, commands, events);
			return {
				name: description.name,
				...(description.title ? { title: description.title } : {}),
				...(description.description ? { description: description.description } : {}),
				...(description.settings ? { settings: description.settings } : {}),
				...(description.skillPackages ? { skillPackages: description.skillPackages } : {}),
				extensions:
					global.length > 0 || commands.length > 0 || events.length > 0 ? [globalFactory] : [],
				...(sessionTools.length > 0
					? {
							sessionExtensions: (session) => [
								async (pi) => {
									if (!session.workspaceFiles.scratchDir) return;
									const sessionBundle = await this.bundle(entry, root);
									const sessionHash = createHash("sha1")
										.update(`${entry}:${Date.now()}:${randomUUID()}`)
										.digest("hex")
										.slice(0, 20);
									const sessionName = `tr-sandbox-ext-${sessionHash}`;
									const worktree = worktreeOf(session.workspaceFiles.scratchDir);
									const started = startClient(sessionName, sessionBundle, root, this.image, {
										...(worktree ? { worktree } : {}),
										session,
										extraEnv: {
											THINKRAIL_EXTENSION_SESSION: "1",
											THINKRAIL_EXTENSION_SCRATCH: session.workspaceFiles.scratchDir,
											THINKRAIL_EXTENSION_ARTIFACTS: session.workspaceFiles.artifactsDir,
										},
									});
									this.workers.set(sessionHash, started.client);
									try {
										const sessionResponse = (await started.client.request("session", {})) as {
											ok: boolean;
											result?: WorkerDescription;
											error?: string;
										};
										if (!sessionResponse.ok || !sessionResponse.result) {
											throw new Error(sessionResponse.error ?? "Extension session did not start");
										}
										const sessionDescription = sessionResponse.result;
										const tools = sessionDescription.tools.filter(
											(tool) => tool.source === "session",
										);
										proxyFactory(
											started.client,
											started.callbacks,
											tools,
											sessionDescription.commands ?? [],
											sessionDescription.events ?? [],
										)(pi);
									} catch (error) {
										started.client.stop();
										this.workers.delete(sessionHash);
										throw error;
									}
								},
							],
						}
					: {}),
			};
		} catch (error) {
			client.stop();
			this.workers.delete(hash);
			throw error;
		}
	}

	stopAll(): void {
		for (const worker of this.workers.values()) worker.stop();
		this.workers.clear();
	}
}
