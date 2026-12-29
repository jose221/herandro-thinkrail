import { afterEach, describe, expect, test } from "bun:test";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { configurePiRuntime } from "../agent";
import {
	configureAntigravityTestHooks,
	getAntigravityProviderStatus,
	isAntigravityPackageEntry,
	loginAntigravityCli,
	logoutAntigravityProvider,
	parseAntigravityCliLoginStatus,
	parseAntigravityCliVersion,
	refreshAntigravityProvider,
	resetAntigravityStateForTests,
	setAntigravityChangedPublisher,
} from "./antigravity";

function fakeRuntime(options: {
	hasAntigravity?: boolean;
	canOAuth?: boolean;
	modelCount?: number;
	onLogout?: (providerId: string) => void;
	onRefresh?: (opts?: { providers?: string[]; allowNetwork?: boolean; force?: boolean }) => void;
}): ModelRuntime {
	const has = options.hasAntigravity === true;
	const models = Array.from({ length: options.modelCount ?? 0 }, (_, idx) => ({
		provider: "antigravity",
		id: `model-${idx}`,
		name: `Model ${idx}`,
	}));
	return {
		getProviders: () => (has ? [{ id: "antigravity", name: "Antigravity" }] : []),
		getProvider: (id: string) =>
			has && id === "antigravity"
				? {
						id: "antigravity",
						name: "Antigravity",
						auth: options.canOAuth === false ? {} : { oauth: { name: "Antigravity" } },
					}
				: undefined,
		getModels: (id: string) => (has && id === "antigravity" ? models : []),
		refresh: async (opts: { providers?: string[]; allowNetwork?: boolean; force?: boolean }) => {
			options.onRefresh?.(opts);
			return { aborted: false, errors: new Map() };
		},
		logout: async (providerId: string) => {
			options.onLogout?.(providerId);
		},
	} as unknown as ModelRuntime;
}

afterEach(() => {
	resetAntigravityStateForTests();
	configurePiRuntime(null);
});

describe("Antigravity CLI parsers", () => {
	test("parseAntigravityCliVersion strips ANSI and keeps first line", () => {
		expect(parseAntigravityCliVersion("\u001b[32m1.6.5\u001b[0m\nextra")).toBe("1.6.5");
		expect(parseAntigravityCliVersion("   ")).toBeUndefined();
	});

	test("parseAntigravityCliLoginStatus extracts Google OAuth email and plan", () => {
		expect(
			parseAntigravityCliLoginStatus("Signed in as dev@example.com (Google OAuth).\n"),
		).toEqual({
			authenticated: true,
			accountEmail: "dev@example.com",
			accountPlan: "Google OAuth",
		});
		expect(parseAntigravityCliLoginStatus("Not signed in.\n")).toEqual({
			authenticated: false,
		});
	});

	test("isAntigravityPackageEntry matches npm:pi-antigravity entries", () => {
		expect(
			isAntigravityPackageEntry({
				identity: "npm:pi-antigravity",
				name: "pi-antigravity",
				source: "npm:pi-antigravity",
			}),
		).toBe(true);
		expect(
			isAntigravityPackageEntry({
				identity: "git:github.com/Rahularya01/pi-antigravity",
				name: "pi-antigravity",
				source: "git:github.com/Rahularya01/pi-antigravity",
			}),
		).toBe(true);
		expect(
			isAntigravityPackageEntry({
				identity: "npm:other-pkg",
				name: "other-pkg",
				source: "npm:other-pkg",
			}),
		).toBe(false);
	});
});

