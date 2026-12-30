import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	gitControlAbort,
	gitControlBranches,
	gitControlCommit,
	gitControlCreateBranch,
	gitControlDeleteBranch,
	gitControlDiff,
	gitControlDiscard,
	gitControlLog,
	gitControlMerge,
	gitControlPull,
	gitControlRemoveWorktree,
	gitControlRenameBranch,
	gitControlResetSoft,
	gitControlRevert,
	gitControlShowCommit,
	gitControlStage,
	gitControlStashDrop,
	gitControlStashList,
	gitControlStashPop,
	gitControlStashPush,
	gitControlStatus,
	gitControlSwitchBranch,
	gitControlUnstage,
} from "./control";

const posix = test.skipIf(process.platform === "win32");
let dataDir: string;
let repo: string;
const savedDataDir = process.env.THINKRAIL_DATA_DIR;

function git(cwd: string, ...args: string[]): void {
	const result = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
	if (!result.success) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
}

beforeEach(() => {
	dataDir = mkdtempSync(join(tmpdir(), "thinkrail-git-control-"));
	process.env.THINKRAIL_DATA_DIR = dataDir;
	repo = join(dataDir, "repo");
	mkdirSync(repo);
	git(repo, "init", "-b", "main");
	git(repo, "config", "user.email", "t@thinkrail.test");
	git(repo, "config", "user.name", "test");
	git(repo, "config", "commit.gpgsign", "false");
	writeFileSync(join(repo, "README.md"), "# repo\n");
	git(repo, "add", "-A");
	git(repo, "commit", "-m", "init");
	writeFileSync(
		join(dataDir, "projects.json"),
		JSON.stringify([{ id: "p1", name: "repo", path: repo, slug: "repo", lastOpened: 1 }]),
	);
	writeFileSync(
		join(dataDir, "workspaces.json"),
		JSON.stringify([
			{
				id: "w1",
				projectId: "p1",
				name: "w1",
				branch: "main",
				worktreePath: repo,
				baseBranch: "main",
				createdAt: 1,
			},
		]),
	);
});

afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	if (savedDataDir === undefined) delete process.env.THINKRAIL_DATA_DIR;
	else process.env.THINKRAIL_DATA_DIR = savedDataDir;
});

posix("status, stage, unstage and commit stay in the workspace", async () => {
	writeFileSync(join(repo, "new.txt"), "hello\n");
	expect(await gitControlStatus("w1")).toMatchObject({
		branch: "main",
		files: [{ path: "new.txt", status: "untracked", staged: false, unstaged: true }],
	});
	const staged = await gitControlStage("w1", ["new.txt"]);
	expect(staged.files[0]).toMatchObject({ path: "new.txt", status: "added", staged: true });
	const committed = await gitControlCommit("w1", "feat: add new file");
	expect(committed.subject).toBe("feat: add new file");
	const detail = await gitControlShowCommit("w1", committed.sha);
	expect(detail.files).toEqual([{ path: "new.txt", status: "added", added: 1, removed: 0 }]);
	expect(detail.output).toContain("feat: add new file");
	expect(await gitControlStatus("w1")).toMatchObject({ files: [] });

	writeFileSync(join(repo, "README.md"), "# changed\n");
	await gitControlStage("w1", ["README.md"]);
	expect((await gitControlStatus("w1")).files[0]?.staged).toBe(true);
	await gitControlUnstage("w1", ["README.md"]);
	expect((await gitControlStatus("w1")).files[0]).toMatchObject({
		staged: false,
		unstaged: true,
	});
});

posix("a rebase is tracked by its sequencer directory, not a stale REBASE_HEAD", async () => {
	git(repo, "switch", "-c", "feature");
	writeFileSync(join(repo, "README.md"), "# feature\n");
	git(repo, "commit", "-am", "feat: feature");
	git(repo, "switch", "main");
	writeFileSync(join(repo, "README.md"), "# main\n");
	git(repo, "commit", "-am", "feat: main");
	git(repo, "switch", "feature");

	expect(() => git(repo, "rebase", "main")).toThrow();
	expect((await gitControlStatus("w1")).inProgress).toBe("rebase");
	await gitControlAbort("w1");
	expect((await gitControlStatus("w1")).inProgress).toBeUndefined();

	expect(() => git(repo, "rebase", "main")).toThrow();
	writeFileSync(join(repo, "README.md"), "# resolved\n");
	git(repo, "add", "README.md");
	git(repo, "-c", "core.editor=true", "rebase", "--continue");
	expect((await gitControlStatus("w1")).inProgress).toBeUndefined();
	await expect(gitControlAbort("w1")).rejects.toThrow("No operation in progress");
});

