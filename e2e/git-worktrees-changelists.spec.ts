import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openWorkspaceChat } from "./fixtures/app";
import { gitText } from "./fixtures/git";

test("creates, renames and removes a worktree, and renames and deletes a branch from Git", async ({
	page,
}) => {
	const workspace = await openWorkspaceChat(page);
	await page.getByTestId("tool-rail-git").click();
	const pane = page.getByTestId("git-pane");
	await expect(pane).toBeVisible();

	await pane.getByTestId("git-branch-picker").click();
	await expect(page.getByTestId("branch-option").filter({ hasText: "workspace-1" })).toBeVisible();
	await expect(page.getByPlaceholder("Search branches…")).toBeVisible();
	await page.keyboard.press("Escape");

	await pane.getByRole("tab").filter({ hasText: "Worktrees" }).click();
	await pane.getByTestId("git-new-worktree").click();
	const createDialog = page.getByTestId("new-worktree-dialog");
	await expect(createDialog).toBeVisible();
	await createDialog.getByTestId("new-worktree-base").click();
	await expect(page.getByTestId("branch-option").first()).toBeVisible();
	await expect(page.getByPlaceholder("Search branches…")).toBeVisible();
	await page.keyboard.press("Escape");
	await createDialog.getByTestId("new-worktree-name").fill("feature-demo");
	await createDialog.getByTestId("new-worktree-confirm").click();
	await expect(createDialog).toBeHidden();
	await expect
		.poll(() => gitText(workspace.worktreePath, "branch", "--list", "feature-demo").trim())
		.toContain("feature-demo");

	const row = pane.getByTestId("git-worktree-row").filter({ hasText: "feature-demo" });
	await expect(row).toBeVisible();
	await row.click();
	await pane.getByTestId("git-worktree-rename-branch").click();
	const renameDialog = page.getByTestId("git-name-dialog");
	await renameDialog.getByTestId("git-name-input").fill("feature-renamed");
	await renameDialog.getByTestId("git-name-confirm").click();
	await expect(renameDialog).toBeHidden();
	await expect
		.poll(() => gitText(workspace.worktreePath, "branch", "--list", "feature-renamed").trim())
		.toContain("feature-renamed");
	await expect(
		pane.getByTestId("git-worktree-row").filter({ hasText: "feature-renamed" }),
	).toBeVisible();

	await pane.getByTestId("git-worktree-remove").click();
	const confirm = page.getByTestId("confirm-dialog");
	await expect(confirm).toBeVisible();
	await confirm.getByRole("button", { name: "Remove worktree", exact: true }).click();
	await expect(
		pane.getByTestId("git-worktree-row").filter({ hasText: "feature-renamed" }),
	).toHaveCount(0);
	await expect
		.poll(() => gitText(workspace.worktreePath, "branch", "--list", "feature-renamed").trim())
		.toContain("feature-renamed");

	await pane.getByRole("button", { name: "Toggle branches & worktrees tree" }).click();
	await expect(pane.getByTestId("git-branch-delete")).toHaveCount(1);
	await pane.getByTestId("git-branch-delete").click();
	await expect(confirm).toBeVisible();
	await confirm.getByRole("button", { name: "Delete branch", exact: true }).click();
	await expect
		.poll(() => gitText(workspace.worktreePath, "branch", "--list", "feature-renamed").trim())
		.toBe("");
});

test("moves a changed file into a virtual changelist and deletes the changelist", async ({
	page,
}) => {
	const workspace = await openWorkspaceChat(page);
	writeFileSync(
		join(workspace.worktreePath, "README.md"),
		"# sample-project\n\nedited for changelists\n",
	);
	await page.getByTestId("tool-rail-git").click();
	const pane = page.getByTestId("git-pane");
	await expect(pane).toBeVisible();
	await pane.getByRole("tab").filter({ hasText: "Changes" }).click();
	const file = pane.getByText("README.md", { exact: true }).last();
	await expect(file).toBeVisible();
	await file.click({ button: "right" });
	await page.getByTestId("git-move-to-changelist").click();
	await page.getByTestId("git-changelist-create-with-file").click();
	const dialog = page.getByTestId("git-name-dialog");
	await dialog.getByTestId("git-name-input").fill("UI");
	await dialog.getByTestId("git-name-confirm").click();
	await expect(dialog).toBeHidden();
	const folder = pane.getByTestId("git-changelist-folder").filter({ hasText: "UI" });
	await expect(folder).toBeVisible();
	await expect(folder.getByText("UI", { exact: true })).toBeVisible();
	await folder.getByTestId("git-changelist-delete").click();
	const confirm = page.getByTestId("confirm-dialog");
	await expect(confirm).toBeVisible();
	await confirm.getByRole("button", { name: "Delete changelist", exact: true }).click();
	await expect(pane.getByTestId("git-changelist-folder").filter({ hasText: "UI" })).toHaveCount(0);
	await expect(pane.getByText("README.md", { exact: true }).last()).toBeVisible();
});
