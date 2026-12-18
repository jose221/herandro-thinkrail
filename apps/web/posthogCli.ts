import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);

export const POSTHOG_CLI_VERSION = "0.20.3";

export const POSTHOG_CLI_BINARY_SHA256: ReadonlyMap<string, string> = new Map([
	["983c02b483dfb41a3d4a59dcc1dbce2583bdca8dcb94a38b22d9b833c9240f6c", "aarch64-apple-darwin"],
	["991225d4fa7c2a78ce4f7de69dd7c52b71d8b85414fa91d0760b9366bec136eb", "x86_64-apple-darwin"],
	["cc73e522cab506cc58bc546eb22710e6aa88578cd1985d3b7adef373431c87bc", "aarch64-unknown-linux-gnu"],
	[
		"4dd0922c24a15210c332f1cd971077889dd501e2dd8eccd75a687f14ec306e63",
		"aarch64-unknown-linux-musl",
	],
	["352852d0d31ea6584e4e62e0746b52d31dcdc48816aa3c6ff66927f3243b6275", "x86_64-unknown-linux-gnu"],
	["ce8d1d8430037f9e22f4f820fe5f58efc136e3b5576b2a508aa79c7612f4991d", "x86_64-unknown-linux-musl"],
	["fbef2c146e896499a91d47b767b4c312d9c81b43e8ce4e76988d97acd101011c", "x86_64-pc-windows-msvc"],
]);

interface PosthogCliPackage {
	exists(): boolean;
	install(suppressLogs?: boolean): Promise<void> | undefined;
	installDirectory: string;
	binaries: Record<string, string>;
}

export function assertPinnedPosthogCli(binary: string): void {
	const digest = createHash("sha256").update(readFileSync(binary)).digest("hex");
	if (!POSTHOG_CLI_BINARY_SHA256.has(digest)) {
		throw new Error(
			`refusing to run ${binary}: sha256 ${digest} is not a pinned posthog-cli binary`,
		);
	}
}

export async function posthogCliBinary(): Promise<string> {
	const { version } = require("@posthog/cli/package.json") as { version: string };
	if (version !== POSTHOG_CLI_VERSION) {
		throw new Error(
			`@posthog/cli ${version} has no pinned binary checksums (${POSTHOG_CLI_VERSION} has)`,
		);
	}
	const { getPackage } = require("@posthog/cli/binary.js") as { getPackage(): PosthogCliPackage };
	const cli = getPackage();
	if (!cli.exists()) await cli.install(true);
	const binary = join(cli.installDirectory, cli.binaries["posthog-cli"] ?? "posthog-cli");
	assertPinnedPosthogCli(binary);
	return binary;
}

export async function runPosthogCli(args: readonly string[]): Promise<void> {
	const result = spawnSync(await posthogCliBinary(), args, { stdio: "inherit" });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`posthog-cli exited ${result.status ?? result.signal}`);
}

if (import.meta.main) {
	runPosthogCli(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
