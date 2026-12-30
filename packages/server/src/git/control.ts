import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import {
	type Ack,
	GIT_CONTROL_LIMITS,
	type GitControlBranches,
	type GitControlCommitFile,
	type GitControlCommitResult,
	type GitControlDiff,
	type GitControlFile,
	type GitControlLogEntry,
	type GitControlOperationResult,
	type GitControlStashEntry,
	type GitControlStatus,
	type GitControlWorktree,
} from "@thinkrail/contracts";
import { canonicalPath, gitAsync, isSafeRef, SLOW_GIT_TIMEOUT_MS } from "../git";
import { getWorkspace, listWorkspaceRecords, renameBranchReferences } from "../workspaces";

function worktree(workspaceId: string): string {
	return getWorkspace(workspaceId).worktreePath;
}

function assertPaths(cwd: string, paths: readonly string[]): string[] {
	if (!Array.isArray(paths) || paths.length === 0 || paths.length > GIT_CONTROL_LIMITS.paths) {
		throw new Error("Choose between 1 and 200 paths");
	}
	return paths.map((path) => {
		if (
			typeof path !== "string" ||
			path.length === 0 ||
			path.length > GIT_CONTROL_LIMITS.pathLength ||
			path.includes("\0") ||
			path.startsWith("/")
		) {
			throw new Error("Invalid path");
		}
		const normalized = path.replace(/^\.\//, "");
		if (normalized.split(/[\\/]/).some((part) => part === "..")) {
			throw new Error("Invalid path");
		}
		const candidate = resolve(cwd, normalized);
		if (candidate !== cwd && !candidate.startsWith(`${cwd}${sep}`)) {
			throw new Error("Invalid path");
		}
		return normalized;
	});
}

function bounded(
	value: string,
	limit = GIT_CONTROL_LIMITS.diffChars,
): { text: string; truncated: boolean } {
	if (value.length <= limit) return { text: value, truncated: false };
	return { text: value.slice(0, limit), truncated: true };
}

function failure(result: { err: string }): never {
	throw new Error(result.err || "git failed");
}

function statusOf(staged: string, unstaged: string): GitControlFile["status"] {
	if (staged === "?" || unstaged === "?") return "untracked";
	if (staged === "A" || unstaged === "A") return "added";
	if (staged === "D" || unstaged === "D") return "deleted";
	if (staged === "R" || unstaged === "R") return "renamed";
	return "modified";
}

const IN_PROGRESS_MARKERS: Array<[string, NonNullable<GitControlStatus["inProgress"]>]> = [
	["MERGE_HEAD", "merge"],
	["REVERT_HEAD", "revert"],
	["CHERRY_PICK_HEAD", "cherry-pick"],
	// Git leaves REBASE_HEAD behind after a rebase is continued to completion; only a sequencer
	// directory proves that a rebase is actually running.
	["rebase-merge", "rebase"],
	["rebase-apply", "rebase"],
];

async function inProgressState(cwd: string): Promise<GitControlStatus["inProgress"] | undefined> {
	const result = await gitAsync(cwd, [
		"rev-parse",
		...IN_PROGRESS_MARKERS.flatMap(([marker]) => ["--git-path", marker]),
	]);
	if (!result.ok) return undefined;
	const paths = result.out.trim().split("\n");
	for (const [index, marker] of IN_PROGRESS_MARKERS.entries()) {
		const markerPath = paths[index];
		if (markerPath && existsSync(resolve(cwd, markerPath))) return marker[1];
	}
	return undefined;
}

export async function gitControlStatus(workspaceId: string): Promise<GitControlStatus> {
	const cwd = worktree(workspaceId);
	const [status, branch, upstreamRes, countsRes, inProgress] = await Promise.all([
		gitAsync(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { raw: true }),
		gitAsync(cwd, ["branch", "--show-current"]),
		gitAsync(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]),
		gitAsync(cwd, ["rev-list", "--left-right", "--count", "@{u}...HEAD"]),
		inProgressState(cwd),
	]);
	if (!status.ok) failure(status);
	if (!branch.ok) failure(branch);
	const tokens = status.out.split("\0");
	const files: GitControlFile[] = [];
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index];
		if (!token) continue;
		const match = /^(.)(.) (.*)$/.exec(token);
		if (!match) continue;
		const stagedChar = match[1] ?? " ";
		const unstagedChar = match[2] ?? " ";
		const path = match[3] ?? "";
		if (!path) continue;
		if (stagedChar === "R" || stagedChar === "C" || unstagedChar === "R" || unstagedChar === "C") {
			index += 1;
		}
		const untracked = stagedChar === "?" || unstagedChar === "?";
		files.push({
			path,
			status: statusOf(stagedChar, unstagedChar),
			staged: stagedChar !== " " && stagedChar !== "?",
			unstaged: untracked || (unstagedChar !== " " && unstagedChar !== "?"),
		});
	}
	files.sort((a, b) => a.path.localeCompare(b.path));
	let ahead: number | undefined;
	let behind: number | undefined;
	if (countsRes.ok) {
		const parts = countsRes.out.trim().split(/\s+/);
		const b = Number(parts[0]);
		const a = Number(parts[1]);
		if (Number.isFinite(a)) ahead = a;
		if (Number.isFinite(b)) behind = b;
	}
	const upstream = upstreamRes.ok && upstreamRes.out.trim() ? upstreamRes.out.trim() : undefined;
	return {
		branch: branch.out.trim(),
		files,
		...(ahead !== undefined ? { ahead } : {}),
		...(behind !== undefined ? { behind } : {}),
		...(upstream ? { upstream } : {}),
		...(inProgress ? { inProgress } : {}),
	};
}

