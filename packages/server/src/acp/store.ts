import { spawn } from "node:child_process";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { copyFile, lstat, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type {
	AcpClientConfig,
	AcpClientDetection,
	AcpDistributionKind,
	AcpHostEnvironment,
	AcpPlatformTarget,
	AcpStoreCatalog,
	AcpStoreEntry,
} from "@thinkrail/contracts";
import { hasControlCharacter } from "@thinkrail/contracts";
import { logger } from "../log";
import { dataDir } from "../persistence";
import { resolveExecutable } from "./executable";

const log = logger("acp-store");

export const ACP_REGISTRY_URL =
	"https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
export const ACP_REGISTRY_URL_ENV = "THINKRAIL_ACP_REGISTRY_URL";
export const ACP_REGISTRY_CACHE_MS = 5 * 60 * 1000;
const ACP_REGISTRY_TIMEOUT_MS = 8_000;
const ACP_REGISTRY_MAX_BYTES = 5 * 1024 * 1024;
const ACP_ARCHIVE_MAX_BYTES = 250 * 1024 * 1024;
const ACP_ARCHIVE_TIMEOUT_MS = 180_000;
const ACP_NPM_INSTALL_TIMEOUT_MS = 180_000;

export const CLAUDE_CLI_INSTALL_ID = "claude-cli";
export const CLAUDE_CLI_NPM_PACKAGE = "@anthropic-ai/claude-code";

const FEATURED_CLIENT_IDS = new Set(["antigravity", "opencode", "claude", "droid"]);

const REGISTRY_CLIENT_ID_ALIASES: Record<string, string> = {
	"antigravity-acp": "antigravity",
	opencode: "opencode",
	"claude-acp": "claude",
	"factory-droid": "droid",
};

const HIDDEN_REGISTRY_IDS = new Set(["opencode-v2"]);

const EXTRA_PATH_COMMANDS_BY_CLIENT_ID: Record<string, readonly string[]> = {
	antigravity: ["agy", "antigravity", "antigravity-acp"],
	opencode: ["opencode"],
	claude: ["claude-agent-acp"],
	droid: ["droid"],
};

export interface RegistryBinaryTarget {
	archive: string;
	cmd: string;
	args?: string[];
	sha256?: string;
}

export interface RegistryPackageDist {
	package: string;
	args?: string[];
}

export interface ParsedRegistryAgent {
	id: string;
	clientId: string;
	name: string;
	version: string;
	description: string;
	authors: string[];
	license?: string;
	repository?: string;
	website?: string;
	binary: Partial<Record<string, RegistryBinaryTarget>>;
	npx?: RegistryPackageDist;
	uvx?: RegistryPackageDist;
}

interface ManagedInstallRecord {
	registryId: string;
	clientId: string;
	version: string;
	method: AcpDistributionKind;
	command: string;
	args: string[];
	installedAt: string;
}

export interface ClaudeAuthProbeResult {
	authenticated: boolean;
	plan?: string;
}

export type AcpFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface StoreCatalogOptions {
	clients: readonly AcpClientConfig[];
	force?: boolean | undefined;
	claudeAuth?: ClaudeAuthProbeResult | null | undefined;
	env?: NodeJS.ProcessEnv | undefined;
	platform?: NodeJS.Platform | undefined;
	arch?: string | undefined;
	acpRootDir?: string | undefined;
	fetchImpl?: AcpFetch | undefined;
}

interface RegistryCacheEntry {
	url: string;
	fetchedAt: number;
	agents: ParsedRegistryAgent[];
}

let registryCache: RegistryCacheEntry | null = null;
let inFlightRegistry: { url: string; promise: Promise<ParsedRegistryAgent[] | null> } | null = null;

/** Curated offline/fallback subset of official ACP Registry agents for core cross-platform discovery. */
const CURATED_FALLBACK_AGENTS: readonly ParsedRegistryAgent[] = [
	{
		id: "antigravity-acp",
		clientId: "antigravity",
		name: "Google Antigravity",
		version: "1.5.29",
		description: "Google's AI coding agent",
		authors: ["Google LLC"],
		license: "proprietary",
		website: "https://antigravity.google/docs/ide/extensions",
		binary: {
			"darwin-aarch64": {
				archive:
					"https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.29-4984632496750592/darwin-arm/cli_mac_arm64.tar.gz",
				cmd: "./antigravity",
				args: ["acp", "--process-per-session"],
				sha256: "66fd36a9d337ab7328d1c5fc617724c2bc1e4cd42918c4cb59dcaa8e4c26e664",
			},
			"darwin-x86_64": {
				archive:
					"https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.29-4984632496750592/darwin-x64/cli_mac_x64.tar.gz",
				cmd: "./antigravity",
				args: ["acp", "--process-per-session"],
				sha256: "3a7daf4897fca675e52cba96a81a94feb8f62d78812b22c27d80621f3acecf5d",
			},
			"linux-x86_64": {
				archive:
					"https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.29-4984632496750592/linux-x64/cli_linux_x64.tar.gz",
				cmd: "./antigravity",
				args: ["acp", "--process-per-session"],
				sha256: "617ab53be8c77ad6c496ca9d3d108f569612b82785d639c69c45b0075b263555",
			},
			"linux-aarch64": {
				archive:
					"https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.29-4984632496750592/linux-arm/cli_linux_arm64.tar.gz",
				cmd: "./antigravity",
				args: ["acp", "--process-per-session"],
				sha256: "b9669b72775e0fe604ae71389b2b4fd34bf4a0dc8ed4edae7806349a677a6a20",
			},
			"windows-x86_64": {
				archive:
					"https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.29-4984632496750592/windows-x64/cli_windows_x64.exe",
				cmd: "./cli_windows_x64.exe",
				args: ["acp", "--process-per-session"],
				sha256: "1e6bc614f11310a6c6e9c6d643d3309f071d7d9f099e7e24c9007f0fea59e88c",
			},
			"windows-aarch64": {
				archive:
					"https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.29-4984632496750592/windows-arm/cli_windows_arm64.exe",
				cmd: "./cli_windows_arm64.exe",
				args: ["acp", "--process-per-session"],
				sha256: "be5ea15ffb58c82f7f59ee028b0d59bde28e9ef18287671c6325810d4573fb59",
			},
		},
	},
	{
		id: "opencode",
		clientId: "opencode",
		name: "OpenCode",
		version: "2.5.1",
		description: "The open source coding agent",
		authors: ["Anomaly"],
		license: "MIT",
		repository: "https://github.com/anomalyco/opencode",
		website: "https://opencode.ai",
		binary: {
			"darwin-aarch64": {
				archive:
					"https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-darwin-arm64.zip",
				cmd: "./opencode",
				args: ["acp"],
				sha256: "f24bb17c7176a9064827b5098d953583aed4df89b01432ae99abfe3e6068e5ca",
			},
			"darwin-x86_64": {
				archive:
					"https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-darwin-x64.zip",
				cmd: "./opencode",
				args: ["acp"],
				sha256: "efc0f085c91830c1de26c9022b1e0f4e620695a66f0ff4dc6070afa0236d14a2",
			},
			"linux-aarch64": {
				archive:
					"https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-linux-arm64.tar.gz",
				cmd: "./opencode",
				args: ["acp"],
				sha256: "6afc1b953127381518082622e338aec53d4f11f4840d99c3123e3b8845f23372",
			},
			"linux-x86_64": {
				archive:
					"https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-linux-x64.tar.gz",
				cmd: "./opencode",
				args: ["acp"],
				sha256: "44fb9fb3de611c98ea42a1f5b5fc016952044f69afafd392b86f867b64291def",
			},
			"windows-aarch64": {
				archive:
					"https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-windows-arm64.zip",
				cmd: "./opencode.exe",
				args: ["acp"],
				sha256: "a541edc0d6fd12d8ce5c3c768edbbeb92810dc0bb7b56e44b7909a2f3b8f759c",
			},
			"windows-x86_64": {
				archive:
					"https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-windows-x64.zip",
				cmd: "./opencode.exe",
				args: ["acp"],
				sha256: "0072544b2a8bc9c8abbd866c7989bf41e70e8ff003b077acec8edbe63e7fe430",
			},
		},
	},
	{
		id: "claude-acp",
		clientId: "claude",
		name: "Claude Agent",
		version: "0.117.1",
		description: "ACP wrapper for Anthropic's Claude",
		authors: ["Anthropic", "Zed Industries", "JetBrains"],
		license: "proprietary",
		repository: "https://github.com/agentclientprotocol/claude-agent-acp",
		binary: {
			"darwin-aarch64": {
				archive:
					"https://github.com/agentclientprotocol/claude-agent-acp/releases/download/v0.117.1/claude-agent-acp-darwin-arm64.zip",
				cmd: "./claude-agent-acp",
				sha256: "58480d5aa55e941d2c75f8a7109e86c03fa25538b4cbc9e5639894b48c6f2ce0",
			},
			"darwin-x86_64": {
				archive:
					"https://github.com/agentclientprotocol/claude-agent-acp/releases/download/v0.117.1/claude-agent-acp-darwin-x64.zip",
				cmd: "./claude-agent-acp",
				sha256: "2ce9512cf6ebf5868acf0b71d12438fba4290359bd1a122f966e7a52d8680c4d",
			},
			"linux-aarch64": {
				archive:
					"https://github.com/agentclientprotocol/claude-agent-acp/releases/download/v0.117.1/claude-agent-acp-linux-arm64.tar.gz",
				cmd: "./claude-agent-acp",
				sha256: "fb1c62e51db545e05e2c4b18b748edd9d5e2acddbe166ed59f93b3bb04c944f4",
			},
			"linux-x86_64": {
				archive:
					"https://github.com/agentclientprotocol/claude-agent-acp/releases/download/v0.117.1/claude-agent-acp-linux-x64.tar.gz",
				cmd: "./claude-agent-acp",
				sha256: "b5629b4dadc8b4f6129e34adee9a2b19cd79674cfbe84dab853d4e8737d674e5",
			},
		},
		npx: {
			package: "@agentclientprotocol/claude-agent-acp@0.117.1",
		},
	},
	{
		id: "factory-droid",
		clientId: "droid",
		name: "Factory Droid",
		version: "1.33.0",
		description: "Factory Droid - AI coding agent powered by Factory AI",
		authors: ["Factory AI"],
		license: "proprietary",
		website: "https://factory.ai/product/cli",
		binary: {},
		npx: {
			package: "droid@1.33.0",
			args: ["exec", "--output-format", "acp"],
		},
	},
	{
		id: "codex-acp",
		clientId: "codex-acp",
		name: "Codex",
		version: "2.16.0",
		description: "ACP adapter for OpenAI's coding assistant",
		authors: ["OpenAI", "JetBrains s.r.o", "Zed Industries"],
		license: "Apache-2.0",
		repository: "https://github.com/agentclientprotocol/codex-acp",
		binary: {},
		npx: {
			package: "@agentclientprotocol/codex-acp@2.16.0",
		},
	},
	{
		id: "gemini",
		clientId: "gemini",
		name: "Gemini CLI",
		version: "0.73.0",
		description: "Google's official CLI for Gemini",
		authors: ["Google"],
		license: "Apache-2.0",
		repository: "https://github.com/google-gemini/gemini-cli",
		website: "https://geminicli.com",
		binary: {},
		npx: {
			package: "@google/gemini-cli@0.73.0",
			args: ["--acp"],
		},
	},
];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOffline(env: NodeJS.ProcessEnv = process.env): boolean {
	const flag = env.PI_OFFLINE?.trim().toLowerCase();
	return flag === "1" || flag === "true";
}

function isSafeString(value: unknown, maxLength = 512): value is string {
	return (
		typeof value === "string" &&
		value.trim().length > 0 &&
		value.length <= maxLength &&
		!hasControlCharacter(value)
	);
}

function isSafeUrl(value: unknown, allowLocalhost = false): value is string {
	if (!isSafeString(value, 2048)) return false;
	try {
		const url = new URL(value);
		if (url.protocol === "https:") return true;
		if (
			allowLocalhost &&
			url.protocol === "http:" &&
			(url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1")
		) {
			return true;
		}
		return false;
	} catch {
		return false;
	}
}

function isSafeRelativeCmd(value: unknown): value is string {
	if (!isSafeString(value, 256)) return false;
	if (isAbsolute(value) || value.startsWith("/") || value.startsWith("\\")) return false;
	const parts = value.split(/[/\\]+/).filter(Boolean);
	return parts.length > 0 && !parts.includes("..");
}

function isSafeArgs(value: unknown): value is string[] {
	return (
		Array.isArray(value) &&
		value.length <= 32 &&
		value.every((arg) => typeof arg === "string" && arg.length <= 256 && !hasControlCharacter(arg))
	);
}

function isSafePackageSpec(value: unknown): value is string {
	return (
		isSafeString(value, 256) &&
		!/[\s"'`$&|;<>()\\]/.test(value) &&
		!value.startsWith("-") &&
		!value.includes("..")
	);
}

function isValidSha256(value: unknown): value is string {
	return typeof value === "string" && /^[0-9a-fA-F]{64}$/.test(value);
}

function normalizeClientId(registryId: string): string {
	return REGISTRY_CLIENT_ID_ALIASES[registryId] ?? registryId;
}

export function resetAcpStoreCacheForTests(): void {
	registryCache = null;
	inFlightRegistry = null;
}

export function defaultAcpStoreRoot(): string {
	return join(dataDir(), "acp");
}

function managedAgentDir(registryId: string, rootDir = defaultAcpStoreRoot()): string {
	return join(rootDir, registryId);
}

function managedInstallMarkerPath(registryId: string, rootDir = defaultAcpStoreRoot()): string {
	return join(managedAgentDir(registryId, rootDir), "install.json");
}

function readManagedInstall(
	registryId: string,
	rootDir = defaultAcpStoreRoot(),
): ManagedInstallRecord | null {
	try {
		const raw = readFileSync(managedInstallMarkerPath(registryId, rootDir), "utf8");
		const parsed: unknown = JSON.parse(raw);
		if (
			!isRecord(parsed) ||
			typeof parsed.registryId !== "string" ||
			typeof parsed.clientId !== "string" ||
			typeof parsed.version !== "string" ||
			typeof parsed.command !== "string" ||
			!Array.isArray(parsed.args)
		) {
			return null;
		}
		if (parsed.method !== "binary" && parsed.method !== "npx" && parsed.method !== "uvx") {
			return null;
		}
		return parsed as unknown as ManagedInstallRecord;
	} catch {
		return null;
	}
}

export function detectPlatformTarget(
	platform: NodeJS.Platform = process.platform,
	arch: string = process.arch,
): { os: "macos" | "linux" | "windows"; arch: "arm64" | "x64"; target: AcpPlatformTarget | null } {
	const normalizedArch: "arm64" | "x64" = arch === "arm64" ? "arm64" : "x64";
	if (platform === "darwin") {
		return {
			os: "macos",
			arch: normalizedArch,
			target: normalizedArch === "arm64" ? "darwin-aarch64" : "darwin-x86_64",
		};
	}
	if (platform === "win32") {
		return {
			os: "windows",
			arch: normalizedArch,
			target: normalizedArch === "arm64" ? "windows-aarch64" : "windows-x86_64",
		};
	}
	return {
		os: "linux",
		arch: normalizedArch,
		target: arch === "arm64" ? "linux-aarch64" : arch === "x64" ? "linux-x86_64" : null,
	};
}

export function resolveClaudeCliExecutable(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
	acpRootDir = defaultAcpStoreRoot(),
): { command: string; argsPrefix: string[] } | null {
	const onPath = resolveExecutable("claude", env, platform);
	if (onPath) return { command: onPath, argsPrefix: [] };

	const cliDir = managedAgentDir(CLAUDE_CLI_INSTALL_ID, acpRootDir);
	const localBin = join(
		cliDir,
		"node_modules",
		".bin",
		platform === "win32" ? "claude.cmd" : "claude",
	);
	if (platform !== "win32" && existsSync(localBin)) {
		return { command: localBin, argsPrefix: [] };
	}
	const jsEntry = findPackageBinJs(cliDir, CLAUDE_CLI_NPM_PACKAGE, "claude");
	const nodeBin = resolveExecutable("node", env, platform);
	if (jsEntry && nodeBin) {
		return { command: nodeBin, argsPrefix: [jsEntry] };
	}
	return null;
}

export function detectHostEnvironment(opts?: {
	env?: NodeJS.ProcessEnv | undefined;
	platform?: NodeJS.Platform | undefined;
	arch?: string | undefined;
	acpRootDir?: string | undefined;
	claudeAuth?: ClaudeAuthProbeResult | null | undefined;
}): AcpHostEnvironment {
	const env = opts?.env ?? process.env;
	const platform = opts?.platform ?? process.platform;
	const arch = opts?.arch ?? process.arch;
	const acpRootDir = opts?.acpRootDir ?? defaultAcpStoreRoot();
	const detected = detectPlatformTarget(platform, arch);
	const claudeCli = resolveClaudeCliExecutable(env, platform, acpRootDir);
	return {
		os: detected.os,
		arch: detected.arch,
		target: detected.target,
		hasNpm: resolveExecutable("npm", env, platform) !== null,
		hasNpx: resolveExecutable("npx", env, platform) !== null,
		hasBunx: resolveExecutable("bunx", env, platform) !== null,
		hasUvx: resolveExecutable("uvx", env, platform) !== null,
		claudeCliInstalled: claudeCli !== null,
		claudeCliAuthenticated: opts?.claudeAuth?.authenticated ?? false,
		...(opts?.claudeAuth?.plan ? { claudeCliPlan: opts.claudeAuth.plan } : {}),
	};
}

export function parseAcpRegistry(
	raw: unknown,
	options: { allowLocalhostUrls?: boolean } = {},
): ParsedRegistryAgent[] | null {
	if (!isRecord(raw) || !Array.isArray(raw.agents)) return null;
	const allowLocal = Boolean(options.allowLocalhostUrls);
	const agents: ParsedRegistryAgent[] = [];
	const seenIds = new Set<string>();
	for (const entry of raw.agents) {
		if (!isRecord(entry)) continue;
		if (
			!isSafeString(entry.id, 64) ||
			!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(entry.id) ||
			seenIds.has(entry.id) ||
			HIDDEN_REGISTRY_IDS.has(entry.id)
		) {
			continue;
		}
		if (!isSafeString(entry.name, 128) || !isSafeString(entry.version, 64)) continue;
		const description = isSafeString(entry.description, 512) ? entry.description.trim() : "";
		const authors = Array.isArray(entry.authors)
			? entry.authors.filter((a): a is string => isSafeString(a, 128)).slice(0, 8)
			: [];
		const dist = isRecord(entry.distribution) ? entry.distribution : {};
		const binary: Partial<Record<string, RegistryBinaryTarget>> = {};
		if (isRecord(dist.binary)) {
			for (const [targetKey, rawTarget] of Object.entries(dist.binary)) {
				if (!isRecord(rawTarget)) continue;
				if (!isSafeUrl(rawTarget.archive, allowLocal) || !isSafeRelativeCmd(rawTarget.cmd)) {
					continue;
				}
				if (rawTarget.sha256 !== undefined && !isValidSha256(rawTarget.sha256)) continue;
				const args = isSafeArgs(rawTarget.args) ? rawTarget.args : undefined;
				binary[targetKey] = {
					archive: rawTarget.archive,
					cmd: rawTarget.cmd,
					...(args ? { args } : {}),
					...(typeof rawTarget.sha256 === "string"
						? { sha256: rawTarget.sha256.toLowerCase() }
						: {}),
				};
			}
		}
		let npx: RegistryPackageDist | undefined;
		if (isRecord(dist.npx) && isSafePackageSpec(dist.npx.package)) {
			npx = {
				package: dist.npx.package,
				...(isSafeArgs(dist.npx.args) ? { args: dist.npx.args } : {}),
			};
		}
		let uvx: RegistryPackageDist | undefined;
		if (isRecord(dist.uvx) && isSafePackageSpec(dist.uvx.package)) {
			uvx = {
				package: dist.uvx.package,
				...(isSafeArgs(dist.uvx.args) ? { args: dist.uvx.args } : {}),
			};
		}
		if (Object.keys(binary).length === 0 && !npx && !uvx) continue;
		seenIds.add(entry.id);
		agents.push({
			id: entry.id,
			clientId: normalizeClientId(entry.id),
			name: entry.name.trim(),
			version: entry.version.trim(),
			description,
			authors,
			...(isSafeString(entry.license, 64) ? { license: entry.license.trim() } : {}),
			...(isSafeUrl(entry.repository, allowLocal) ? { repository: entry.repository } : {}),
			...(isSafeUrl(entry.website, allowLocal) ? { website: entry.website } : {}),
			binary,
			...(npx ? { npx } : {}),
			...(uvx ? { uvx } : {}),
		});
	}
	return agents.length > 0 ? agents : null;
}

export function registryUrl(env: NodeJS.ProcessEnv = process.env): string {
	return env[ACP_REGISTRY_URL_ENV]?.trim() || ACP_REGISTRY_URL;
}

async function loadRegistryFromUrl(
	url: string,
	fetchImpl: AcpFetch = fetch,
): Promise<ParsedRegistryAgent[] | null> {
	const parsedUrl = new URL(url);
	if (parsedUrl.protocol === "file:") {
		const content = await readFile(fileURLToPath(parsedUrl), "utf8");
		if (Buffer.byteLength(content, "utf8") > ACP_REGISTRY_MAX_BYTES) return null;
		return parseAcpRegistry(JSON.parse(content), { allowLocalhostUrls: true });
	}
	const isLocal =
		parsedUrl.protocol === "http:" &&
		(parsedUrl.hostname === "127.0.0.1" || parsedUrl.hostname === "localhost");
	if (parsedUrl.protocol !== "https:" && !isLocal) return null;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), ACP_REGISTRY_TIMEOUT_MS);
	timer.unref?.();
	try {
		const response = await fetchImpl(url, {
			signal: controller.signal,
			headers: { Accept: "application/json" },
		});
		if (!response.ok) return null;
		const text = await response.text();
		if (Buffer.byteLength(text, "utf8") > ACP_REGISTRY_MAX_BYTES) return null;
		return parseAcpRegistry(JSON.parse(text), { allowLocalhostUrls: isLocal });
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

async function resolveRegistryAgents(opts: {
	force?: boolean | undefined;
	env?: NodeJS.ProcessEnv | undefined;
	fetchImpl?: AcpFetch | undefined;
}): Promise<{
	source: "registry" | "fallback";
	url: string;
	agents: readonly ParsedRegistryAgent[];
}> {
	const env = opts.env ?? process.env;
	const url = registryUrl(env);
	const isFileOverride = url.startsWith("file:");
	if (isOffline(env) && !isFileOverride) {
		return { source: "fallback", url, agents: CURATED_FALLBACK_AGENTS };
	}
	const now = Date.now();
	if (
		!opts.force &&
		registryCache &&
		registryCache.url === url &&
		now - registryCache.fetchedAt < ACP_REGISTRY_CACHE_MS
	) {
		return { source: "registry", url, agents: registryCache.agents };
	}
	if (!inFlightRegistry || inFlightRegistry.url !== url) {
		const promise = loadRegistryFromUrl(url, opts.fetchImpl).finally(() => {
			if (inFlightRegistry?.promise === promise) inFlightRegistry = null;
		});
		inFlightRegistry = { url, promise };
	}
	const loaded = await inFlightRegistry.promise;
	if (loaded) {
		registryCache = { url, fetchedAt: Date.now(), agents: loaded };
		return { source: "registry", url, agents: loaded };
	}
	registryCache = null;
	return { source: "fallback", url, agents: CURATED_FALLBACK_AGENTS };
}

function binaryTargetForHost(
	binary: Partial<Record<string, RegistryBinaryTarget>>,
	target: AcpPlatformTarget | null,
): RegistryBinaryTarget | null {
	if (!target) return null;
	if (binary[target]) return binary[target] ?? null;
	if (target === "linux-aarch64" && binary["linux-aarch64-musl"]) {
		return binary["linux-aarch64-musl"] ?? null;
	}
	if (target === "linux-x86_64" && binary["linux-x86_64-musl"]) {
		return binary["linux-x86_64-musl"] ?? null;
	}
	return null;
}

function supportedMethodsForHost(
	agent: ParsedRegistryAgent,
	host: AcpHostEnvironment,
): { availableMethods: AcpDistributionKind[]; preferredMethod: AcpDistributionKind | null } {
	const availableMethods: AcpDistributionKind[] = [];
	if (binaryTargetForHost(agent.binary, host.target)) availableMethods.push("binary");
	if (agent.npx && (host.hasNpm || host.hasNpx || host.hasBunx)) availableMethods.push("npx");
	if (agent.uvx && host.hasUvx) availableMethods.push("uvx");
	return {
		availableMethods,
		preferredMethod: availableMethods[0] ?? null,
	};
}

function basePackageName(pkgSpec: string): string {
	if (pkgSpec.startsWith("@")) {
		const atIndex = pkgSpec.indexOf("@", 1);
		return atIndex === -1 ? pkgSpec : pkgSpec.slice(0, atIndex);
	}
	const atIndex = pkgSpec.indexOf("@");
	return atIndex === -1 ? pkgSpec : pkgSpec.slice(0, atIndex);
}

function packageBinCandidates(agent: ParsedRegistryAgent): string[] {
	const candidates = new Set<string>();
	const extra = EXTRA_PATH_COMMANDS_BY_CLIENT_ID[agent.clientId] ?? [];
	for (const cmd of extra) candidates.add(cmd);
	for (const dist of Object.values(agent.binary)) {
		if (!dist) continue;
		const name = basename(dist.cmd).replace(/\.exe$/i, "");
		if (name && name !== "cli_windows_x64" && name !== "cli_windows_arm64") {
			candidates.add(name);
		}
	}
	if (agent.npx) {
		const pkg = basePackageName(agent.npx.package);
		const unscoped = pkg.includes("/") ? (pkg.split("/").pop() ?? pkg) : pkg;
		candidates.add(unscoped);
	}
	return [...candidates];
}

function defaultLaunchForAgent(
	agent: ParsedRegistryAgent,
	host: AcpHostEnvironment,
	configured: AcpClientConfig | undefined,
): { command: string; args: string[] } {
	if (configured) {
		return { command: configured.command, args: [...configured.args] };
	}
	const binTarget = binaryTargetForHost(agent.binary, host.target);
	if (agent.clientId === "antigravity") {
		return { command: "agy", args: ["acp"] };
	}
	if (agent.clientId === "droid") {
		return { command: "droid", args: ["exec", "--output-format", "acp"] };
	}
	if (binTarget) {
		const cmdName = basename(binTarget.cmd).replace(/^\.\//, "");
		return { command: cmdName, args: [...(binTarget.args ?? [])] };
	}
	if (agent.npx) {
		return {
			command: host.hasBunx && !host.hasNpx ? "bunx" : "npx",
			args: [
				...(host.hasBunx && !host.hasNpx ? [] : ["-y"]),
				agent.npx.package,
				...(agent.npx.args ?? []),
			],
		};
	}
	if (agent.uvx) {
		return {
			command: "uvx",
			args: [agent.uvx.package, ...(agent.uvx.args ?? [])],
		};
	}
	return { command: agent.clientId, args: [] };
}

function isCommandManaged(command: string, acpRootDir: string): boolean {
	const root = resolve(acpRootDir);
	const resolvedCmd = resolve(command);
	return resolvedCmd === root || resolvedCmd.startsWith(`${root}${sep}`);
}

function isManagedInstallValid(
	record: ManagedInstallRecord | null,
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
): boolean {
	if (!record) return false;
	if (record.method === "npx" || record.method === "uvx") {
		if (isAbsolute(record.command)) {
			if (!existsSync(record.command)) return false;
			if (record.args[0]?.endsWith(".js") && isAbsolute(record.args[0])) {
				return existsSync(record.args[0]);
			}
			return true;
		}
		return resolveExecutable(record.command, env, platform) !== null;
	}
	return resolveExecutable(record.command, env, platform) !== null;
}

function detectClientBinary(
	client: AcpClientConfig,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
	acpRootDir: string,
): AcpClientDetection {
	const resolved = resolveExecutable(client.command, env, platform);
	if (resolved) {
		return {
			installed: true,
			managed: isCommandManaged(resolved, acpRootDir),
		};
	}
	const aliases = EXTRA_PATH_COMMANDS_BY_CLIENT_ID[client.id] ?? [];
	for (const candidate of aliases) {
		if (candidate === client.command) continue;
		if (resolveExecutable(candidate, env, platform)) {
			return { installed: true, managed: false };
		}
	}
	return { installed: false, managed: false };
}

export async function listAcpStoreCatalog(options: StoreCatalogOptions): Promise<AcpStoreCatalog> {
	const env = options.env ?? process.env;
	const platform = options.platform ?? process.platform;
	const arch = options.arch ?? process.arch;
	const acpRootDir = options.acpRootDir ?? defaultAcpStoreRoot();
	const host = detectHostEnvironment({
		env,
		platform,
		arch,
		acpRootDir,
		claudeAuth: options.claudeAuth,
	});
	const registry = await resolveRegistryAgents({
		force: options.force,
		env,
		fetchImpl: options.fetchImpl,
	});

	const configuredById = new Map<string, AcpClientConfig>();
	const detectedClients: Record<string, AcpClientDetection> = {};
	for (const client of options.clients) {
		configuredById.set(client.id, client);
		detectedClients[client.id] = detectClientBinary(client, env, platform, acpRootDir);
	}

	const entries: AcpStoreEntry[] = registry.agents.map((agent) => {
		const configured = configuredById.get(agent.clientId);
		const managedRecord = readManagedInstall(agent.id, acpRootDir);
		const managedActive = isManagedInstallValid(managedRecord, platform, env);
		const configuredDetected = configured
			? detectedClients[configured.id]?.installed === true
			: false;
		const pathDetected =
			configuredDetected ||
			packageBinCandidates(agent).some((cmd) => resolveExecutable(cmd, env, platform) !== null);
		const installed = managedActive || pathDetected;
		const installSource: "managed" | "path" | null = managedActive
			? "managed"
			: pathDetected
				? "path"
				: null;
		const { availableMethods, preferredMethod } = supportedMethodsForHost(agent, host);
		const launch = defaultLaunchForAgent(agent, host, configured);
		return {
			id: agent.id,
			clientId: agent.clientId,
			name: agent.name,
			version: agent.version,
			description: agent.description,
			authors: agent.authors,
			...(agent.license ? { license: agent.license } : {}),
			...(agent.repository ? { repository: agent.repository } : {}),
			...(agent.website ? { website: agent.website } : {}),
			availableMethods,
			preferredMethod,
			supportedTargets: Object.keys(agent.binary),
			command: launch.command,
			args: launch.args,
			installed,
			managed: managedActive,
			installSource,
			configured: Boolean(configured),
			enabled: Boolean(configured?.enabled),
			featured: FEATURED_CLIENT_IDS.has(agent.clientId),
			...(agent.clientId === "claude" ? { requiresClaudeCli: true } : {}),
		};
	});

	entries.sort((a, b) => {
		if (a.featured !== b.featured) return a.featured ? -1 : 1;
		if (a.installed !== b.installed) return a.installed ? -1 : 1;
		return a.name.localeCompare(b.name);
	});

	return {
		source: registry.source,
		registryUrl: registry.url,
		host,
		detectedClients,
		agents: entries,
	};
}

function tarCommand(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
	if (platform === "win32") {
		const sysRoot = env.SystemRoot ?? "C:\\Windows";
		const systemTar = join(sysRoot, "System32", "tar.exe");
		return existsSync(systemTar)
			? systemTar
			: (resolveExecutable("tar", env, platform) ?? "tar.exe");
	}
	return resolveExecutable("tar", env, platform) ?? "/usr/bin/tar";
}

async function runProcess(
	command: string,
	args: readonly string[],
	timeoutMs: number,
): Promise<{ ok: boolean; code: number; stderr: string }> {
	return new Promise((resolvePromise) => {
		let settled = false;
		let stderr = "";
		let child: ReturnType<typeof spawn> | undefined;
		const finish = (code: number) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolvePromise({ ok: code === 0, code, stderr });
		};
		const timer = setTimeout(() => {
			try {
				child?.kill("SIGKILL");
			} catch {}
			finish(-1);
		}, timeoutMs);
		timer.unref?.();
		try {
			child = spawn(command, [...args], {
				shell: false,
				windowsHide: true,
				stdio: ["ignore", "ignore", "pipe"],
			});
			child.stderr?.setEncoding("utf8");
			child.stderr?.on("data", (chunk: string) => {
				if (stderr.length < 8192) stderr += chunk;
			});
			child.on("error", () => finish(-1));
			child.on("close", (code) => finish(code ?? -1));
		} catch {
			finish(-1);
		}
	});
}

async function downloadBinaryArchive(
	url: string,
	destPath: string,
	expectedSha256: string | undefined,
	fetchImpl: AcpFetch = fetch,
): Promise<void> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), ACP_ARCHIVE_TIMEOUT_MS);
	timer.unref?.();
	const hasher = new Bun.CryptoHasher("sha256");
	const handle = await open(destPath, "w");
	let totalBytes = 0;
	try {
		const response = await fetchImpl(url, { redirect: "follow", signal: controller.signal });
		if (!response.ok || !response.body) {
			throw new Error(`Archive download failed with HTTP ${response.status}.`);
		}
		const reader = response.body.getReader();
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) break;
			totalBytes += chunk.value.byteLength;
			if (totalBytes > ACP_ARCHIVE_MAX_BYTES) {
				await reader.cancel().catch(() => {});
				throw new Error("ACP archive exceeds maximum allowed size.");
			}
			hasher.update(chunk.value);
			await handle.write(chunk.value);
		}
	} finally {
		clearTimeout(timer);
		await handle.close();
	}
	if (expectedSha256) {
		const actual = hasher.digest("hex").toLowerCase();
		if (actual !== expectedSha256.toLowerCase()) {
			await rm(destPath, { force: true });
			throw new Error("ACP archive SHA-256 verification failed.");
		}
	}
}

