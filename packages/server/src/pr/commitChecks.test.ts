import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GitCommitCheck } from "@thinkrail/contracts";
import { commitChecks, forgetCommitChecks, summarizeChecks } from "./commitChecks";

const dirs: string[] = [];

function gitRepo(remote: string): string {
	const dir = mkdtempSync(join(tmpdir(), "thinkrail-checks-"));
	dirs.push(dir);
	Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: dir });
	Bun.spawnSync(["git", "remote", "add", "origin", remote], { cwd: dir });
	return dir;
}

afterEach(() => {
	forgetCommitChecks();
	while (dirs.length > 0) {
		const dir = dirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

function check(partial: Partial<GitCommitCheck>): GitCommitCheck {
	return { name: "ci", status: "completed", ...partial };
}

describe("github commit checks", () => {
	test("summarizes the worst state across check runs", () => {
		expect(summarizeChecks([])).toBe("none");
		expect(summarizeChecks([check({ conclusion: "success" })])).toBe("success");
		expect(summarizeChecks([check({ status: "in_progress" })])).toBe("pending");
		expect(
			summarizeChecks([check({ conclusion: "success" }), check({ conclusion: "failure" })]),
		).toBe("failure");
		expect(summarizeChecks([check({ conclusion: "skipped" })])).toBe("success");
	});

	test("reads check runs through gh and caches the answer", async () => {
		const dir = gitRepo("https://github.com/acme/app.git");
		let calls = 0;
		const run = async (_cwd: string, command: string[]) => {
			calls += 1;
			expect(command[1]).toBe("api");
			expect(command[2]).toBe("repos/acme/app/commits/abcdef1/check-runs?per_page=100");
			return {
				ok: true,
				out: JSON.stringify({
					checks: [
						{
							name: "CI / build",
							app: "GitHub Actions",
							status: "completed",
							conclusion: "success",
							details_url: "https://github.com/acme/app/actions/runs/1",
						},
						{ name: "Lint", status: "in_progress", conclusion: null },
					],
				}),
			};
		};
		const first = await commitChecks(dir, "abcdef1", { run });
		expect(first?.state).toBe("pending");
		expect(first?.checks).toHaveLength(2);
		expect(first?.checks[0]?.app).toBe("GitHub Actions");
		const second = await commitChecks(dir, "abcdef1", { run });
		expect(second).toEqual(first);
		expect(calls).toBe(1);
	});

	test("returns null without a github remote and rejects non-sha input", async () => {
		const dir = gitRepo("https://gitlab.com/acme/app.git");
		const run = async () => ({ ok: true, out: "{}" });
		expect(await commitChecks(dir, "abcdef1", { run })).toBeNull();
		expect(await commitChecks(dir, "not-a-sha", { run })).toBeNull();
	});
});
