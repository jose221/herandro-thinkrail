import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	ANTIGRAVITY_PACKAGE_SOURCE,
	ANTIGRAVITY_PROVIDER_ID,
	type AntigravityProviderActionResult,
	type AntigravityProviderStatus,
} from "@thinkrail/contracts";
import { piPackagesCatalog, usePiRuntime } from "../agent";
import { runBounded } from "../subprocess";

const PROBE_TTL_MS = 30_000;
const VERSION_TIMEOUT_MS = 2_000;
const STATUS_TIMEOUT_MS = 2_500;
const LOGIN_TIMEOUT_MS = 5 * 60_000;
const LOGOUT_TIMEOUT_MS = 10_000;
const MODEL_REFRESH_TIMEOUT_MS = 20_000;

const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;?]*[ -/]*[@-~]`, "g");

export interface AntigravityCliProbe {
	cliInstalled: boolean;
	cliPath?: string;
	cliVersion?: string;
	authenticated: boolean;
	accountEmail?: string;
	accountPlan?: string;
}

type AntigravityCommandRunner = (
	argv: string[],
	timeoutMs: number,
) => Promise<{ ok: boolean; out: string; err: string; timedOut: boolean; launchFailed: boolean }>;

let probeCache: { value: AntigravityCliProbe; observedAt: number } | null = null;
let probeInFlight: Promise<AntigravityCliProbe> | null = null;
let probeEpoch = 0;
let publishChanged: () => void = () => {};

const defaultRunner: AntigravityCommandRunner = async (argv, timeoutMs) => {
	const result = await runBounded(argv, { timeoutMs });
	return {
		ok: result.ok,
		out: result.out,
		err: result.err,
		timedOut: result.timedOut,
		launchFailed: result.launchFailed,
	};
};

let commandRunner: AntigravityCommandRunner = defaultRunner;
let binaryResolver: () => string | undefined = resolveAgyBinary;

export function setAntigravityChangedPublisher(fn: () => void): void {
	publishChanged = fn;
}

export function invalidateAntigravityProbeCache(): void {
	probeCache = null;
	probeInFlight = null;
	probeEpoch += 1;
}

export function configureAntigravityTestHooks(hooks?: {
	resolveBinary?: () => string | undefined;
	runCommand?: AntigravityCommandRunner;
}): void {
	binaryResolver = hooks?.resolveBinary ?? resolveAgyBinary;
	commandRunner = hooks?.runCommand ?? defaultRunner;
	invalidateAntigravityProbeCache();
}

export function resetAntigravityStateForTests(): void {
	binaryResolver = resolveAgyBinary;
	commandRunner = defaultRunner;
	publishChanged = () => {};
	invalidateAntigravityProbeCache();
}

function stripAnsi(text: string): string {
	return text.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
}

export function parseAntigravityCliVersion(output: string): string | undefined {
	const cleaned = stripAnsi(output).trim();
	if (!cleaned) return undefined;
	const firstLine = cleaned.split("\n")[0]?.trim();
	return firstLine || undefined;
}

export function parseAntigravityCliLoginStatus(output: string): {
	authenticated: boolean;
	accountEmail?: string;
	accountPlan?: string;
} {
	const cleaned = stripAnsi(output).trim();
	if (!cleaned) return { authenticated: false };
	const match = /Signed in as\s+([^\s()]+)(?:\s*\(([^)]+)\))?/i.exec(cleaned);
	if (!match) return { authenticated: false };
	const accountEmail = match[1]?.trim();
	const accountPlan = match[2]?.trim();
	return {
		authenticated: true,
		...(accountEmail ? { accountEmail } : {}),
		...(accountPlan ? { accountPlan } : {}),
	};
}

export function resolveAgyBinary(): string | undefined {
	const envOverride = process.env.ANTIGRAVITY_ACP_BIN?.trim();
	if (envOverride) {
		if (envOverride.includes("/") || envOverride.includes("\\")) {
			return existsSync(envOverride) ? envOverride : undefined;
		}
		const found = Bun.which(envOverride);
		if (found) return found;
	}
	const onPath = Bun.which("agy");
	if (onPath) return onPath;
	const home = homedir();
	const candidates =
		process.platform === "win32"
			? [
					join(home, ".local", "bin", "agy.exe"),
					join(home, ".local", "bin", "agy.cmd"),
					...(process.env.LOCALAPPDATA
						? [
								join(process.env.LOCALAPPDATA, "Programs", "antigravity", "agy.exe"),
								join(process.env.LOCALAPPDATA, "Programs", "antigravity", "agy.cmd"),
							]
						: []),
				]
			: [join(home, ".local", "bin", "agy"), "/opt/homebrew/bin/agy", "/usr/local/bin/agy"];
	for (const candidate of candidates) {
		if (existsSync(candidate)) return candidate;
	}
	return undefined;
}

async function runCliProbe(): Promise<AntigravityCliProbe> {
	const cliPath = binaryResolver();
	if (!cliPath) {
		return { cliInstalled: false, authenticated: false };
	}
	const [versionRes, statusRes] = await Promise.all([
		commandRunner([cliPath, "--version"], VERSION_TIMEOUT_MS),
		commandRunner([cliPath, "login", "--status"], STATUS_TIMEOUT_MS),
	]);
	const cliVersion = versionRes.ok ? parseAntigravityCliVersion(versionRes.out) : undefined;
	const auth = statusRes.ok
		? parseAntigravityCliLoginStatus(statusRes.out)
		: { authenticated: false };
	return {
		cliInstalled: !versionRes.launchFailed || !statusRes.launchFailed,
		cliPath,
		...(cliVersion ? { cliVersion } : {}),
		...auth,
	};
}

async function probeAgyCli(force = false): Promise<AntigravityCliProbe> {
	if (!force && probeCache && Date.now() - probeCache.observedAt < PROBE_TTL_MS) {
		return probeCache.value;
	}
	if (!force && probeInFlight) {
		return probeInFlight;
	}
	const epoch = probeEpoch;
	const task = runCliProbe().then((value) => {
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

export function isAntigravityPackageEntry(entry: {
	identity: string;
	name: string;
	source: string;
}): boolean {
	if (entry.identity === ANTIGRAVITY_PACKAGE_SOURCE) return true;
	if (entry.name === "pi-antigravity") return true;
	return entry.source.trim().toLowerCase() === ANTIGRAVITY_PACKAGE_SOURCE;
}

async function inspectAntigravityPackage(disabledPackages: ReadonlySet<string>): Promise<{
	packageInstalled: boolean;
	packageEnabled: boolean;
	packageVersion?: string;
	installedSource?: string;
	switchKeys: string[];
}> {
	try {
		const catalog = await piPackagesCatalog({ projectTrusted: () => false }, disabledPackages);
		const match = catalog.packages.find(
			(pkg) => pkg.scope === "user" && isAntigravityPackageEntry(pkg),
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

export async function getAntigravityPackageInfo(
	disabledPackages: ReadonlySet<string> = new Set(),
): Promise<{
	packageInstalled: boolean;
	packageEnabled: boolean;
	packageVersion?: string;
	installedSource?: string;
	switchKeys: string[];
}> {
	return inspectAntigravityPackage(disabledPackages);
}

export async function getAntigravityProviderStatus(
	disabledPackages: ReadonlySet<string> = new Set(),
	options?: { forceProbe?: boolean },
): Promise<AntigravityProviderStatus> {
	const [cli, pkg, runtimeInfo] = await Promise.all([
		probeAgyCli(options?.forceProbe === true),
		inspectAntigravityPackage(disabledPackages),
		usePiRuntime(async (runtime) => {
			const provider = runtime.getProvider(ANTIGRAVITY_PROVIDER_ID);
			if (!provider) {
				return { providerLoaded: false, modelCount: 0, canOAuth: false };
			}
			return {
				providerLoaded: true,
				modelCount: runtime.getModels(ANTIGRAVITY_PROVIDER_ID).length,
				canOAuth: Boolean(provider.auth.oauth),
			};
		}),
	]);

	return {
		cliInstalled: cli.cliInstalled,
		...(cli.cliPath ? { cliPath: cli.cliPath } : {}),
		...(cli.cliVersion ? { cliVersion: cli.cliVersion } : {}),
		authenticated: cli.authenticated,
		...(cli.accountEmail ? { accountEmail: cli.accountEmail } : {}),
		...(cli.accountPlan ? { accountPlan: cli.accountPlan } : {}),
		packageInstalled: pkg.packageInstalled,
		packageEnabled: pkg.packageEnabled,
		...(pkg.packageVersion ? { packageVersion: pkg.packageVersion } : {}),
		providerLoaded: runtimeInfo.providerLoaded,
		modelCount: runtimeInfo.modelCount,
		canOAuth: runtimeInfo.canOAuth,
	};
}

export async function refreshAntigravityProviderModels(): Promise<void> {
	await usePiRuntime(async (runtime) => {
		if (!runtime.getProvider(ANTIGRAVITY_PROVIDER_ID)) return;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), MODEL_REFRESH_TIMEOUT_MS);
		timer.unref?.();
		try {
			await runtime.refresh({
				providers: [ANTIGRAVITY_PROVIDER_ID],
				allowNetwork: true,
				force: true,
				signal: controller.signal,
			});
		} catch {
			// Best-effort refresh; last-known-good catalog stays in place.
		} finally {
			clearTimeout(timer);
		}
	});
}

export async function refreshAntigravityProvider(
	disabledPackages: ReadonlySet<string> = new Set(),
): Promise<AntigravityProviderActionResult> {
	invalidateAntigravityProbeCache();
	await refreshAntigravityProviderModels();
	const status = await getAntigravityProviderStatus(disabledPackages, { forceProbe: true });
	publishChanged();
	return { ok: true, status };
}

export async function loginAntigravityCli(
	disabledPackages: ReadonlySet<string> = new Set(),
): Promise<AntigravityProviderActionResult> {
	const cliPath = binaryResolver();
	if (!cliPath) {
		const status = await getAntigravityProviderStatus(disabledPackages, { forceProbe: true });
		return {
			ok: false,
			status,
			error: "Antigravity CLI (agy) was not found on PATH.",
		};
	}
	const res = await commandRunner([cliPath, "acp", "--login"], LOGIN_TIMEOUT_MS);
	invalidateAntigravityProbeCache();
	if (res.ok) {
		await refreshAntigravityProviderModels();
	}
	const status = await getAntigravityProviderStatus(disabledPackages, { forceProbe: true });
	publishChanged();
	if (!res.ok) {
		const detail = stripAnsi(res.err || res.out).trim();
		return {
			ok: false,
			status,
			error: detail || "Antigravity OAuth sign-in did not complete.",
		};
	}
	return { ok: true, status };
}

export async function logoutAntigravityProvider(
	disabledPackages: ReadonlySet<string> = new Set(),
): Promise<AntigravityProviderActionResult> {
	const cliPath = binaryResolver();
	let cliError: string | undefined;
	if (cliPath) {
		const res = await commandRunner([cliPath, "logout"], LOGOUT_TIMEOUT_MS);
		if (!res.ok) {
			const detail = stripAnsi(res.err || res.out).trim();
			cliError = detail || "Failed to sign out of Antigravity CLI.";
		}
	}
	try {
		await usePiRuntime(async (runtime) => {
			if (runtime.getProvider(ANTIGRAVITY_PROVIDER_ID)) {
				await runtime.logout(ANTIGRAVITY_PROVIDER_ID);
			}
		});
	} catch {
		// Ignore missing stored Pi credential if auth only existed in `agy`.
	}
	invalidateAntigravityProbeCache();
	const status = await getAntigravityProviderStatus(disabledPackages, { forceProbe: true });
	publishChanged();
	if (cliError) {
		return { ok: false, status, error: cliError };
	}
	return { ok: true, status };
}