describe("Antigravity provider status and OAuth actions", () => {
	test("reports cliInstalled=false cleanly when agy is missing", async () => {
		configurePiRuntime(fakeRuntime({ hasAntigravity: false }));
		configureAntigravityTestHooks({ resolveBinary: () => undefined });

		const status = await getAntigravityProviderStatus(new Set(), { forceProbe: true });
		expect(status.cliInstalled).toBe(false);
		expect(status.authenticated).toBe(false);
		expect(status.providerLoaded).toBe(false);
		expect(status.modelCount).toBe(0);
		expect(status.canOAuth).toBe(false);
	});

	test("reports CLI version, Google OAuth identity, and loaded Pi provider state", async () => {
		configurePiRuntime(fakeRuntime({ hasAntigravity: true, canOAuth: true, modelCount: 4 }));
		configureAntigravityTestHooks({
			resolveBinary: () => "/usr/local/bin/agy",
			runCommand: async (argv) => {
				if (argv[1] === "--version") {
					return { ok: true, out: "1.6.5\n", err: "", timedOut: false, launchFailed: false };
				}
				if (argv[1] === "login" && argv[2] === "--status") {
					return {
						ok: true,
						out: "Signed in as user@example.com (Google OAuth).\n",
						err: "",
						timedOut: false,
						launchFailed: false,
					};
				}
				return { ok: false, out: "", err: "unexpected", timedOut: false, launchFailed: false };
			},
		});

		const status = await getAntigravityProviderStatus(new Set(), { forceProbe: true });
		expect(status.cliInstalled).toBe(true);
		expect(status.cliPath).toBe("/usr/local/bin/agy");
		expect(status.cliVersion).toBe("1.6.5");
		expect(status.authenticated).toBe(true);
		expect(status.accountEmail).toBe("user@example.com");
		expect(status.accountPlan).toBe("Google OAuth");
		expect(status.providerLoaded).toBe(true);
		expect(status.modelCount).toBe(4);
		expect(status.canOAuth).toBe(true);
	});

	test("loginAntigravityCli runs agy acp --login, refreshes models, and publishes change", async () => {
		const calls: string[][] = [];
		let refreshed = false;
		let published = 0;
		let signedIn = false;

		configurePiRuntime(
			fakeRuntime({
				hasAntigravity: true,
				canOAuth: true,
				modelCount: 2,
				onRefresh: (opts) => {
					if (opts?.providers?.includes("antigravity") && opts.allowNetwork) refreshed = true;
				},
			}),
		);
		setAntigravityChangedPublisher(() => {
			published += 1;
		});
		configureAntigravityTestHooks({
			resolveBinary: () => "/usr/local/bin/agy",
			runCommand: async (argv) => {
				calls.push(argv);
				if (argv[1] === "acp" && argv[2] === "--login") {
					signedIn = true;
					return { ok: true, out: "", err: "", timedOut: false, launchFailed: false };
				}
				if (argv[1] === "--version") {
					return { ok: true, out: "1.6.5\n", err: "", timedOut: false, launchFailed: false };
				}
				if (argv[1] === "login" && argv[2] === "--status") {
					return signedIn
						? {
								ok: true,
								out: "Signed in as fresh@example.com (Google OAuth).\n",
								err: "",
								timedOut: false,
								launchFailed: false,
							}
						: { ok: false, out: "Not signed in.\n", err: "", timedOut: false, launchFailed: false };
				}
				return { ok: false, out: "", err: "", timedOut: false, launchFailed: false };
			},
		});

		const result = await loginAntigravityCli();
		expect(result.ok).toBe(true);
		expect(result.status.authenticated).toBe(true);
		expect(result.status.accountEmail).toBe("fresh@example.com");
		expect(refreshed).toBe(true);
		expect(published).toBe(1);
		expect(calls.some((argv) => argv[1] === "acp" && argv[2] === "--login")).toBe(true);
	});

	test("logoutAntigravityProvider signs out of both agy CLI and Pi runtime", async () => {
		const loggedOutProviders: string[] = [];
		let agyLoggedOut = false;
		let published = 0;

		configurePiRuntime(
			fakeRuntime({
				hasAntigravity: true,
				canOAuth: true,
				modelCount: 1,
				onLogout: (id) => loggedOutProviders.push(id),
			}),
		);
		setAntigravityChangedPublisher(() => {
			published += 1;
		});
		configureAntigravityTestHooks({
			resolveBinary: () => "/usr/local/bin/agy",
			runCommand: async (argv) => {
				if (argv[1] === "logout") {
					agyLoggedOut = true;
					return { ok: true, out: "", err: "", timedOut: false, launchFailed: false };
				}
				if (argv[1] === "--version") {
					return { ok: true, out: "1.6.5\n", err: "", timedOut: false, launchFailed: false };
				}
				if (argv[1] === "login" && argv[2] === "--status") {
					return agyLoggedOut
						? { ok: false, out: "Not signed in.\n", err: "", timedOut: false, launchFailed: false }
						: {
								ok: true,
								out: "Signed in as user@example.com (Google OAuth).\n",
								err: "",
								timedOut: false,
								launchFailed: false,
							};
				}
				return { ok: false, out: "", err: "", timedOut: false, launchFailed: false };
			},
		});

		const result = await logoutAntigravityProvider();
		expect(result.ok).toBe(true);
		expect(agyLoggedOut).toBe(true);
		expect(loggedOutProviders).toEqual(["antigravity"]);
		expect(result.status.authenticated).toBe(false);
		expect(published).toBe(1);
	});

	test("refreshAntigravityProvider invalidates cache and refreshes models", async () => {
		let refreshCalls = 0;
		configurePiRuntime(
			fakeRuntime({
				hasAntigravity: true,
				modelCount: 3,
				onRefresh: () => {
					refreshCalls += 1;
				},
			}),
		);
		configureAntigravityTestHooks({
			resolveBinary: () => "/usr/local/bin/agy",
			runCommand: async (argv) =>
				argv[1] === "--version"
					? { ok: true, out: "1.6.5", err: "", timedOut: false, launchFailed: false }
					: {
							ok: true,
							out: "Signed in as user@example.com (Google OAuth).",
							err: "",
							timedOut: false,
							launchFailed: false,
						},
		});

		const result = await refreshAntigravityProvider();
		expect(result.ok).toBe(true);
		expect(refreshCalls).toBe(1);
		expect(result.status.modelCount).toBe(3);
	});
});
