import { expect, test } from "@playwright/test";
import { openWorkspaceChat } from "./fixtures/app";
import { commitFile, gitAs, gitText } from "./fixtures/git";

test("the git actions menu groups the repository actions behind one button", async ({ page }) => {
	await openWorkspaceChat(page);
	await page.getByTestId("tool-rail-git").click();
	const pane = page.getByTestId("git-pane");
	await expect(pane).toBeVisible();

	await expect(pane.getByRole("button", { name: "Push", exact: true })).toHaveCount(0);
	await pane.getByTestId("git-actions-trigger").click();
	const menu = page.getByTestId("git-actions-menu");
	await expect(menu).toBeVisible();
	for (const action of ["fetch", "pull", "push", "merge", "new-branch", "pr"]) {
		await expect(menu.getByTestId(`git-action-${action}`)).toBeVisible();
	}
});

test("merge takes a source and a destination branch and merges into a branch the workspace is not on", async ({
	page,
}) => {
	const workspace = await openWorkspaceChat(page);
	const worktree = workspace.worktreePath;
	const current = gitText(worktree, "branch", "--show-current").trim();
	gitAs(worktree, "branch", "feature/merge-target");
	gitAs(worktree, "switch", "-c", "feature/merge-source");
	commitFile(worktree, "merge-source.txt", "from the source branch\n", "feat: merge source work");
	gitAs(worktree, "switch", current);

	await page.getByTestId("tool-rail-git").click();
	const pane = page.getByTestId("git-pane");
	await expect(pane).toBeVisible();
	await pane.getByTestId("git-actions-trigger").click();
	await page.getByTestId("git-action-merge").click();

	const dialog = page.getByTestId("merge-dialog");
	await expect(dialog).toBeVisible();
	const source = dialog.getByTestId("merge-source");
	const destination = dialog.getByTestId("merge-destination");
	await expect(source).toHaveValue(current);
	await expect(destination).toHaveValue("");
	await expect(dialog.getByTestId("merge-submit")).toBeDisabled();

	await source.selectOption("feature/merge-source");
	await destination.selectOption("feature/merge-target");
	await expect(dialog.getByTestId("merge-summary")).toContainText(
		"Merge feature/merge-source into feature/merge-target",
	);
	await dialog.getByTestId("merge-submit").click();

	await expect(dialog).toBeHidden();
	await expect
		.poll(() => gitText(worktree, "branch", "--show-current").trim())
		.toBe("feature/merge-target");
	await expect
		.poll(() => gitText(worktree, "log", "-1", "--format=%s").trim())
		.toBe("feat: merge source work");
});