function parseWorktreeList(
	raw: string,
	currentCwd: string,
	projectWorkspaces: ReturnType<typeof listWorkspaceRecords>,
): GitControlWorktree[] {
	const currentReal = canonicalPath(currentCwd);
	const byPath = new Map(
		projectWorkspaces.map((ws) => [canonicalPath(ws.worktreePath), ws] as const),
	);
	const worktrees: GitControlWorktree[] = [];
	for (const block of raw.trim().split(/\n\n+/)) {
		if (!block.trim()) continue;
		let path = "";
		let head = "";
		let branch = "";
		let detached = false;
		for (const line of block.split("\n")) {
			if (line.startsWith("worktree ")) {
				path = line.slice("worktree ".length).trim();
			} else if (line.startsWith("HEAD ")) {
				head = line.slice("HEAD ".length).trim();
			} else if (line.startsWith("branch ")) {
				const ref = line.slice("branch ".length).trim();
				branch = ref.replace(/^refs\/heads\//, "");
			} else if (line.trim() === "detached") {
				detached = true;
			}
		}
		if (!path) continue;
		const canon = canonicalPath(path);
		const matched = byPath.get(canon);
		worktrees.push({
			path,
			branch,
			head,
			isCurrent: canon === currentReal,
			detached,
			...(matched ? { workspaceId: matched.id, workspaceName: matched.name } : {}),
		});
	}
	return worktrees;
}

export async function gitControlBranches(workspaceId: string): Promise<GitControlBranches> {
	const ws = getWorkspace(workspaceId);
	const cwd = ws.worktreePath;
	const [local, remote, current, wtList] = await Promise.all([
		gitAsync(cwd, ["branch", "--format=%(refname:short)"]),
		gitAsync(cwd, ["branch", "-r", "--format=%(refname:short)"]),
		gitAsync(cwd, ["branch", "--show-current"]),
		gitAsync(cwd, ["worktree", "list", "--porcelain"]),
	]);
	if (!local.ok) failure(local);
	if (!remote.ok) failure(remote);
	if (!current.ok) failure(current);
	const worktrees = wtList.ok
		? parseWorktreeList(wtList.out, cwd, listWorkspaceRecords(ws.projectId))
		: [];
	return {
		current: current.out.trim(),
		local: local.out
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
		remote: remote.out
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length > 0 && !line.endsWith("/HEAD")),
		worktrees,
	};
}

