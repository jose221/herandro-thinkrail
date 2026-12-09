import type { GitCommitCheck, GitCommitCheckState, GitCommitChecks } from "@thinkrail/contracts";
import { githubSlug, runProviderCommand } from "../branch-review";
import { gitAsync } from "../git";

const CACHE_TTL_MS = 30_000;
const MAX_CHECKS = 100;

type CommandResult = { ok: boolean; out: string; err?: string };
export type CommitChecksRunner = (
	cwd: string,
	command: string[],
	timeoutMs: number,
) => Promise<CommandResult>;

const cache = new Map<string, { at: number; value: GitCommitChecks | null }>();

const CHECK_STATUSES = new Set<GitCommitCheck["status"]>([
	"queued",
	"in_progress",
	"completed",
	"pending",
	"waiting",
	"requested",
]);

const CHECK_CONCLUSIONS = new Set<NonNullable<GitCommitCheck["conclusion"]>>([
	"success",
	"failure",
	"neutral",
	"cancelled",
	"skipped",
	"timed_out",
	"action_required",
	"stale",
	"startup_failure",
]);

const FAILED_CONCLUSIONS = new Set([
	"failure",
	"cancelled",
	"timed_out",
	"action_required",
	"startup_failure",
]);

function text(value: unknown): string | undefined {
	return typeof value === "string" && value ? value : undefined;
}

function toCheck(raw: Record<string, unknown>): GitCommitCheck | null {
	const name = text(raw.name);
	if (!name) return null;
	const status = text(raw.status);
	const conclusion = text(raw.conclusion);
	const rawApp = raw.app;
	const app =
		typeof rawApp === "string"
			? rawApp
			: typeof (rawApp as { name?: unknown } | undefined)?.name === "string"
				? (rawApp as { name: string }).name
				: undefined;
	const url = text(raw.details_url);
	const startedAt = text(raw.started_at);
	const completedAt = text(raw.completed_at);
	return {
		name,
		...(app ? { app } : {}),
		status: CHECK_STATUSES.has(status as GitCommitCheck["status"])
			? (status as GitCommitCheck["status"])
			: "completed",
		...(conclusion && CHECK_CONCLUSIONS.has(conclusion as NonNullable<GitCommitCheck["conclusion"]>)
			? { conclusion: conclusion as NonNullable<GitCommitCheck["conclusion"]> }
			: {}),
		...(url ? { url } : {}),
		...(startedAt ? { startedAt } : {}),
		...(completedAt ? { completedAt } : {}),
	};
}

export function summarizeChecks(checks: readonly GitCommitCheck[]): GitCommitCheckState {
	if (checks.length === 0) return "none";
	if (checks.some((check) => check.conclusion && FAILED_CONCLUSIONS.has(check.conclusion))) {
		return "failure";
	}
	if (checks.some((check) => check.status !== "completed")) return "pending";
	return "success";
}

async function resolveSlug(cwd: string, timeoutMs: number) {
	const remotes = await gitAsync(cwd, ["remote"], { timeoutMs });
	if (!remotes.ok) return null;
	for (const name of ["upstream", "github", "origin"]) {
		if (!remotes.out.split("\n").includes(name)) continue;
		const url = await gitAsync(cwd, ["remote", "get-url", name], { timeoutMs });
		const slug = url.ok ? githubSlug(url.out) : null;
		if (slug) return slug;
	}
	return null;
}

export async function commitChecks(
	workspaceRoot: string,
	sha: string,
	deps: { run?: CommitChecksRunner; now?: () => number } = {},
): Promise<GitCommitChecks | null> {
	const clean = sha.trim();
	if (!/^[0-9a-f]{7,40}$/i.test(clean)) return null;
	const key = `${workspaceRoot}\u0000${clean}`;
	const now = deps.now ?? Date.now;
	const cached = cache.get(key);
	if (cached && now() - cached.at < CACHE_TTL_MS) return cached.value;

	const run = deps.run ?? runProviderCommand;
	const slug = await resolveSlug(workspaceRoot, 8_000);
	if (!slug) return null;
	const result = await run(
		workspaceRoot,
		[
			"gh",
			"api",
			`repos/${slug}/commits/${clean}/check-runs?per_page=${MAX_CHECKS}`,
			"--jq",
			"{checks: [.check_runs[] | {name: .name, app: .app.name, status: .status, conclusion: .conclusion, details_url: .details_url, started_at: .started_at, completed_at: .completed_at}]}",
		],
		8_000,
	);
	if (!result.ok) {
		cache.set(key, { at: now(), value: null });
		return null;
	}
	let parsed: { checks?: unknown[] };
	try {
		parsed = JSON.parse(result.out) as { checks?: unknown[] };
	} catch {
		return null;
	}
	const checks: GitCommitCheck[] = [];
	for (const entry of parsed.checks ?? []) {
		if (!entry || typeof entry !== "object") continue;
		const check = toCheck(entry as Record<string, unknown>);
		if (!check) continue;
		checks.push(check);
		if (checks.length >= MAX_CHECKS) break;
	}
	const value: GitCommitChecks = {
		sha: clean,
		state: summarizeChecks(checks),
		checks,
	};
	cache.set(key, { at: now(), value });
	return value;
}

export function forgetCommitChecks(workspaceRoot?: string): void {
	if (!workspaceRoot) {
		cache.clear();
		return;
	}
	const prefix = `${workspaceRoot}\u0000`;
	for (const key of cache.keys()) {
		if (key.startsWith(prefix)) cache.delete(key);
	}
}