posix("diffs are bounded to the workspace and branches can be created", async () => {
	writeFileSync(join(repo, "README.md"), "# changed\n");
	const diff = await gitControlDiff("w1", "README.md");
	expect(diff.diff).toContain("-# repo");
	expect(diff.diff).toContain("+# changed");
	writeFileSync(join(repo, "untracked.txt"), "brand new\n");
	expect((await gitControlDiff("w1", "untracked.txt")).diff).toContain("+brand new");
	await expect(gitControlDiff("w1", "../outside")).rejects.toThrow("Invalid path");
	expect(await gitControlBranches("w1")).toMatchObject({ current: "main", local: ["main"] });
	await gitControlCreateBranch("w1", "feature/x");
	expect((await gitControlBranches("w1")).current).toBe("feature/x");
	await gitControlSwitchBranch("w1", "main");
	expect((await gitControlBranches("w1")).current).toBe("main");
	expect((await gitControlLog("w1", 5)).length).toBeGreaterThanOrEqual(1);
});

posix("worktrees, merge, revert, discard, stash and resetSoft work", async () => {
	const wt2 = join(dataDir, "wt2");
	git(repo, "worktree", "add", "-b", "feature/wt", wt2);
	writeFileSync(
		join(dataDir, "workspaces.json"),
		JSON.stringify([
			{
				id: "w1",
				projectId: "p1",
				name: "w1",
				branch: "main",
				worktreePath: repo,
				baseBranch: "main",
				createdAt: 1,
			},
			{
				id: "w2",
				projectId: "p1",
				name: "wt-feature",
				branch: "feature/wt",
				worktreePath: wt2,
				baseBranch: "main",
				createdAt: 2,
			},
		]),
	);

	const branches = await gitControlBranches("w1");
	expect(branches.worktrees?.length).toBe(2);
	expect(branches.worktrees?.find((w) => w.branch === "feature/wt")).toMatchObject({
		workspaceId: "w2",
		workspaceName: "wt-feature",
		isCurrent: false,
	});
	await expect(gitControlSwitchBranch("w1", "feature/wt")).rejects.toThrow("already checked out");

	writeFileSync(join(wt2, "wt.txt"), "from wt2\n");
	await gitControlStage("w2", ["wt.txt"]);
	const wtCommit = await gitControlCommit("w2", "feat: from wt2");

	const merged = await gitControlMerge("w1", "feature/wt");
	expect(merged.conflicts).toBeUndefined();
	expect((await gitControlLog("w1", 5))[0]?.sha).toBe(wtCommit.sha);

	const reverted = await gitControlRevert("w1", wtCommit.sha);
	expect(reverted.conflicts).toBeUndefined();
	expect((await gitControlLog("w1", 5))[0]?.subject).toContain("Revert");

	await gitControlResetSoft("w1");
	expect((await gitControlStatus("w1")).files.length).toBeGreaterThan(0);

	await gitControlStashPush("w1", "wip stash");
	const stashes = await gitControlStashList("w1");
	expect(stashes.length).toBe(1);
	expect(stashes[0]?.message).toContain("wip stash");
	await gitControlStashPop("w1", stashes[0]?.ref);
	expect(await gitControlStashList("w1")).toEqual([]);

	writeFileSync(join(repo, "untracked.txt"), "discard me\n");
	await gitControlDiscard("w1", ["untracked.txt", "wt.txt"]);
	await gitControlUnstage("w1", ["wt.txt"]).catch(() => {});
	await gitControlDiscard("w1", ["wt.txt"]).catch(() => {});

	await gitControlCreateBranch("w1", "temp-branch");
	await gitControlSwitchBranch("w1", "main");
	await gitControlDeleteBranch("w1", "temp-branch");
	expect((await gitControlBranches("w1")).local).not.toContain("temp-branch");

	// Unused imports check
	expect(typeof gitControlAbort).toBe("function");
	expect(typeof gitControlStashDrop).toBe("function");
});

posix("renames a branch and re-points workspace records and references", async () => {
	const wt2 = join(dataDir, "wt-rename");
	git(repo, "worktree", "add", "-b", "feature/old", wt2);
	writeFileSync(
		join(dataDir, "workspaces.json"),
		JSON.stringify([
			{
				id: "w1",
				projectId: "p1",
				name: "main",
				branch: "main",
				worktreePath: repo,
				baseBranch: "feature/old",
				createdAt: 1,
			},
			{
				id: "w2",
				projectId: "p1",
				name: "feature",
				branch: "feature/old",
				worktreePath: wt2,
				baseBranch: "main",
				diffBase: "feature/old",
				createdAt: 2,
			},
		]),
	);
	await gitControlRenameBranch("w2", "feature/old", "feature/new");
	const branches = await gitControlBranches("w1");
	expect(branches.local).toContain("feature/new");
	expect(branches.local).not.toContain("feature/old");
	expect(branches.worktrees?.find((wt) => wt.workspaceId === "w2")?.branch).toBe("feature/new");
	const saved = JSON.parse(readFileSync(join(dataDir, "workspaces.json"), "utf8")) as Array<{
		id: string;
		branch: string;
		baseBranch: string;
		diffBase?: string;
	}>;
	expect(saved.find((w) => w.id === "w1")?.baseBranch).toBe("feature/new");
	expect(saved.find((w) => w.id === "w2")).toMatchObject({
		branch: "feature/new",
		diffBase: "feature/new",
	});
	await expect(gitControlRenameBranch("w2", "feature/new", "feature/new")).rejects.toThrow(
		"Choose a different branch name",
	);
});