function assertContainedPath(rootDir: string, candidate: string): string {
	const resolvedRoot = resolve(rootDir);
	const resolvedCandidate = resolve(rootDir, candidate);
	const rel = relative(resolvedRoot, resolvedCandidate);
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
		throw new Error("ACP executable path escapes its install directory.");
	}
	return resolvedCandidate;
}

async function unpackArchive(
	archivePath: string,
	archiveUrl: string,
	unpackDir: string,
	cmdRelPath: string,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): Promise<string> {
	const lowerUrl = archiveUrl.toLowerCase().split("?")[0] ?? "";
	if (lowerUrl.endsWith(".exe")) {
		const targetFile = assertContainedPath(unpackDir, cmdRelPath);
		await mkdir(join(targetFile, ".."), { recursive: true });
		await copyFile(archivePath, targetFile);
		return targetFile;
	}
	const tar = tarCommand(env, platform);
	const tarRun = await runProcess(
		tar,
		["-xf", archivePath, "-C", unpackDir],
		ACP_ARCHIVE_TIMEOUT_MS,
	);
	if (!tarRun.ok && lowerUrl.endsWith(".zip")) {
		const unzipBin = resolveExecutable("unzip", env, platform);
		if (unzipBin) {
			const unzipRun = await runProcess(
				unzipBin,
				["-o", "-q", archivePath, "-d", unpackDir],
				ACP_ARCHIVE_TIMEOUT_MS,
			);
			if (!unzipRun.ok) {
				throw new Error("Could not extract ACP zip archive.");
			}
		} else if (platform === "win32") {
			const ps = resolveExecutable("powershell", env, platform);
			if (!ps) throw new Error("Could not extract ACP zip archive.");
			const psRun = await runProcess(
				ps,
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					`Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${unpackDir.replace(/'/g, "''")}' -Force`,
				],
				ACP_ARCHIVE_TIMEOUT_MS,
			);
			if (!psRun.ok) throw new Error("Could not extract ACP zip archive.");
		} else {
			throw new Error("Could not extract ACP archive.");
		}
	} else if (!tarRun.ok) {
		throw new Error("Could not extract ACP archive.");
	}

	const expectedBin = assertContainedPath(unpackDir, cmdRelPath);
	if (existsSync(expectedBin)) {
		const info = await lstat(expectedBin);
		if (info.isSymbolicLink()) throw new Error("ACP binary cannot be a symlink.");
		return expectedBin;
	}
	throw new Error("ACP binary was not found in extracted archive.");
}

