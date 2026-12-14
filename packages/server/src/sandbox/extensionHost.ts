import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, sep } from "node:path";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type {
	ArtifactTool,
	ExtensionSessionServices,
	InteractiveTool,
	ServerExtension,
} from "@thinkrail/extension-api/server";
import { Type } from "typebox";
import { dockerSpawnEnv, resolveDockerBinary } from "./dockerSetup";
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
	source: "global" | "session" | "child";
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
	hasSessionExtensions?: boolean;
	hasChildExtensions?: boolean;
}

interface WorkerClient {
	request(method: string, params: unknown): Promise<unknown>;
	stop(): void;
}

interface ClientCallbacks {
	contexts: Map<string, unknown>;
	updates: Map<string, (update: unknown) => void>;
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
		updates: new Map(),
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
			resolveDockerBinary() ?? "docker",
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
		{ stdin: "pipe", stdout: "pipe", stderr: "pipe", env: dockerSpawnEnv() },
	);
	let sequence = 0;
	let buffer = "";
	const waiters = new Map<number, (message: unknown) => void>();
	const awaitCancels = new Map<string, AbortController>();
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
		if (method === "update") {
			callbacks.updates.get(String(payload.callId ?? ""))?.(payload.partial);
			return undefined;
		}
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
			if (name === "cancelToolResponse") {
				awaitCancels.get(String(args[0]))?.abort();
				return undefined;
			}
			if (name === "awaitToolResponse") {
				const toolCallId = String(args[0]);
				const controller = new AbortController();
				awaitCancels.set(toolCallId, controller);
				try {
					return await session.awaitToolResponse(toolCallId, controller.signal);
				} finally {
					if (awaitCancels.get(toolCallId) === controller) awaitCancels.delete(toolCallId);
				}
			}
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
				Bun.spawnSync([resolveDockerBinary() ?? "docker", "rm", "-f", name], {
					stdout: "ignore",
					stderr: "ignore",
					env: dockerSpawnEnv(),
				});
			},
		},
	};
}