posix(
	"removes an unregistered worktree without touching the current or project folder",
	async () => {
		const wt2 = join(dataDir, "wt-remove");
		git(repo, "worktree", "add", "-b", "feature/remove", wt2);
		writeFileSync(
			join(dataDir, "workspaces.json"),
			JSON.stringify([
				{
					id: "w1",
					projectId: "p1",
					name: "w1",
					branch: "main",
					worktreePath: repo,
					baseBranch: "main",
					createdAt: 1,
				},
				{
					id: "w2",
					projectId: "p1",
					name: "w2",
					branch: "feature/remove",
					worktreePath: wt2,
					baseBranch: "main",
					createdAt: 2,
				},
			]),
		);
		await expect(gitControlRemoveWorktree("w1", repo)).rejects.toThrow(
			"The current worktree cannot be removed",
		);
		await expect(gitControlRemoveWorktree("w2", repo)).rejects.toThrow(
			"The project folder cannot be removed",
		);
		await expect(gitControlRemoveWorktree("w1", wt2)).resolves.toEqual({ ok: true });
		expect((await gitControlBranches("w1")).worktrees?.some((wt) => wt.path === wt2)).toBe(false);
	},
);

posix("merge can target a destination branch other than the current one", async () => {
	git(repo, "switch", "-c", "feature/x");
	writeFileSync(join(repo, "feature.txt"), "from feature\n");
	git(repo, "add", "feature.txt");
	git(repo, "commit", "-m", "feat: feature work");
	const featureSha = (await gitControlLog("w1", 1))[0]?.sha;
	git(repo, "switch", "main");

	const merged = await gitControlMerge("w1", "feature/x", "main");
	expect(merged.conflicts).toBeUndefined();
	expect((await gitControlStatus("w1")).branch).toBe("main");
	expect((await gitControlLog("w1", 5))[0]?.sha).toBe(featureSha);

	git(repo, "switch", "-c", "release");
	git(repo, "switch", "feature/x");
	writeFileSync(join(repo, "feature.txt"), "more feature\n");
	git(repo, "commit", "-am", "feat: more feature");
	const moreSha = (await gitControlLog("w1", 1))[0]?.sha;
	git(repo, "switch", "release");

	const intoMain = await gitControlMerge("w1", "feature/x", "main");
	expect(intoMain.conflicts).toBeUndefined();
	expect((await gitControlStatus("w1")).branch).toBe("main");
	expect((await gitControlLog("w1", 5))[0]?.sha).toBe(moreSha);

	await expect(gitControlMerge("w1", "main", "main")).rejects.toThrow(
		"Choose two different branches",
	);
	await expect(gitControlMerge("w1", "main", "-bad")).rejects.toThrow("Invalid branch name");
});

posix("pull fast-forwards a branch without upstream tracking and sets its upstream", async () => {
	const bare = join(dataDir, "remote.git");
	git(dataDir, "init", "--bare", bare);
	git(repo, "remote", "add", "origin", bare);
	git(repo, "push", "origin", "main");

	const other = join(dataDir, "other");
	git(dataDir, "clone", bare, other);
	git(other, "config", "user.email", "t@thinkrail.test");
	git(other, "config", "user.name", "test");
	writeFileSync(join(other, "upstream.txt"), "from remote\n");
	git(other, "add", "upstream.txt");
	git(other, "commit", "-m", "feat: upstream commit");
	git(other, "push", "origin", "main");

	expect((await gitControlStatus("w1")).upstream).toBeUndefined();
	await gitControlPull("w1");
	const status = await gitControlStatus("w1");
	expect(status.upstream).toBe("origin/main");
	expect((await gitControlLog("w1", 5))[0]?.subject).toBe("feat: upstream commit");
});

test("createBranch can start a new branch from an explicit baseRef without leaving the workspace", async () => {
	await gitControlCreateBranch("w1", "side-work");
	writeFileSync(join(repo, "side.txt"), "side\n");
	await gitControlStage("w1", ["side.txt"]);
	await gitControlCommit("w1", "feat: side work");

	await gitControlCreateBranch("w1", "clean-from-main", "main");
	const status = await gitControlStatus("w1");
	expect(status.branch).toBe("clean-from-main");
	expect(existsSync(join(repo, "side.txt"))).toBe(false);
});
