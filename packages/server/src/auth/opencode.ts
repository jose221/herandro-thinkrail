import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	OPENCODE_CLI_PROVIDER_ID,
	OPENCODE_PACKAGE_SOURCE,
	type OpencodeProviderActionResult,
	type OpencodeProviderStatus,
} from "@thinkrail/contracts";
import { piPackagesCatalog, usePiRuntime } from "../agent";
import { runBounded } from "../subprocess";

const PROBE_TTL_MS = 30_000;
const VERSION_TIMEOUT_MS = 2_000;
const AUTH_LIST_TIMEOUT_MS = 3_000;
const MODELS_TIMEOUT_MS = 3_000;

const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;?]*[ -/]*[@-~]`, "g");

export interface OpencodeCliProbe {
	cliInstalled: boolean;
	cliPath?: string;
	cliVersion?: string;
	authEntryCount: number;
	cliModelCount: number;
}

type OpencodeCommandRunner = (
	argv: string[],
	timeoutMs: number,
) => Promise<{ ok: boolean; out: string; err: string; timedOut: boolean; launchFailed: boolean }>;

let probeCache: { value: OpencodeCliProbe; observedAt: number } | null = null;
let probeInFlight: Promise<OpencodeCliProbe> | null = null;
let probeEpoch = 0;
let publishChanged: () => void = () => {};

const defaultRunner: OpencodeCommandRunner = async (argv, timeoutMs) => {
	const result = await runBounded(argv, { timeoutMs });
	return {
		ok: result.ok,
		out: result.out,
		err: result.err,
		timedOut: result.timedOut,
		launchFailed: result.launchFailed,
	};
};

let commandRunner: OpencodeCommandRunner = defaultRunner;
let binaryResolver: () => string | undefined = resolveOpencodeBinary;

export function setOpencodeChangedPublisher(fn: () => void): void {
	publishChanged = fn;
}

export function invalidateOpencodeProbeCache(): void {
	probeCache = null;
	probeInFlight = null;
	probeEpoch += 1;
}

export function configureOpencodeTestHooks(hooks?: {
	resolveBinary?: () => string | undefined;
	runCommand?: OpencodeCommandRunner;
}): void {
	binaryResolver = hooks?.resolveBinary ?? resolveOpencodeBinary;
	commandRunner = hooks?.runCommand ?? defaultRunner;
	invalidateOpencodeProbeCache();
}

export function resetOpencodeStateForTests(): void {
	binaryResolver = resolveOpencodeBinary;
	commandRunner = defaultRunner;
	publishChanged = () => {};
	invalidateOpencodeProbeCache();
}

function stripAnsi(text: string): string {
	return text.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
}

export function parseOpencodeCliVersion(output: string): string | undefined {
	const cleaned = stripAnsi(output).trim();
	if (!cleaned) return undefined;
	const firstLine = cleaned.split("\n")[0]?.trim();
	if (!firstLine) return undefined;
	return firstLine.replace(/^opencode\s+/i, "").trim() || firstLine;
}

export function parseOpencodeAuthListCount(output: string): number {
	const cleaned = stripAnsi(output).trim();
	if (!cleaned) return 0;
	let count = 0;
	for (const rawLine of cleaned.split("\n")) {
		const line = rawLine.trim();
		if (!line) continue;
		if (/^(no\s+|none\b|provider\b|name\b|─|━|-+$)/i.test(line)) continue;
		if (/\b(stored|oauth|api\s*key|token|active)\b/i.test(line)) count += 1;
	}
	return count;
}

export function parseOpencodeModelsCount(output: string): number {
	const cleaned = stripAnsi(output).trim();
	if (!cleaned) return 0;
	let count = 0;
	for (const rawLine of cleaned.split("\n")) {
		const line = rawLine.trim();
		if (!line) continue;
		if (/^[a-z0-9._-]+\/[a-z0-9._:-]+$/i.test(line)) count += 1;
	}
	return count;
}

export function resolveOpencodeBinary(): string | undefined {
	const envOverride = process.env.OPENCODE_PI_BIN?.trim();
	if (envOverride) {
		if (envOverride.includes("/") || envOverride.includes("\\")) {
			return existsSync(envOverride) ? envOverride : undefined;
		}
		const found = Bun.which(envOverride);
		if (found) return found;
	}
	const onPath = Bun.which("opencode");
	if (onPath) return onPath;
	const home = homedir();
	const candidates =
		process.platform === "win32"
			? [
					join(home, ".opencode", "bin", "opencode.exe"),
					join(home, ".opencode", "bin", "opencode.cmd"),
					join(home, ".local", "bin", "opencode.exe"),
					join(home, ".local", "bin", "opencode.cmd"),
				]
			: [
					join(home, ".opencode", "bin", "opencode"),
					join(home, ".local", "bin", "opencode"),
					"/opt/homebrew/bin/opencode",
					"/usr/local/bin/opencode",
				];
	for (const candidate of candidates) {
		if (existsSync(candidate)) return candidate;
	}
	return undefined;
}

async function runCliProbe(includeDetails: boolean): Promise<OpencodeCliProbe> {
	const cliPath = binaryResolver();
	if (!cliPath) {
		return { cliInstalled: false, authEntryCount: 0, cliModelCount: 0 };
	}
	const versionRes = await commandRunner([cliPath, "--version"], VERSION_TIMEOUT_MS);
	const cliVersion = versionRes.ok ? parseOpencodeCliVersion(versionRes.out) : undefined;
	if (!includeDetails) {
		return {
			cliInstalled: !versionRes.launchFailed,
			cliPath,
			...(cliVersion ? { cliVersion } : {}),
			authEntryCount: probeCache?.value.authEntryCount ?? 0,
			cliModelCount: probeCache?.value.cliModelCount ?? 0,
		};
	}
	const standaloneArgs = cliVersion && /^v?2\./i.test(cliVersion) ? ["--standalone"] : [];
	const [authRes, modelsRes] = await Promise.all([
		commandRunner([cliPath, ...standaloneArgs, "auth", "list"], AUTH_LIST_TIMEOUT_MS),
		commandRunner([cliPath, ...standaloneArgs, "models"], MODELS_TIMEOUT_MS),
	]);
	const authEntryCount =
		authRes.ok || authRes.out.trim().length > 0 ? parseOpencodeAuthListCount(authRes.out) : 0;
	const cliModelCount =
		modelsRes.ok || modelsRes.out.trim().length > 0 ? parseOpencodeModelsCount(modelsRes.out) : 0;
	return {
		cliInstalled: !versionRes.launchFailed || !modelsRes.launchFailed,
		cliPath,
		...(cliVersion ? { cliVersion } : {}),
		authEntryCount,
		cliModelCount,
	};
}

async function probeOpencodeCli(force = false): Promise<OpencodeCliProbe> {
	if (!force && probeCache && Date.now() - probeCache.observedAt < PROBE_TTL_MS) {
		return probeCache.value;
	}
	if (!force && probeInFlight) {
		return probeInFlight;
	}
	const epoch = probeEpoch;
	const task = runCliProbe(force).then((value) => {
		if (epoch === probeEpoch) {
			probeCache = { value, observedAt: Date.now() };
		}
		return value;
	});
	const tracked = task.finally(() => {
		if (probeInFlight === tracked) probeInFlight = null;
	});
	probeInFlight = tracked;
	return tracked;
}

export function isOpencodePackageEntry(entry: {
	identity: string;
	name: string;
	source: string;
}): boolean {
	if (entry.identity === OPENCODE_PACKAGE_SOURCE) return true;
	if (entry.name === "opencode-pi") return true;
	return entry.source.trim().toLowerCase() === OPENCODE_PACKAGE_SOURCE;
}

async function inspectOpencodePackage(disabledPackages: ReadonlySet<string>): Promise<{
	packageInstalled: boolean;
	packageEnabled: boolean;
	packageVersion?: string;
	installedSource?: string;
	switchKeys: string[];
}> {
	try {
		const catalog = await piPackagesCatalog({ projectTrusted: () => false }, disabledPackages);
		const match = catalog.packages.find(
			(pkg) => pkg.scope === "user" && isOpencodePackageEntry(pkg),
		);
		if (!match) {
			return { packageInstalled: false, packageEnabled: false, switchKeys: [] };
		}
		return {
			packageInstalled: Boolean(match.installedPath),
			packageEnabled: match.enabled,
			...(match.version ? { packageVersion: match.version } : {}),
			installedSource: match.source,
			switchKeys: [match.identity, ...match.switchKeys],
		};
	} catch {
		return { packageInstalled: false, packageEnabled: false, switchKeys: [] };
	}
}

export async function getOpencodePackageInfo(
	disabledPackages: ReadonlySet<string> = new Set(),
): Promise<{
	packageInstalled: boolean;
	packageEnabled: boolean;
	packageVersion?: string;
	installedSource?: string;
	switchKeys: string[];
}> {
	return inspectOpencodePackage(disabledPackages);
}

export async function getOpencodeProviderStatus(
	disabledPackages: ReadonlySet<string> = new Set(),
	options?: { forceProbe?: boolean },
): Promise<OpencodeProviderStatus> {
	const [cli, pkg, runtimeInfo] = await Promise.all([
		probeOpencodeCli(options?.forceProbe === true),
		inspectOpencodePackage(disabledPackages),
		usePiRuntime(async (runtime) => {
			const provider = runtime.getProvider(OPENCODE_CLI_PROVIDER_ID);
			if (!provider) {
				return { providerLoaded: false, modelCount: 0 };
			}
			return {
				providerLoaded: true,
				modelCount: runtime.getModels(OPENCODE_CLI_PROVIDER_ID).length,
			};
		}),
	]);

	return {
		cliInstalled: cli.cliInstalled,
		...(cli.cliPath ? { cliPath: cli.cliPath } : {}),
		...(cli.cliVersion ? { cliVersion: cli.cliVersion } : {}),
		authEntryCount: cli.authEntryCount,
		cliModelCount: cli.cliModelCount,
		packageInstalled: pkg.packageInstalled,
		packageEnabled: pkg.packageEnabled,
		...(pkg.packageVersion ? { packageVersion: pkg.packageVersion } : {}),
		providerLoaded: runtimeInfo.providerLoaded,
		modelCount: runtimeInfo.modelCount,
	};
}

export async function refreshOpencodeProvider(
	disabledPackages: ReadonlySet<string> = new Set(),
): Promise<OpencodeProviderActionResult> {
	invalidateOpencodeProbeCache();
	const status = await getOpencodeProviderStatus(disabledPackages, { forceProbe: true });
	publishChanged();
	return { ok: true, status };
}
