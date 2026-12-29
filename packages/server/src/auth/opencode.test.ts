import { afterEach, describe, expect, test } from "bun:test";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { configurePiRuntime } from "../agent";
import {
	configureOpencodeTestHooks,
	getOpencodeProviderStatus,
	isOpencodePackageEntry,
	parseOpencodeAuthListCount,
	parseOpencodeCliVersion,
	parseOpencodeModelsCount,
	refreshOpencodeProvider,
	resetOpencodeStateForTests,
	setOpencodeChangedPublisher,
} from "./opencode";

function fakeRuntime(options: { hasOpencode?: boolean; modelCount?: number }): ModelRuntime {
	const has = options.hasOpencode === true;
	const models = Array.from({ length: options.modelCount ?? 0 }, (_, idx) => ({
		provider: "opencode-cli",
		id: `opencode/model-${idx}`,
		name: `Model ${idx}`,
	}));
	return {
		getProviders: () => (has ? [{ id: "opencode-cli", name: "OpenCode CLI" }] : []),
		getProvider: (id: string) =>
			has && id === "opencode-cli"
				? { id: "opencode-cli", name: "OpenCode CLI", auth: {} }
				: undefined,
		getModels: (id: string) => (has && id === "opencode-cli" ? models : []),
	} as unknown as ModelRuntime;
}

afterEach(() => {
	resetOpencodeStateForTests();
	configurePiRuntime(null);
});

describe("OpenCode CLI parsers", () => {
	test("parseOpencodeCliVersion normalizes version strings", () => {
		expect(parseOpencodeCliVersion("opencode v2.6.4\n")).toBe("v2.6.4");
		expect(parseOpencodeCliVersion("\u001b[36m2.6.4\u001b[0m\n")).toBe("2.6.4");
		expect(parseOpencodeCliVersion("   ")).toBeUndefined();
	});

	test("parseOpencodeAuthListCount counts stored credentials", () => {
		expect(parseOpencodeAuthListCount("DeepSeek  API key  stored\nOpenAI  OAuth  stored\n")).toBe(
			2,
		);
		expect(parseOpencodeAuthListCount("No credentials stored.\n")).toBe(0);
	});

	test("parseOpencodeModelsCount counts provider/model lines", () => {
		const raw = [
			"deepseek/deepseek-flash",
			"opencode/big-pickle",
			"opencode/deepseek-v4.1-flash-free",
			"",
		].join("\n");
		expect(parseOpencodeModelsCount(raw)).toBe(3);
	});

	test("isOpencodePackageEntry matches npm:opencode-pi entries", () => {
		expect(
			isOpencodePackageEntry({
				identity: "npm:opencode-pi",
				name: "opencode-pi",
				source: "npm:opencode-pi",
			}),
		).toBe(true);
		expect(
			isOpencodePackageEntry({
				identity: "npm:other",
				name: "other",
				source: "npm:other",
			}),
		).toBe(false);
	});
});

describe("OpenCode provider status", () => {
	test("reports cliInstalled=false cleanly when opencode is absent", async () => {
		configurePiRuntime(fakeRuntime({ hasOpencode: false }));
		configureOpencodeTestHooks({ resolveBinary: () => undefined });

		const status = await getOpencodeProviderStatus(new Set(), { forceProbe: true });
		expect(status.cliInstalled).toBe(false);
		expect(status.authEntryCount).toBe(0);
		expect(status.cliModelCount).toBe(0);
		expect(status.providerLoaded).toBe(false);
		expect(status.modelCount).toBe(0);
	});

	test("reports CLI version, auth count, CLI model count, and loaded Pi provider state", async () => {
		configurePiRuntime(fakeRuntime({ hasOpencode: true, modelCount: 10 }));
		configureOpencodeTestHooks({
			resolveBinary: () => "/Users/dev/.opencode/bin/opencode",
			runCommand: async (argv) => {
				if (argv.includes("--version")) {
					return {
						ok: true,
						out: "opencode v2.6.4\n",
						err: "",
						timedOut: false,
						launchFailed: false,
					};
				}
				if (argv.includes("auth") && argv.includes("list")) {
					return {
						ok: true,
						out: "DeepSeek  API key  stored\n",
						err: "",
						timedOut: false,
						launchFailed: false,
					};
				}
				if (argv.includes("models")) {
					return {
						ok: true,
						out: "opencode/big-pickle\nopencode/deepseek-v4.1-flash-free\n",
						err: "",
						timedOut: false,
						launchFailed: false,
					};
				}
				return { ok: false, out: "", err: "unexpected", timedOut: false, launchFailed: false };
			},
		});

		const status = await getOpencodeProviderStatus(new Set(), { forceProbe: true });
		expect(status.cliInstalled).toBe(true);
		expect(status.cliPath).toBe("/Users/dev/.opencode/bin/opencode");
		expect(status.cliVersion).toBe("v2.6.4");
		expect(status.authEntryCount).toBe(1);
		expect(status.cliModelCount).toBe(2);
		expect(status.providerLoaded).toBe(true);
		expect(status.modelCount).toBe(10);
	});

	test("refreshOpencodeProvider invalidates cache and publishes change", async () => {
		let published = 0;
		configurePiRuntime(fakeRuntime({ hasOpencode: true, modelCount: 6 }));
		setOpencodeChangedPublisher(() => {
			published += 1;
		});
		configureOpencodeTestHooks({
			resolveBinary: () => "/usr/local/bin/opencode",
			runCommand: async (argv) => {
				if (argv.includes("--version")) {
					return {
						ok: true,
						out: "opencode v2.6.4",
						err: "",
						timedOut: false,
						launchFailed: false,
					};
				}
				if (argv.includes("models")) {
					return {
						ok: true,
						out: "opencode/big-pickle\n",
						err: "",
						timedOut: false,
						launchFailed: false,
					};
				}
				return { ok: true, out: "", err: "", timedOut: false, launchFailed: false };
			},
		});

		const result = await refreshOpencodeProvider();
		expect(result.ok).toBe(true);
		expect(result.status.modelCount).toBe(6);
		expect(published).toBe(1);
	});
});
