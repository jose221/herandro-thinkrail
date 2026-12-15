import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_ACP_CLIENTS } from "@thinkrail/contracts";
import {
	ACP_REGISTRY_URL_ENV,
	type AcpFetch,
	detectHostEnvironment,
	detectPlatformTarget,
	installAcpStoreAgent,
	listAcpStoreCatalog,
	parseAcpRegistry,
	resetAcpStoreCacheForTests,
	uninstallAcpStoreAgent,
} from "./store";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function makeFakeExecutable(dir: string, name: string): string {
	const file = join(dir, process.platform === "win32" ? `${name}.cmd` : name);
	writeFileSync(file, process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\nexit 0\n");
	if (process.platform !== "win32") chmodSync(file, 0o755);
	return file;
}

beforeEach(() => {
	resetAcpStoreCacheForTests();
});

afterEach(() => {
	resetAcpStoreCacheForTests();
	delete process.env[ACP_REGISTRY_URL_ENV];
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("ACP store platform detection", () => {
	test("maps macOS, Linux, and Windows architectures to ACP registry targets", () => {
		expect(detectPlatformTarget("darwin", "arm64")).toEqual({
			os: "macos",
			arch: "arm64",
			target: "darwin-aarch64",
		});
		expect(detectPlatformTarget("darwin", "x64")).toEqual({
			os: "macos",
			arch: "x64",
			target: "darwin-x86_64",
		});
		expect(detectPlatformTarget("linux", "x64")).toEqual({
			os: "linux",
			arch: "x64",
			target: "linux-x86_64",
		});
		expect(detectPlatformTarget("win32", "x64")).toEqual({
			os: "windows",
			arch: "x64",
			target: "windows-x86_64",
		});
	});

	test("detects installed PATH tools and Claude CLI auth state without spawning", () => {
		const binDir = makeTempDir("acp-bin-");
		const acpRoot = makeTempDir("acp-root-");
		makeFakeExecutable(binDir, "claude");
		makeFakeExecutable(binDir, "npm");
		const host = detectHostEnvironment({
			env: { PATH: binDir },
			platform: process.platform,
			arch: process.arch,
			acpRootDir: acpRoot,
			claudeAuth: { authenticated: true, plan: "max" },
		});
		expect(host.hasNpm).toBe(true);
		expect(host.hasNpx).toBe(false);
		expect(host.claudeCliInstalled).toBe(true);
		expect(host.claudeCliAuthenticated).toBe(true);
		expect(host.claudeCliPlan).toBe("max");
	});
});

describe("ACP registry parsing and fallback", () => {
	test("validates safe entries, drops icon URLs, and rejects unsafe targets", () => {
		const parsed = parseAcpRegistry({
			version: "1.0.0",
			agents: [
				{
					id: "valid-agent",
					name: "Valid Agent",
					version: "1.2.3",
					description: "Safe",
					icon: "https://evil.example/tracker.svg",
					distribution: {
						binary: {
							"darwin-aarch64": {
								archive: "https://example.com/agent.tar.gz",
								cmd: "./agent",
								sha256: "a".repeat(64),
							},
							"linux-x86_64": {
								archive: "http://insecure.example/agent.tar.gz",
								cmd: "./agent",
							},
							"windows-x86_64": {
								archive: "https://example.com/agent.zip",
								cmd: "../escape.exe",
							},
						},
					},
				},
			],
		});
		expect(parsed).toHaveLength(1);
		expect(parsed?.[0]?.binary["darwin-aarch64"]).toBeDefined();
		expect(parsed?.[0]?.binary["linux-x86_64"]).toBeUndefined();
		expect(parsed?.[0]?.binary["windows-x86_64"]).toBeUndefined();
		expect("icon" in (parsed?.[0] ?? {})).toBe(false);
	});

	test("falls back to curated offline catalog when PI_OFFLINE is set and detects installed PATH agents", async () => {
		const binDir = makeTempDir("acp-path-");
		const acpRoot = makeTempDir("acp-managed-");
		makeFakeExecutable(binDir, "opencode");
		const catalog = await listAcpStoreCatalog({
			clients: DEFAULT_ACP_CLIENTS,
			env: { PATH: binDir, PI_OFFLINE: "1" },
			acpRootDir: acpRoot,
		});
		expect(catalog.source).toBe("fallback");
		const opencode = catalog.agents.find((a) => a.clientId === "opencode");
		const claude = catalog.agents.find((a) => a.clientId === "claude");
		expect(opencode?.installed).toBe(true);
		expect(opencode?.installSource).toBe("path");
		expect(opencode?.featured).toBe(true);
		expect(claude?.installed).toBe(false);
		expect(claude?.requiresClaudeCli).toBe(true);
	});
});

describe("ACP store verified binary install & uninstall", () => {
	test("downloads, verifies SHA-256, extracts, and uninstalls a binary archive", async () => {
		if (process.platform === "win32") return;
		const workDir = makeTempDir("acp-archive-");
		const srcDir = join(workDir, "src");
		const acpRoot = join(workDir, "managed");
		mkdirSync(srcDir, { recursive: true });
		const binFile = join(srcDir, "demo-acp");
		writeFileSync(binFile, "#!/bin/sh\necho ok\n");
		chmodSync(binFile, 0o755);
		const archivePath = join(workDir, "demo-acp.tar.gz");
		const tarRes = spawnSync("tar", ["-czf", archivePath, "-C", srcDir, "demo-acp"]);
		expect(tarRes.status).toBe(0);

		const archiveBytes = await Bun.file(archivePath).arrayBuffer();
		const sha256 = new Bun.CryptoHasher("sha256").update(archiveBytes).digest("hex");

		const target = detectPlatformTarget(process.platform, process.arch).target;
		expect(target).not.toBeNull();
		if (!target) return;

		const registryFile = join(workDir, "registry.json");
		writeFileSync(
			registryFile,
			JSON.stringify({
				version: "1.0.0",
				agents: [
					{
						id: "demo-acp",
						name: "Demo ACP",
						version: "0.1.0",
						description: "Test ACP agent",
						distribution: {
							binary: {
								[target]: {
									archive: "http://127.0.0.1:9999/demo-acp.tar.gz",
									cmd: "./demo-acp",
									args: ["--acp"],
									sha256,
								},
							},
						},
					},
				],
			}),
		);

		const fakeFetch: AcpFetch = async () => new Response(archiveBytes, { status: 200 });

		const installed = await installAcpStoreAgent({
			registryId: "demo-acp",
			method: "binary",
			clients: [],
			env: { ...process.env, [ACP_REGISTRY_URL_ENV]: pathToFileURL(registryFile).href },
			acpRootDir: acpRoot,
			fetchImpl: fakeFetch,
		});

		expect(installed.id).toBe("demo-acp");
		expect(installed.enabled).toBe(true);
		expect(installed.args).toEqual(["--acp"]);
		expect(existsSync(installed.command)).toBe(true);

		const catalog = await listAcpStoreCatalog({
			clients: [installed],
			env: { ...process.env, [ACP_REGISTRY_URL_ENV]: pathToFileURL(registryFile).href },
			acpRootDir: acpRoot,
		});
		const demo = catalog.agents.find((a) => a.id === "demo-acp");
		expect(demo?.installed).toBe(true);
		expect(demo?.managed).toBe(true);
		expect(demo?.enabled).toBe(true);

		await uninstallAcpStoreAgent({ registryId: "demo-acp", acpRootDir: acpRoot });
		expect(existsSync(installed.command)).toBe(false);
	});

	test("rejects archives whose SHA-256 does not match the registry manifest", async () => {
		if (process.platform === "win32") return;
		const workDir = makeTempDir("acp-badhash-");
		const acpRoot = join(workDir, "managed");
		const target = detectPlatformTarget(process.platform, process.arch).target;
		if (!target) return;

		const registryFile = join(workDir, "registry.json");
		writeFileSync(
			registryFile,
			JSON.stringify({
				version: "1.0.0",
				agents: [
					{
						id: "demo-acp",
						name: "Demo ACP",
						version: "0.1.0",
						description: "Test",
						distribution: {
							binary: {
								[target]: {
									archive: "http://127.0.0.1:9999/demo-acp.tar.gz",
									cmd: "./demo-acp",
									sha256: "0".repeat(64),
								},
							},
						},
					},
				],
			}),
		);

		await expect(
			installAcpStoreAgent({
				registryId: "demo-acp",
				method: "binary",
				clients: [],
				env: { ...process.env, [ACP_REGISTRY_URL_ENV]: pathToFileURL(registryFile).href },
				acpRootDir: acpRoot,
				fetchImpl: async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
			}),
		).rejects.toThrow("SHA-256");
	});
});
