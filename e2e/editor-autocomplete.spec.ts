import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createWorkspaceViaDialog, openFixtureProject, revealWorkbenchTool } from "./fixtures/app";
import { E2E_FIXTURE_REPO } from "./fixtures/paths";

test("shows live autocomplete suggestions while typing identifiers and member access", async ({
	page,
}) => {
	await openFixtureProject(page);
	writeFileSync(
		join(E2E_FIXTURE_REPO, "QuoteMapper.cs"),
		`public class Room
{
	public string RoomId { get; set; }
	public int Price { get; set; }
}
public class QuoteMapper
{
	public void Map()
	{
		var firstRoom = new Room();
		var firstRate = 10;

	}
}
`,
	);
	execFileSync("git", ["add", "QuoteMapper.cs"], { cwd: E2E_FIXTURE_REPO });
	execFileSync("git", ["commit", "-m", "add cs autocomplete fixture"], { cwd: E2E_FIXTURE_REPO });

	await createWorkspaceViaDialog(page);
	await revealWorkbenchTool(page, "files");
	const node = page.getByTestId("file-node").filter({ hasText: "QuoteMapper.cs" });
	await expect(node).toBeVisible({ timeout: 10000 });
	await node.dblclick();

	const editor = page.locator(".monaco-editor .view-lines").first();
	await expect(editor).toBeVisible({ timeout: 15000 });
	await editor.click();

	// Place caret on the blank line inside Map()
	await page.keyboard.press("Meta+ArrowDown");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("End");

	const suggestWidget = page.locator(".monaco-editor .suggest-widget");

	// Auto-trigger on bare identifier prefix (no Ctrl+Space) with inline type detail
	await page.keyboard.type("var x = fi", { delay: 40 });
	await expect(suggestWidget).toBeVisible({ timeout: 5000 });
	await expect(suggestWidget).toContainText("firstRate");
	await expect(suggestWidget).toContainText("firstRoom");
	await expect(suggestWidget).toContainText("Room");

	// Auto-trigger on optional chaining member access (?.)
	await page.keyboard.press("Escape");
	await page.keyboard.press("Backspace");
	await page.keyboard.press("Backspace");
	await page.keyboard.type("firstRoom?.", { delay: 40 });
	await expect(suggestWidget).toBeVisible({ timeout: 5000 });
	await expect(suggestWidget).toContainText("RoomId");
	await expect(suggestWidget).toContainText("Price");

	// Dismiss autocomplete and trigger hover on `firstRoom` -> shows inferred type Room + attributes
	await page.keyboard.press("Escape");
	const firstRoomToken = page.locator(".monaco-editor .view-lines").getByText("firstRoom").first();
	await firstRoomToken.hover();
	const hoverWidget = page.locator(".monaco-editor .monaco-hover").first();
	await expect(hoverWidget).toBeVisible({ timeout: 5000 });
	await expect(hoverWidget).toContainText("Room");
	await expect(hoverWidget).toContainText("RoomId");
});