function stopOnShutdown(pi: ExtensionAPI, stop: () => void): void {
	const on = (pi as unknown as { on?: (event: string, handler: () => void) => unknown }).on;
	on?.call(pi, "session_shutdown", stop);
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
					if (_onUpdate) callbacks.updates.set(callId, _onUpdate as (update: unknown) => void);
					const cancel = () => {
						void client.request("cancel", { callId }).catch(() => {});
					};
					if (_signal?.aborted) cancel();
					else _signal?.addEventListener("abort", cancel, { once: true });
					try {
						const response = (await client.request("call", {
							callId,
							toolCallId: _toolCallId,
							cwd: ctx.cwd,
							name: tool.name,
							params,
						})) as { ok: boolean; result?: unknown; error?: string };
						if (!response.ok) throw new Error(response.error ?? "Extension tool failed");
						return response.result as Awaited<ReturnType<ToolExecute>>;
					} finally {
						_signal?.removeEventListener("abort", cancel);
						callbacks.updates.delete(callId);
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

function interactiveTools(
	client: WorkerClient,
	tools: readonly string[],
): Record<string, InteractiveTool> | undefined {
	if (tools.length === 0) return undefined;
	return Object.fromEntries(
		tools.map((tool) => [
			tool,
			{
				describeResponse: async (args: unknown, response: unknown) => {
					const result = (await client.request("interactive", {
						tool,
						kind: "describeResponse",
						args: safePayload(args),
						response: safePayload(response),
					})) as { ok: boolean; result?: unknown; error?: string };
					if (!result.ok) throw new Error(result.error ?? "Extension renderer failed");
					return result.result as string | undefined;
				},
			},
		]),
	);
}

function artifactTools(
	client: WorkerClient,
	tools: readonly string[],
): Record<string, ArtifactTool> | undefined {
	if (tools.length === 0) return undefined;
	const call =
		(tool: string, kind: "presented" | "picked" | "published") =>
		async (args: unknown, details: unknown) => {
			const result = (await client.request("artifact", {
				tool,
				kind,
				args: safePayload(args),
				details: safePayload(details),
			})) as { ok: boolean; result?: unknown; error?: string };
			if (!result.ok) throw new Error(result.error ?? "Extension artifact hook failed");
			return Array.isArray(result.result) ? (result.result as string[]) : undefined;
		};
	return Object.fromEntries(
		tools.map((tool) => [
			tool,
			{
				presented: call(tool, "presented"),
				picked: call(tool, "picked"),
				published: call(tool, "published"),
			},
		]),
	);
}

/** One isolated worker sidecar per installed extension; tools are proxied to the host. */
export class SandboxExtensionHost {
	private readonly dataDir: string;
	private readonly image: string;
	private readonly workers = new Map<string, WorkerClient>();
	private readonly sessions = new Map<
		string,
		{ client: WorkerClient; session: ExtensionSessionServices; keys: string[] }
	>();
	private readonly bundles = new Map<string, string>();

	constructor(options: { dataDir: string; image?: string }) {
		this.dataDir = options.dataDir;
		this.image = options.image ?? "thinkrail/sandbox-base:3";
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

	private async startWorker(
		entry: string,
		root: string,
		options: {
			env: Record<string, string>;
			worktree?: string;
			session?: ExtensionSessionServices;
			settingsKeys?: string[];
		},
	): Promise<{
		client: WorkerClient;
		callbacks: ClientCallbacks;
		hash: string;
	}> {
		const bundlePath = await this.bundle(entry, root);
		const hash = createHash("sha1")
			.update(`${entry}:${Date.now()}:${randomUUID()}`)
			.digest("hex")
			.slice(0, 20);
		const started = startClient(`tr-sandbox-ext-${hash}`, bundlePath, root, this.image, {
			...(options.worktree ? { worktree: options.worktree } : {}),
			...(options.session ? { session: options.session } : {}),
			extraEnv: options.env,
		});
		this.workers.set(hash, started.client);
		if (options.session) {
			this.sessions.set(hash, {
				client: started.client,
				session: options.session,
				keys: options.settingsKeys ?? [],
			});
		}
		return { ...started, hash };
	}

	async load(entry: string, root: string): Promise<ServerExtension> {
		const { client, callbacks, hash } = await this.startWorker(entry, root, {
			env: {
				THINKRAIL_EXTENSION_SCRATCH: "/tmp",
				THINKRAIL_EXTENSION_ARTIFACTS: "/tmp",
			},
		});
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
			const commands = description.commands ?? [];
			const events = description.events ?? [];
			const globalFactory = proxyFactory(client, callbacks, global, commands, events);
			const interactive = interactiveTools(client, description.interactiveTools ?? []);
			const artifacts = artifactTools(client, description.artifactTools ?? []);
			return {
				name: description.name,
				...(description.title ? { title: description.title } : {}),
				...(description.description ? { description: description.description } : {}),
				...(description.settings ? { settings: description.settings } : {}),
				...(description.skillPackages ? { skillPackages: description.skillPackages } : {}),
				...(interactive ? { interactiveTools: interactive } : {}),
				...(artifacts ? { artifactTools: artifacts } : {}),
				extensions:
					global.length > 0 || commands.length > 0 || events.length > 0 ? [globalFactory] : [],
				...(description.hasSessionExtensions
					? {
							sessionExtensions: (session) => [
								async (pi) => {
									const worktree = worktreeOf(session.workspaceFiles.scratchDir);
									const started = await this.startWorker(entry, root, {
										...(worktree ? { worktree } : {}),
										session,
										settingsKeys: Object.keys(description.settings ?? {}),
										env: {
											THINKRAIL_EXTENSION_SESSION: "1",
											THINKRAIL_EXTENSION_SCRATCH: session.workspaceFiles.scratchDir,
											THINKRAIL_EXTENSION_ARTIFACTS: session.workspaceFiles.artifactsDir,
											THINKRAIL_EXTENSION_SETTINGS: JSON.stringify(
												Object.fromEntries(
													Object.keys(description.settings ?? {}).map((key) => [
														key,
														session.setting(key),
													]),
												),
											),
										},
									});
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
										stopOnShutdown(pi, () => {
											this.forget(started.hash);
										});
									} catch (error) {
										this.forget(started.hash);
										throw error;
									}
								},
							],
						}
					: {}),
				...(description.hasChildExtensions
					? {
							childExtensions: [
								async (pi) => {
									const started = await this.startWorker(entry, root, {
										env: { THINKRAIL_EXTENSION_CHILD: "1" },
									});
									try {
										const childResponse = (await started.client.request("child", {})) as {
											ok: boolean;
											result?: WorkerDescription;
											error?: string;
										};
										if (!childResponse.ok || !childResponse.result) {
											throw new Error(childResponse.error ?? "Extension child did not start");
										}
										const childDescription = childResponse.result;
										const tools = childDescription.tools.filter((tool) => tool.source === "child");
										proxyFactory(
											started.client,
											started.callbacks,
											tools,
											childDescription.commands ?? [],
											childDescription.events ?? [],
										)(pi);
										stopOnShutdown(pi, () => {
											this.forget(started.hash);
										});
									} catch (error) {
										this.forget(started.hash);
										throw error;
									}
								},
							],
						}
					: {}),
			};
		} catch (error) {
			this.forget(hash);
			throw error;
		}
	}

	/** Refresh the settings snapshot of every running session worker. */
	async updateSettings(): Promise<void> {
		await Promise.allSettled(
			[...this.sessions.values()].map(async (entry) => {
				if (entry.keys.length === 0) return;
				const settings = Object.fromEntries(
					entry.keys.map((key) => [key, entry.session.setting(key)]),
				);
				await entry.client.request("settings", { settings });
			}),
		);
	}

	private forget(hash: string): void {
		this.workers.get(hash)?.stop();
		this.workers.delete(hash);
		this.sessions.delete(hash);
	}

	stopAll(): void {
		for (const hash of [...this.workers.keys()]) this.forget(hash);
	}
}