function findPackageBinJs(
	prefixDir: string,
	pkgName: string,
	preferredBin?: string,
): string | null {
	try {
		const pkgRoot = join(prefixDir, "node_modules", ...pkgName.split("/"));
		const pkgJsonPath = join(pkgRoot, "package.json");
		if (!existsSync(pkgJsonPath)) return null;
		const parsed: unknown = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
		if (!isRecord(parsed) || !parsed.bin) return null;
		let relBin: string | undefined;
		if (typeof parsed.bin === "string") {
			relBin = parsed.bin;
		} else if (isRecord(parsed.bin)) {
			if (preferredBin && typeof parsed.bin[preferredBin] === "string") {
				relBin = parsed.bin[preferredBin];
			} else {
				const first = Object.values(parsed.bin).find((v): v is string => typeof v === "string");
				relBin = first;
			}
		}
		if (!relBin) return null;
		const resolved = assertContainedPath(pkgRoot, relBin);
		return existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
}

async function installNpmPackageIsolated(
	prefixDir: string,
	pkgSpec: string,
	extraArgs: readonly string[],
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): Promise<{ command: string; args: string[] }> {
	const npmBin = resolveExecutable("npm", env, platform);
	if (npmBin) {
		await mkdir(prefixDir, { recursive: true });
		const res = await runProcess(
			npmBin,
			["install", "--no-save", "--no-audit", "--no-fund", "--prefix", prefixDir, pkgSpec],
			ACP_NPM_INSTALL_TIMEOUT_MS,
		);
		if (res.ok) {
			const pkgName = basePackageName(pkgSpec);
			const binName = pkgName.includes("/") ? (pkgName.split("/").pop() ?? pkgName) : pkgName;
			if (platform !== "win32") {
				const unixBin = join(prefixDir, "node_modules", ".bin", binName);
				if (existsSync(unixBin)) {
					return { command: unixBin, args: [...extraArgs] };
				}
			}
			const jsEntry = findPackageBinJs(prefixDir, pkgName, binName);
			const nodeBin = resolveExecutable("node", env, platform);
			if (jsEntry && nodeBin) {
				return { command: nodeBin, args: [jsEntry, ...extraArgs] };
			}
		}
		log.warn("npm isolated install failed, falling back to npx/bunx", { pkgSpec, code: res.code });
	}
	const npxBin = resolveExecutable("npx", env, platform);
	if (npxBin) {
		return { command: "npx", args: ["-y", pkgSpec, ...extraArgs] };
	}
	const bunxBin = resolveExecutable("bunx", env, platform);
	if (bunxBin) {
		return { command: "bunx", args: [pkgSpec, ...extraArgs] };
	}
	throw new Error("Node.js (npm/npx) or bunx is required to install this ACP adapter.");
}

export async function installAcpStoreAgent(options: {
	registryId: string;
	method?: AcpDistributionKind | undefined;
	clients: readonly AcpClientConfig[];
	env?: NodeJS.ProcessEnv | undefined;
	platform?: NodeJS.Platform | undefined;
	arch?: string | undefined;
	acpRootDir?: string | undefined;
	fetchImpl?: AcpFetch | undefined;
}): Promise<AcpClientConfig> {
	const env = options.env ?? process.env;
	const platform = options.platform ?? process.platform;
	const arch = options.arch ?? process.arch;
	const acpRootDir = options.acpRootDir ?? defaultAcpStoreRoot();
	const host = detectHostEnvironment({ env, platform, arch, acpRootDir });
	const registry = await resolveRegistryAgents({ env, fetchImpl: options.fetchImpl });
	const agent = registry.agents.find((item) => item.id === options.registryId);
	if (!agent) {
		throw new Error(`Unknown ACP Store entry: ${options.registryId}`);
	}

	const { availableMethods, preferredMethod } = supportedMethodsForHost(agent, host);
	const chosenMethod = options.method ?? preferredMethod;
	if (!chosenMethod || !availableMethods.includes(chosenMethod)) {
		throw new Error(`No compatible installation method for ${agent.name} on this OS.`);
	}

	const targetDir = managedAgentDir(agent.id, acpRootDir);
	const stagingRoot = join(acpRootDir, ".staging");
	await mkdir(stagingRoot, { recursive: true });

	let command: string;
	let args: string[];

	if (chosenMethod === "binary") {
		const binTarget = binaryTargetForHost(agent.binary, host.target);
		if (!binTarget) throw new Error(`No binary available for ${host.target ?? "this OS"}.`);
		const stagingRunDir = join(stagingRoot, `${agent.id}-${crypto.randomUUID()}`);
		const archiveFile = join(stagingRunDir, "archive");
		const unpackDir = join(stagingRunDir, "unpacked");
		await mkdir(unpackDir, { recursive: true });
		try {
			await downloadBinaryArchive(
				binTarget.archive,
				archiveFile,
				binTarget.sha256,
				options.fetchImpl,
			);
			const unpackedBin = await unpackArchive(
				archiveFile,
				binTarget.archive,
				unpackDir,
				binTarget.cmd,
				env,
				platform,
			);
			const relBin = relative(unpackDir, unpackedBin);
			await rm(targetDir, { recursive: true, force: true });
			await mkdir(join(targetDir, ".."), { recursive: true });
			await rename(unpackDir, targetDir);
			const finalBin = assertContainedPath(targetDir, relBin);
			if (platform !== "win32") chmodSync(finalBin, 0o755);
			command = finalBin;
			args = [...(binTarget.args ?? [])];
		} finally {
			await rm(stagingRunDir, { recursive: true, force: true });
		}
	} else if (chosenMethod === "npx") {
		if (!agent.npx) throw new Error(`No npm package defined for ${agent.name}.`);
		const stagingRunDir = join(stagingRoot, `${agent.id}-${crypto.randomUUID()}`);
		try {
			const installed = await installNpmPackageIsolated(
				stagingRunDir,
				agent.npx.package,
				agent.npx.args ?? [],
				env,
				platform,
			);
			if (installed.command.startsWith(stagingRunDir)) {
				await rm(targetDir, { recursive: true, force: true });
				await mkdir(join(targetDir, ".."), { recursive: true });
				await rename(stagingRunDir, targetDir);
				command = installed.command.replace(stagingRunDir, targetDir);
				args = installed.args.map((arg) => arg.replace(stagingRunDir, targetDir));
			} else {
				await rm(targetDir, { recursive: true, force: true });
				await mkdir(targetDir, { recursive: true });
				command = installed.command;
				args = installed.args;
			}
		} finally {
			await rm(stagingRunDir, { recursive: true, force: true });
		}
	} else {
		if (!agent.uvx) throw new Error(`No uvx package defined for ${agent.name}.`);
		if (!host.hasUvx) throw new Error("uvx is required to install this ACP adapter.");
		await mkdir(targetDir, { recursive: true });
		command = "uvx";
		args = [agent.uvx.package, ...(agent.uvx.args ?? [])];
	}

	const marker: ManagedInstallRecord = {
		registryId: agent.id,
		clientId: agent.clientId,
		version: agent.version,
		method: chosenMethod,
		command,
		args,
		installedAt: new Date().toISOString(),
	};
	await writeFile(managedInstallMarkerPath(agent.id, acpRootDir), JSON.stringify(marker, null, 2));

	return {
		id: agent.clientId,
		name: agent.name,
		command,
		args,
		enabled: true,
	};
}

export async function uninstallAcpStoreAgent(options: {
	registryId: string;
	acpRootDir?: string;
}): Promise<void> {
	const acpRootDir = options.acpRootDir ?? defaultAcpStoreRoot();
	const targetDir = assertContainedPath(acpRootDir, options.registryId);
	await rm(targetDir, { recursive: true, force: true });
}

export async function installClaudeCliCompanion(options?: {
	env?: NodeJS.ProcessEnv;
	platform?: NodeJS.Platform;
	acpRootDir?: string;
}): Promise<void> {
	const env = options?.env ?? process.env;
	const platform = options?.platform ?? process.platform;
	const acpRootDir = options?.acpRootDir ?? defaultAcpStoreRoot();
	const npmBin = resolveExecutable("npm", env, platform);
	if (!npmBin) {
		throw new Error("npm is required to install Claude Code CLI automatically.");
	}
	const targetDir = managedAgentDir(CLAUDE_CLI_INSTALL_ID, acpRootDir);
	await mkdir(targetDir, { recursive: true });
	const res = await runProcess(
		npmBin,
		[
			"install",
			"--no-save",
			"--no-audit",
			"--no-fund",
			"--prefix",
			targetDir,
			CLAUDE_CLI_NPM_PACKAGE,
		],
		ACP_NPM_INSTALL_TIMEOUT_MS,
	);
	if (!res.ok) {
		throw new Error("Failed to install @anthropic-ai/claude-code via npm.");
	}
}