export async function gitControlLog(
	workspaceId: string,
	limit = 30,
): Promise<GitControlLogEntry[]> {
	const count = Math.max(1, Math.min(limit, GIT_CONTROL_LIMITS.logEntries));
	const result = await gitAsync(worktree(workspaceId), [
		"log",
		`--max-count=${count}`,
		"--format=%H%x00%h%x00%cI%x00%an%x00%s",
		"--",
	]);
	if (!result.ok) failure(result);
	const entries: GitControlLogEntry[] = [];
	for (const line of result.out.split("\n")) {
		if (!line) continue;
		const [sha, shortSha, committedAt, author, ...subject] = line.split("\0");
		if (!sha || !shortSha) continue;
		entries.push({
			sha,
			shortSha,
			committedAt: committedAt ?? "",
			author: author ?? "",
			subject: (subject.join("\0") ?? "").trim(),
		});
	}
	return entries;
}

export async function gitControlDiff(
	workspaceId: string,
	path: string,
	staged = false,
): Promise<GitControlDiff> {
	const cwd = worktree(workspaceId);
	const [safePath] = assertPaths(cwd, [path]);
	if (!safePath) throw new Error("Invalid path");
	const tracked = staged
		? { ok: true }
		: await gitAsync(cwd, ["ls-files", "--error-unmatch", "--", safePath]);
	const result = tracked.ok
		? await gitAsync(cwd, ["diff", ...(staged ? ["--staged"] : []), "--no-color", "--", safePath])
		: await gitAsync(cwd, ["diff", "--no-index", "--no-color", "--", "/dev/null", safePath]);
	if (!result.ok && result.out.length === 0) failure(result);
	const { text, truncated } = bounded(result.out);
	return { path: safePath, staged, diff: text, truncated };
}

export async function gitControlStage(
	workspaceId: string,
	paths: readonly string[],
): Promise<GitControlStatus> {
	const cwd = worktree(workspaceId);
	const safe = assertPaths(cwd, paths);
	const result = await gitAsync(cwd, ["add", "--", ...safe]);
	if (!result.ok) failure(result);
	return gitControlStatus(workspaceId);
}

export async function gitControlUnstage(
	workspaceId: string,
	paths: readonly string[],
): Promise<GitControlStatus> {
	const cwd = worktree(workspaceId);
	const safe = assertPaths(cwd, paths);
	const result = await gitAsync(cwd, ["reset", "-q", "HEAD", "--", ...safe]);
	if (!result.ok) failure(result);
	return gitControlStatus(workspaceId);
}

export async function gitControlCommit(
	workspaceId: string,
	message: string,
	amend = false,
): Promise<GitControlCommitResult> {
	const text = typeof message === "string" ? message.trim() : "";
	if (text.length === 0 || text.length > GIT_CONTROL_LIMITS.messageLength) {
		throw new Error("Enter a commit message");
	}
	const cwd = worktree(workspaceId);
	const args = amend ? ["commit", "--amend", "-m", text] : ["commit", "-m", text];
	const commit = await gitAsync(cwd, args);
	if (!commit.ok) failure(commit);
	const [head, subject] = await Promise.all([
		gitAsync(cwd, ["rev-parse", "HEAD"]),
		gitAsync(cwd, ["log", "-1", "--format=%s"]),
	]);
	if (!head.ok) failure(head);
	return { sha: head.out.trim(), subject: subject.ok ? subject.out.trim() : text };
}

async function networkOutput(workspaceId: string, args: string[]): Promise<{ output: string }> {
	const result = await gitAsync(worktree(workspaceId), args, { network: true, timeoutMs: 55_000 });
	if (!result.ok) failure(result);
	return { output: result.out.trim() || result.err.trim() || "Done" };
}

export function gitControlFetch(workspaceId: string): Promise<{ output: string }> {
	return networkOutput(workspaceId, ["fetch", "--prune"]);
}

