#!/usr/bin/env bun

import { spawnSync } from "node:child_process";

const UPSTREAM_URL = "https://github.com/JetBrains/thinkrail.git";
const FORK_PRESERVED_PATHS = [
	"packages/shared/src/version.ts",
	"apps/desktop/electrobun.config.ts",
	"apps/website/src/installCommands.ts",
	"apps/website/src/pages/index.astro",
	"apps/website/public/robots.txt",
	"apps/website/src/components/BaseHead.astro",
	"apps/website/astro.config.ts",
	"packages/locales/es.json",
	"packages/server/src/debug/",
	"packages/server/src/android/",
	"packages/server/src/browser/",
	"packages/server/src/ssh/",
	"apps/web/src/panels/DebugPane.tsx",
	"apps/web/src/panels/RunDebugBar.tsx",
	"apps/web/src/panels/AndroidEmulatorPane.tsx",
	"apps/web/src/panels/BrowserPane.tsx",
	"apps/web/src/panels/SshPane.tsx",
];

function run(
	cmd: [string, ...string[]],
	allowFail = false,
): { code: number; stdout: string; stderr: string } {
	const res = spawnSync(cmd[0], cmd.slice(1), { encoding: "utf8" });
	const code = res.status ?? 1;
	if (!allowFail && code !== 0) {
		console.error(`Command failed (${code}): ${cmd.join(" ")}`);
		if (res.stderr) console.error(res.stderr.trim());
		process.exit(code);
	}
	return {
		code,
		stdout: (res.stdout ?? "").trim(),
		stderr: (res.stderr ?? "").trim(),
	};
}

function ensureUpstreamRemote(): void {
	const remotes = run(["git", "remote", "-v"]).stdout;
	if (!remotes.includes("upstream\t")) {
		console.log(`Adding upstream remote -> ${UPSTREAM_URL}`);
		run(["git", "remote", "add", "upstream", UPSTREAM_URL]);
	}
}

function main(): void {
	const args = new Set(process.argv.slice(2));
	const apply = args.has("--apply");
	const resolve = args.has("--resolve");
	const json = args.has("--json");

	ensureUpstreamRemote();
	run(["git", "fetch", "upstream", "main"]);

	const ahead = run(["git", "rev-list", "--count", "HEAD..upstream/main"]).stdout;
	const behindCount = Number(ahead) || 0;

	if (behindCount === 0) {
		const payload = { upToDate: true, aheadCommits: 0, conflicts: [] as string[] };
		if (json) console.log(JSON.stringify(payload, null, 2));
		else console.log("Already up to date with upstream/main.");
		return;
	}

	const log = run(["git", "log", "--oneline", "-n", "20", "HEAD..upstream/main"]).stdout;
	const mergeTree = run(["git", "merge-tree", "--write-tree", "HEAD", "upstream/main"], true);
	const conflictLines = mergeTree.stdout
		.split("\n")
		.filter((line) => line.startsWith("CONFLICT "))
		.map((line) => line.trim());

	if (!apply && !resolve) {
		const payload = {
			upToDate: false,
			aheadCommits: behindCount,
			hasConflicts: mergeTree.code !== 0,
			conflicts: conflictLines,
			preservedPaths: FORK_PRESERVED_PATHS,
			recentUpstreamCommits: log.split("\n").filter(Boolean),
		};
		if (json) {
			console.log(JSON.stringify(payload, null, 2));
		} else {
			console.log(`upstream/main is ${behindCount} commit(s) ahead of HEAD.\n`);
			console.log("Recent upstream commits:");
			console.log(log);
			console.log("");
			if (mergeTree.code !== 0) {
				console.log("Conflicts detected in dry-run merge:");
				for (const line of conflictLines) console.log(`  - ${line}`);
			} else {
				console.log("Dry-run merge is CLEAN (no git conflicts).");
			}
			console.log("\nFork-owned paths to protect during AI resolution:");
			for (const p of FORK_PRESERVED_PATHS) console.log(`  - ${p}`);
			console.log(
				"\nRun with --apply to merge if clean, or --resolve to leave conflict markers for the AI.",
			);
		}
		return;
	}

	const dirty = run(["git", "status", "--porcelain"]).stdout;
	if (dirty) {
		console.error(
			"Working tree has uncommitted changes. Commit or stash before --apply/--resolve.",
		);
		process.exit(1);
	}

	const mergeRes = run(["git", "merge", "--no-edit", "upstream/main"], true);
	if (mergeRes.code !== 0) {
		if (apply && !resolve) {
			run(["git", "merge", "--abort"], true);
			console.error(
				"Merge had conflicts and was aborted (--apply mode). Re-run with --resolve for AI resolution.",
			);
			process.exit(2);
		}
		console.log(
			"Merge left in conflicted state (--resolve). Resolve conflicts preserving fork features, then run:",
		);
		console.log("  bun run typecheck && bun run lint && bun run check:boundaries && bun run test");
		process.exit(2);
	}

	console.log("Merged upstream/main cleanly. Run verification gates:");
	console.log("  bun run typecheck && bun run lint && bun run check:boundaries && bun run test");
}

main();
