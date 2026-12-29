import { basename } from "node:path";
import type { SandboxManager, SandboxTarget } from "./manager";

const SAFE_ENV = ["CI", "TERM", "LANG", "TZ", "NO_COLOR", "FORCE_COLOR"] as const;

export const SANDBOX_USER_PATH =
	"/home/sandbox/bin:/home/sandbox/.local/bin:/home/sandbox/.dotnet:/home/sandbox/.dotnet/tools:/home/sandbox/go/bin:/home/sandbox/.cargo/bin:/home/sandbox/.bun/bin:/home/sandbox/.npm-global/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

export const SANDBOX_TOOLCHAIN_ENV = [
	["DOTNET_ROOT", "/home/sandbox/.dotnet"],
	["GOPATH", "/home/sandbox/go"],
	["GOBIN", "/home/sandbox/go/bin"],
	["npm_config_prefix", "/home/sandbox/.npm-global"],
	["CARGO_HOME", "/home/sandbox/.cargo"],
	["RUSTUP_HOME", "/home/sandbox/.rustup"],
	["PIP_USER", "1"],
	["PYTHONUSERBASE", "/home/sandbox/.local"],
	["CHROME_BIN", "/usr/bin/chromium"],
	["PUPPETEER_EXECUTABLE_PATH", "/usr/bin/chromium"],
] as const;

const BROWSER_AUTOMATION =
	/\b(?:playwright|puppeteer|chromium|cypress|selenium|webdriver|karma|browser)\b|(?:^|[;&|]\s*)chrome(?:\s|$)/i;

export function looksLikeBrowserAutomation(text: string): boolean {
	return BROWSER_AUTOMATION.test(text);
}

export interface SandboxBrowserAutomation {
	env: Record<string, string>;
	release: () => Promise<void>;
}

export async function acquireSandboxBrowserAutomation(
	manager: SandboxManager,
	target: SandboxTarget,
	command: string,
): Promise<SandboxBrowserAutomation | null> {
	if (!looksLikeBrowserAutomation(command)) return null;
	const environment = await manager.ensureEnvironment(target);
	if (!environment) return null;
	const browser = await manager.browser(environment.id, target.workspaceId);
	const url = browser.containerUrl;
	return {
		env: {
			THINKRAIL_BROWSER_CDP_URL: url,
			PLAYWRIGHT_MCP_CDP_ENDPOINT: url,
			THINKRAIL_BROWSER_PLACEMENT: "sandbox",
		},
		release: browser.close,
	};
}

function quote(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** Only variables a child process may see; host secrets never enter the container. */
export function sandboxEnv(
	env: NodeJS.ProcessEnv,
	runEnv: NodeJS.ProcessEnv = {},
): Record<string, string> {
	const safe: Record<string, string> = {
		HOME: "/home/sandbox",
		PATH: SANDBOX_USER_PATH,
		...Object.fromEntries(SANDBOX_TOOLCHAIN_ENV),
	};
	for (const key of SAFE_ENV) {
		const value = env[key];
		if (value !== undefined) safe[key] = value;
	}
	for (const [key, value] of Object.entries(runEnv)) {
		if (value !== undefined) safe[key] = value;
	}
	return safe;
}

/** Rewrite a container inspector URL to its per-environment ingress URL. */
export function sandboxInspectorUrl(url: string, ingressPort: number): string {
	const parsed = new URL(url);
	const port = parsed.port || "9229";
	return `ws://p${port}.localhost:${ingressPort}${parsed.pathname}${parsed.search}`;
}

/**
 * Build a RunProcessSpawn that executes a Run & Debug target inside the
 * workspace's sandbox. The returned streams are merged: the engine reports
 * stdout and stderr through one callback, so both appear on stdout.
 */
export function sandboxRunSpawn(manager: SandboxManager, target: SandboxTarget) {
	return async (
		cmd: string[],
		options: { cwd: string; env: NodeJS.ProcessEnv; runEnv: NodeJS.ProcessEnv },
	) => {
		const abort = new AbortController();
		let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
		const stdout = new ReadableStream<Uint8Array>({
			start(next) {
				controller = next;
			},
		});
		const command = cmd
			.map((part, index) => (index === 0 && part.startsWith("/") ? basename(part) : part))
			.map(quote)
			.join(" ");
		const automation = await acquireSandboxBrowserAutomation(
			manager,
			target,
			`${cmd.join(" ")} ${command}`,
		).catch(() => null);
		const env = {
			...sandboxEnv(options.env, options.runEnv),
			...(automation?.env ?? {}),
		};
		const environment = await manager.ensureEnvironment(target);
		if (!environment) throw new Error("This workspace is not sandboxed.");
		const exited = (async () => {
			try {
				const result = await manager.exec(environment.id, command, options.cwd, {
					onData: (data) => controller?.enqueue(data),
					signal: abort.signal,
					env,
				});
				controller?.close();
				return result.exitCode ?? 1;
			} catch (error) {
				controller?.enqueue(
					Buffer.from(`${error instanceof Error ? error.message : String(error)}\n`),
				);
				controller?.close();
				return 1;
			} finally {
				await automation?.release().catch(() => {});
			}
		})();
		return {
			stdout,
			exited,
			kill: () => abort.abort(),
		};
	};
}
