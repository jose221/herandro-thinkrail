import { resolve } from "node:path";
import type { McpServerConfig, McpTransportFactory } from "@earendil-works/pi-coding-agent";
import {
	type AuthProvider,
	type JsonRpcMessage,
	McpConnectionClosedError,
	type McpTransport,
	type McpTransportSendOptions,
	StdioTransport,
	StreamableHttpTransport,
} from "@earendil-works/pi-mcp";
import { augmentedDockerPath, resolveDockerBinary, resolveDockerHost } from "./dockerSetup";
import type { SandboxManager, SandboxTarget } from "./manager";
import { sandboxContainerName } from "./manager";
import { acquireSandboxBrowserAutomation } from "./run";

type StdioConfig = Extract<McpServerConfig, { command: string }>;

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function shellQuote(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

function resolveConfigValue(value: string, description: string): string {
	if (value.startsWith("!")) {
		const result = Bun.spawnSync(
			process.platform === "win32" ? ["cmd", "/c", value.slice(1)] : ["sh", "-lc", value.slice(1)],
			{ stdout: "pipe", stderr: "pipe" },
		);
		if (result.exitCode !== 0) {
			throw new Error(`${description} could not be resolved: ${result.stderr.toString().trim()}`);
		}
		return result.stdout.toString().trim();
	}
	const resolved = value.replace(
		/\$\$|\$!|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
		(match, braced: string | undefined, bare: string | undefined) => {
			if (match === "$$") return "$";
			if (match === "$!") return "!";
			const name = braced ?? bare ?? "";
			const replacement = process.env[name];
			if (replacement === undefined) {
				throw new Error(`${description} references the missing environment variable ${name}`);
			}
			return replacement;
		},
	);
	return resolved;
}

function resolveHeaders(
	headers: Record<string, string> | undefined,
	server: string,
): Record<string, string> | undefined {
	if (!headers) return undefined;
	return Object.fromEntries(
		Object.entries(headers).map(([name, value]) => [
			name,
			resolveConfigValue(value, `MCP server "${server}" header "${name}"`),
		]),
	);
}

function resolveEnv(
	env: Record<string, string> | undefined,
	server: string,
): Record<string, string> {
	if (!env) return {};
	return Object.fromEntries(
		Object.entries(env).map(([name, value]) => [
			name,
			resolveConfigValue(value, `MCP server "${server}" env "${name}"`),
		]),
	);
}

/**
 * A stdio MCP server executed through the workspace's sandbox. The command runs
 * in the container, not on the host; the host only owns the `docker exec`
 * bridge and the JSON-RPC framing.
 */
class SandboxStdioTransport implements McpTransport {
	private readonly manager: SandboxManager;
	private readonly target: SandboxTarget;
	private readonly config: StdioConfig;
	private readonly server: string;
	private readonly cwd: string;
	private environmentId: string | undefined;
	private inner: StdioTransport | undefined;
	private browserRelease: (() => Promise<void>) | undefined;
	private started = false;
	private closed = false;
	private readonly messages = new Set<(message: JsonRpcMessage) => void>();
	private readonly errors = new Set<(error: Error) => void>();
	private readonly closes = new Set<() => void>();

	constructor(
		manager: SandboxManager,
		target: SandboxTarget,
		server: string,
		config: StdioConfig,
		cwd: string,
	) {
		this.manager = manager;
		this.target = target;
		this.server = server;
		this.config = config;
		this.cwd = resolve(cwd, config.cwd ?? ".");
	}

	onMessage(listener: (message: JsonRpcMessage) => void): () => void {
		this.messages.add(listener);
		return () => this.messages.delete(listener);
	}

	onError(listener: (error: Error) => void): () => void {
		this.errors.add(listener);
		return () => this.errors.delete(listener);
	}

	onClose(listener: () => void): () => void {
		this.closes.add(listener);
		return () => this.closes.delete(listener);
	}

	get stderr(): string {
		return this.inner?.stderr ?? "";
	}

	async start(): Promise<void> {
		if (this.started) throw new Error("MCP sandbox transport already started");
		if (this.closed) throw new McpConnectionClosedError();
		this.started = true;
		const environment = await this.manager.ensureEnvironment(this.target);
		if (!environment) throw new Error("This workspace is not sandboxed.");
		this.environmentId = environment.id;
		this.manager.touch(environment.id);
		const user = await this.manager.user(environment.id);
		const env = resolveEnv(this.config.env, this.server);
		const command = [this.config.command, ...(this.config.args ?? [])].map(shellQuote).join(" ");
		const automation = await acquireSandboxBrowserAutomation(
			this.manager,
			this.target,
			`${this.server} ${command}`,
		).catch(() => null);
		if (automation) {
			this.browserRelease = automation.release;
			for (const [key, value] of Object.entries(automation.env)) {
				if (!(key in env)) env[key] = value;
			}
		}
		const resolvedHost = resolveDockerHost();
		const dockerEnv: Record<string, string> = {
			PATH: augmentedDockerPath(process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"),
			...(resolvedHost ? { DOCKER_HOST: resolvedHost } : {}),
		};
		for (const name of [
			"HOME",
			"DOCKER_HOST",
			"DOCKER_CONTEXT",
			"DOCKER_CONFIG",
			"DOCKER_TLS_VERIFY",
			"DOCKER_CERT_PATH",
		]) {
			const value = process.env[name];
			if (value !== undefined) dockerEnv[name] = value;
		}
		const inner = new StdioTransport({
			command: resolveDockerBinary() ?? "docker",
			args: [
				"exec",
				"-i",
				"--workdir",
				this.cwd,
				"--user",
				user,
				...Object.entries(env).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
				sandboxContainerName(environment),
				"bash",
				"-lc",
				command,
			],
			cwd: this.cwd,
			env: dockerEnv,
			inheritEnv: false,
			stderr: "pipe",
		});
		this.inner = inner;
		inner.onMessage((message) => {
			for (const listener of this.messages) listener(message);
		});
		inner.onError((error) => {
			for (const listener of this.errors) listener(error);
		});
		inner.onClose(() => {
			if (this.closed) return;
			this.closed = true;
			for (const listener of this.closes) listener();
		});
		try {
			await inner.start();
		} catch (error) {
			const stderr = inner.stderr.trim();
			throw new Error(`${errorText(error)}${stderr ? `\n${stderr}` : ""}`);
		}
	}

	async send(message: JsonRpcMessage, _options?: McpTransportSendOptions): Promise<void> {
		if (!this.inner) throw new McpConnectionClosedError();
		if (this.environmentId) this.manager.touch(this.environmentId);
		await this.inner.send(message);
	}

	async close(): Promise<void> {
		if (this.closed) return;
		this.closed = true;
		await this.inner?.close();
		const release = this.browserRelease;
		this.browserRelease = undefined;
		await release?.().catch(() => {});
		for (const listener of this.closes) listener();
	}
}

function hostHttpTransport(
	server: string,
	config: Extract<McpServerConfig, { url: string }>,
	authProvider: AuthProvider | undefined,
): McpTransport {
	const headers = resolveHeaders(config.headers, server);
	return new StreamableHttpTransport({
		url: config.url,
		...(headers ? { headers } : {}),
		...(authProvider ? { authProvider } : {}),
	});
}

/**
 * MCP transport factory for a sandboxed workspace: stdio servers run inside the
 * container, while HTTP servers stay a host bridge because their OAuth and
 * header resolution belongs to pi.
 */
export function sandboxMcpTransport(
	manager: SandboxManager,
	target: SandboxTarget,
): McpTransportFactory {
	return (entry, cwd, authProvider) => {
		const config = entry.config;
		if ("url" in config) return hostHttpTransport(entry.name, config, authProvider);
		return new SandboxStdioTransport(manager, target, entry.name, config, cwd);
	};
}