export async function gitControlPull(workspaceId: string): Promise<{ output: string }> {
	const cwd = worktree(workspaceId);
	const upstream = await gitAsync(cwd, [
		"rev-parse",
		"--abbrev-ref",
		"--symbolic-full-name",
		"@{u}",
	]);
	if (upstream.ok && upstream.out.trim()) {
		return networkOutput(workspaceId, ["pull", "--ff-only"]);
	}
	const branch = await gitAsync(cwd, ["branch", "--show-current"]);
	const branchName = branch.ok ? branch.out.trim() : "";
	if (!branchName) throw new Error("The workspace is not on a branch");
	const remotesResult = await gitAsync(cwd, ["remote"]);
	const remotes = remotesResult.ok
		? remotesResult.out
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean)
		: [];
	const remote = remotes.includes("origin")
		? "origin"
		: remotes.length === 1
			? remotes[0]
			: undefined;
	if (!remote) return networkOutput(workspaceId, ["pull", "--ff-only"]);
	const pulled = await networkOutput(workspaceId, ["pull", "--ff-only", remote, branchName]);
	const remoteRef = `refs/remotes/${remote}/${branchName}`;
	const refCheck = await gitAsync(cwd, ["show-ref", "--verify", "--quiet", remoteRef]);
	if (refCheck.ok) {
		await gitAsync(cwd, ["branch", `--set-upstream-to=${remote}/${branchName}`, branchName]);
	}
	return pulled;
}

export async function gitControlPush(workspaceId: string): Promise<{ output: string }> {
	const cwd = worktree(workspaceId);
	const upstream = await gitAsync(cwd, [
		"rev-parse",
		"--abbrev-ref",
		"--symbolic-full-name",
		"@{u}",
	]);
	const branch = await gitAsync(cwd, ["branch", "--show-current"]);
	if (!branch.ok || !branch.out.trim()) throw new Error("The workspace is not on a branch");
	if (upstream.ok && upstream.out.trim()) return networkOutput(workspaceId, ["push"]);
	return networkOutput(workspaceId, ["push", "-u", "origin", branch.out.trim()]);
}

export function normalizeBranchName(raw: string): string {
	return raw
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/[\s_]+/g, "-")
		.replace(/[^a-z0-9./-]+/g, "-")
		.replace(/\.{2,}/g, ".")
		.replace(/\/+/g, "/")
		.replace(/-+/g, "-")
		.split("/")
		.map((segment) => segment.replace(/^[.-]+|[.-]+$/g, "").replace(/\.lock$/i, ""))
		.filter((segment) => segment.length > 0)
		.join("/")
		.replace(/^[./-]+|[./-]+$/g, "");
}

export async function gitControlCreateBranch(
	workspaceId: string,
	name: string,
	baseRef?: string,
): Promise<{ output: string }> {
	const normalized = normalizeBranchName(typeof name === "string" ? name : "");
	if (!isSafeRef(normalized)) throw new Error("Invalid branch name");
	const trimmedBase = typeof baseRef === "string" ? baseRef.trim() : "";
	if (trimmedBase) {
		if (!isSafeRef(trimmedBase)) throw new Error("Invalid base branch");
		return localOutput(workspaceId, ["switch", "-c", normalized, trimmedBase]);
	}
	return localOutput(workspaceId, ["switch", "-c", normalized]);
}

export async function gitControlSwitchBranch(
	workspaceId: string,
	name: string,
	carryChanges = false,
): Promise<{ output: string }> {
	if (!isSafeRef(name)) throw new Error("Invalid branch name");
	const cwd = worktree(workspaceId);
	const wtList = await gitAsync(cwd, ["worktree", "list", "--porcelain"]);
	if (wtList.ok) {
		const holder = parseWorktreeList(wtList.out, cwd, []).find(
			(wt) => !wt.isCurrent && wt.branch === name,
		);
		if (holder) {
			throw new Error(`Branch '${name}' is already checked out in worktree '${holder.path}'`);
		}
	}
	const direct = await gitAsync(cwd, ["switch", name]);
	if (direct.ok) {
		return { output: direct.out.trim() || direct.err.trim() || "Done" };
	}
	if (!carryChanges) {
		failure(direct);
	}
	const status = await gitAsync(cwd, ["status", "--porcelain"]);
	if (!status.ok || !status.out.trim()) {
		failure(direct);
	}
	const stash = await gitAsync(cwd, [
		"stash",
		"push",
		"--include-untracked",
		"-m",
		`thinkrail-switch-branch:${name}`,
	]);
	if (!stash.ok) {
		failure(direct);
	}
	const stashed = !stash.out.includes("No local changes to save");
	const switched = await gitAsync(cwd, ["switch", name]);
	if (!switched.ok) {
		if (stashed) await gitAsync(cwd, ["stash", "pop"]);
		failure(switched);
	}
	if (stashed) {
		const pop = await gitAsync(cwd, ["stash", "pop"]);
		if (!pop.ok) {
			return {
				output: [
					switched.out.trim() || switched.err.trim() || `Switched to '${name}'`,
					"Changes were kept in stash due to conflicts.",
				].join(" — "),
			};
		}
	}
	return { output: switched.out.trim() || switched.err.trim() || "Done" };
}

