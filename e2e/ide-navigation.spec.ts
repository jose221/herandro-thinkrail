import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createWorkspaceViaDialog, openFixtureProject, revealWorkbenchTool } from "./fixtures/app";

const HELPER_SOURCE =
	"export function helperValue(input: number): number {\n\treturn input + 1;\n}\n";
const APP_SOURCE =
	'import { helperValue } from "./helpers";\n\nexport const value = helperValue(41);\n';

function editor(page: Page) {
	return page.locator('[data-testid="editor-pane"]:visible .monaco-editor');
}

function line(page: Page, text: string) {
	return editor(page).locator(".view-line", { hasText: text });
}

function token(page: Page, text: string) {
	return editor(page)
		.locator(".view-line span span")
		.filter({ hasText: new RegExp(`^${text}$`) });
}

async function seedSources(page: Page): Promise<void> {
	const workspace = await createWorkspaceViaDialog(page);
	mkdirSync(join(workspace.worktreePath, "src"), { recursive: true });
	writeFileSync(join(workspace.worktreePath, "src", "helpers.ts"), HELPER_SOURCE);
	writeFileSync(join(workspace.worktreePath, "src", "app.ts"), APP_SOURCE);
	await revealWorkbenchTool(page, "files");
	const folder = page
		.locator('[data-testid="file-node"][data-kind="dir"]')
		.filter({ hasText: /^src$/ });
	await folder.click();
	const app = page
		.locator('[data-testid="file-node"][data-kind="file"]')
		.filter({ hasText: /app\.ts/ });
	await app.dblclick();
	await expect(line(page, "helperValue(41)")).toBeVisible();
}

test("hops from an imported usage to its definition with the mouse and the keyboard", async ({
	page,
}) => {
	await openFixtureProject(page);
	await seedSources(page);

	await token(page, "helperValue").first().click();
	await page.keyboard.press("F12");

	const target = page.locator('[data-testid="editor-tab"][data-kind="file"]', {
		hasText: "helpers.ts",
	});
	await expect(target).toBeVisible();
	await expect(line(page, "export function helperValue")).toBeVisible();
});

test("follows a command-click link to the definition file", async ({ page }) => {
	await openFixtureProject(page);
	await seedSources(page);

	await page.keyboard.down("Meta");
	await token(page, "helperValue").first().hover();
	await token(page, "helperValue").first().click();
	await page.keyboard.up("Meta");
	await expect(
		page.locator('[data-testid="editor-tab"][data-kind="file"]', { hasText: "helpers.ts" }),
	).toBeVisible();
});

test("opens the usages panel from the keyboard", async ({ page }) => {
	await openFixtureProject(page);
	await seedSources(page);

	await token(page, "helperValue").first().click();
	await page.keyboard.press("Shift+F12");
	const panel = page.getByTestId("file-usages-panel");
	await expect(panel).toContainText("helperValue");
	await expect(panel).toContainText("usages");
});

test("offers go to definition in the editor context menu", async ({ page }) => {
	await openFixtureProject(page);
	await seedSources(page);

	await token(page, "helperValue").first().click({ button: "right" });
	await expect(
		page.locator(".monaco-menu").getByText("Go to Definition", { exact: false }),
	).toBeVisible();
});

test("shows declaration info on hover", async ({ page }) => {
	await openFixtureProject(page);
	await seedSources(page);

	await line(page, "helperValue(41)").click();
	await token(page, "helperValue").first().hover();
	const hover = page.locator(".monaco-hover:not(.hidden)").first();
	await expect(hover).toContainText("helperValue");
	await expect(hover).toContainText("src/helpers.ts:1");
});

test("shows a Show usages lens above declarations that opens the usages panel", async ({
	page,
}) => {
	await openFixtureProject(page);
	const workspace = await createWorkspaceViaDialog(page);
	mkdirSync(join(workspace.worktreePath, "src"), { recursive: true });
	writeFileSync(join(workspace.worktreePath, "src", "helpers.ts"), HELPER_SOURCE);
	writeFileSync(join(workspace.worktreePath, "src", "app.ts"), APP_SOURCE);
	await revealWorkbenchTool(page, "files");
	await page
		.locator('[data-testid="file-node"][data-kind="dir"]')
		.filter({ hasText: /^src$/ })
		.click();
	await page
		.locator('[data-testid="file-node"][data-kind="file"]')
		.filter({ hasText: /helpers\.ts/ })
		.dblclick();

	const lens = editor(page).locator(".codelens-decoration").filter({ hasText: "Show usages" });
	await expect(lens).toBeVisible();
	await lens.click();
	const panel = page.getByTestId("file-usages-panel");
	await expect(panel).toContainText("helperValue");
	await expect(panel).toContainText("3 usages");
	await page.keyboard.press("Escape");
	await expect(panel).toHaveCount(0);
});