async function localOutput(workspaceId: string, args: string[]): Promise<{ output: string }> {
	const result = await gitAsync(worktree(workspaceId), args);
	if (!result.ok) failure(result);
	return { output: result.out.trim() || result.err.trim() || "Done" };
}

export async function gitControlShowCommit(
	workspaceId: string,
	sha: string,
): Promise<{ output: string; truncated: boolean; files: GitControlCommitFile[] }> {
	if (typeof sha !== "string" || !/^[0-9a-f]{4,40}$/i.test(sha)) {
		throw new Error("Invalid commit");
	}
	const cwd = worktree(workspaceId);
	const [show, nameStatus, numstat] = await Promise.all([
		gitAsync(cwd, ["show", "--no-color", "--stat", "--patch", "--format=fuller", sha]),
		gitAsync(cwd, ["show", "--no-color", "--name-status", "--format=", sha]),
		gitAsync(cwd, ["show", "--no-color", "--numstat", "--format=", sha]),
	]);
	if (!show.ok) failure(show);
	if (!nameStatus.ok) failure(nameStatus);
	if (!numstat.ok) failure(numstat);
	const counts = new Map<string, { added?: number; removed?: number }>();
	for (const line of numstat.out.split("\n")) {
		const parts = line.split("\t");
		if (parts.length < 3) continue;
		const path = parts.slice(2).join("\t");
		if (!path) continue;
		const added = Number(parts[0]);
		const removed = Number(parts[1]);
		counts.set(path, {
			...(Number.isFinite(added) ? { added } : {}),
			...(Number.isFinite(removed) ? { removed } : {}),
		});
	}
	const files: GitControlCommitFile[] = [];
	for (const line of nameStatus.out.split("\n").slice(0, GIT_CONTROL_LIMITS.paths)) {
		const parts = line.split("\t");
		if (parts.length < 2) continue;
		const code = parts[0]?.[0] ?? "M";
		const path = parts.at(-1);
		if (!path) continue;
		files.push({
			path,
			status:
				code === "A" ? "added" : code === "D" ? "deleted" : code === "R" ? "renamed" : "modified",
			...counts.get(path),
		});
	}
	const { text, truncated } = bounded(show.out);
	return { output: text, truncated, files };
}

function assertSha(sha: string): string {
	if (typeof sha !== "string" || !/^[0-9a-f]{4,40}$/i.test(sha)) {
		throw new Error("Invalid commit");
	}
	return sha;
}

function assertStashRef(ref: string): string {
	if (typeof ref !== "string" || !/^stash@\{\d+\}$/.test(ref)) {
		throw new Error("Invalid stash reference");
	}
	return ref;
}

async function conflictAwareOperation(
	workspaceId: string,
	args: string[],
	expectedState: NonNullable<GitControlStatus["inProgress"]>,
): Promise<GitControlOperationResult> {
	const cwd = worktree(workspaceId);
	const result = await gitAsync(cwd, args);
	if (result.ok) {
		return { output: result.out.trim() || result.err.trim() || "Done" };
	}
	const state = await inProgressState(cwd);
	if (state === expectedState) {
		return {
			output: result.out.trim() || result.err.trim() || `${expectedState} conflicts`,
			conflicts: true,
		};
	}
	failure(result);
}

export async function gitControlMerge(
	workspaceId: string,
	branch: string,
	into?: string,
): Promise<GitControlOperationResult> {
	if (!isSafeRef(branch)) throw new Error("Invalid branch name");
	if (into !== undefined && !isSafeRef(into)) throw new Error("Invalid branch name");
	if (into === branch) throw new Error("Choose two different branches");
	if (into !== undefined) {
		const current = await gitAsync(worktree(workspaceId), ["branch", "--show-current"]);
		const currentName = current.ok ? current.out.trim() : "";
		if (into !== currentName) await gitControlSwitchBranch(workspaceId, into);
	}
	return conflictAwareOperation(workspaceId, ["merge", "--no-edit", branch], "merge");
}

export async function gitControlAbort(workspaceId: string): Promise<{ output: string }> {
	const cwd = worktree(workspaceId);
	const state = await inProgressState(cwd);
	if (!state) throw new Error("No operation in progress");
	const args =
		state === "merge"
			? ["merge", "--abort"]
			: state === "revert"
				? ["revert", "--abort"]
				: state === "cherry-pick"
					? ["cherry-pick", "--abort"]
					: ["rebase", "--abort"];
	return localOutput(workspaceId, args);
}

export function gitControlRevert(
	workspaceId: string,
	sha: string,
): Promise<GitControlOperationResult> {
	const safeSha = assertSha(sha);
	return conflictAwareOperation(workspaceId, ["revert", "--no-edit", safeSha], "revert");
}

export function gitControlCherryPick(
	workspaceId: string,
	sha: string,
): Promise<GitControlOperationResult> {
	const safeSha = assertSha(sha);
	return conflictAwareOperation(workspaceId, ["cherry-pick", safeSha], "cherry-pick");
}

export async function gitControlDiscard(
	workspaceId: string,
	paths: readonly string[],
): Promise<GitControlStatus> {
	const cwd = worktree(workspaceId);
	const safe = assertPaths(cwd, paths);
	const trackedRes = await gitAsync(cwd, ["ls-files", "-z", "--", ...safe], { raw: true });
	if (!trackedRes.ok) failure(trackedRes);
	const trackedSet = new Set(trackedRes.out.split("\0").filter(Boolean));
	const tracked = safe.filter((p) => trackedSet.has(p));
	const untracked = safe.filter((p) => !trackedSet.has(p));
	if (tracked.length > 0) {
		const checkout = await gitAsync(cwd, ["checkout", "--", ...tracked]);
		if (!checkout.ok) failure(checkout);
	}
	if (untracked.length > 0) {
		const clean = await gitAsync(cwd, ["clean", "-fd", "--", ...untracked]);
		if (!clean.ok) failure(clean);
	}
	return gitControlStatus(workspaceId);
}

export function gitControlDeleteBranch(
	workspaceId: string,
	name: string,
	force = false,
): Promise<{ output: string }> {
	if (!isSafeRef(name)) throw new Error("Invalid branch name");
	return localOutput(workspaceId, ["branch", force ? "-D" : "-d", name]);
}

async function defaultBranchName(cwd: string): Promise<string> {
	const sym = await gitAsync(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
	if (!sym.ok) return "";
	return sym.out.trim().replace(/^origin\//, "");
}

function isProtectedBranchName(name: string, defaultBranch: string): boolean {
	const lower = name.trim().toLowerCase();
	if (lower === "main" || lower === "master") return true;
	return Boolean(defaultBranch) && lower === defaultBranch.trim().toLowerCase();
}

export async function gitControlRenameBranch(
	workspaceId: string,
	name: string,
	newName: string,
): Promise<{ output: string }> {
	if (!isSafeRef(name)) throw new Error("Invalid branch name");
	const next = normalizeBranchName(typeof newName === "string" ? newName : "");
	if (!isSafeRef(next)) throw new Error("Invalid branch name");
	if (next === name) throw new Error("Choose a different branch name");
	const ws = getWorkspace(workspaceId);
	const defaultBranch = await defaultBranchName(ws.worktreePath);
	if (isProtectedBranchName(name, defaultBranch)) {
		throw new Error(`The primary branch '${name}' cannot be renamed.`);
	}
	const exists = await gitAsync(ws.worktreePath, [
		"show-ref",
		"--verify",
		"--quiet",
		`refs/heads/${name}`,
	]);
	if (!exists.ok) throw new Error(`Local branch '${name}' does not exist`);
	if (name.toLowerCase() === next.toLowerCase()) {
		const temp = `tr-case-rename-${randomUUID().slice(0, 8)}`;
		await localOutput(workspaceId, ["branch", "-m", name, temp]);
		try {
			const result = await localOutput(workspaceId, ["branch", "-m", temp, next]);
			renameBranchReferences(ws.projectId, name, next);
			return result;
		} catch (error) {
			await gitAsync(ws.worktreePath, ["branch", "-m", temp, name]);
			throw error;
		}
	}
	const result = await localOutput(workspaceId, ["branch", "-m", name, next]);
	renameBranchReferences(ws.projectId, name, next);
	return result;
}

export async function gitControlRemoveWorktree(
	workspaceId: string,
	requestedPath: string,
): Promise<Ack> {
	if (typeof requestedPath !== "string" || !requestedPath.trim() || requestedPath.includes("\0")) {
		throw new Error("Invalid worktree path");
	}
	const cwd = worktree(workspaceId);
	const listed = await gitAsync(cwd, ["worktree", "list", "--porcelain"]);
	if (!listed.ok) failure(listed);
	const entries = parseWorktreeList(listed.out, cwd, []);
	const target = canonicalPath(requestedPath);
	const entry = entries.find((candidate) => canonicalPath(candidate.path) === target);
	if (!entry) throw new Error("The selected path is not a registered worktree of this project");
	if (entry.isCurrent) throw new Error("The current worktree cannot be removed");
	const main = entries[0];
	if (main && canonicalPath(main.path) === target) {
		throw new Error("The project folder cannot be removed");
	}
	const removed = await gitAsync(cwd, ["worktree", "remove", "--force", entry.path], {
		timeoutMs: SLOW_GIT_TIMEOUT_MS,
	});
	if (!removed.ok) failure(removed);
	return { ok: true };
}

export function gitControlResetSoft(workspaceId: string): Promise<{ output: string }> {
	return localOutput(workspaceId, ["reset", "--soft", "HEAD~1"]);
}

export async function gitControlStashList(workspaceId: string): Promise<GitControlStashEntry[]> {
	const res = await gitAsync(worktree(workspaceId), ["stash", "list", "--format=%gd%x00%gs"]);
	if (!res.ok) failure(res);
	const entries: GitControlStashEntry[] = [];
	for (const line of res.out.split("\n")) {
		if (!line.trim()) continue;
		const [ref, ...rest] = line.split("\0");
		if (!ref) continue;
		const summary = rest.join("\0").trim();
		const branchMatch = /^(?:WIP on|On) ([^:]+):\s*(.*)$/.exec(summary);
		entries.push({
			ref,
			branch: branchMatch?.[1]?.trim() ?? "",
			message: branchMatch?.[2]?.trim() || summary,
		});
	}
	return entries;
}

export function gitControlStashPush(
	workspaceId: string,
	message?: string,
): Promise<{ output: string }> {
	const text = typeof message === "string" ? message.trim() : "";
	if (text.length > GIT_CONTROL_LIMITS.messageLength) {
		throw new Error("Stash message too long");
	}
	const args = text ? ["stash", "push", "-u", "-m", text] : ["stash", "push", "-u"];
	return localOutput(workspaceId, args);
}

export function gitControlStashPop(workspaceId: string, ref?: string): Promise<{ output: string }> {
	const args = ref ? ["stash", "pop", assertStashRef(ref)] : ["stash", "pop"];
	return localOutput(workspaceId, args);
}

export function gitControlStashDrop(workspaceId: string, ref: string): Promise<{ output: string }> {
	return localOutput(workspaceId, ["stash", "drop", assertStashRef(ref)]);
}
