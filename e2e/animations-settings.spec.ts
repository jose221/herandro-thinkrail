import { expect, test } from "@playwright/test";
import { openFixtureProject, openSettingsSection } from "./fixtures/app";

test("animations settings update global motion style, duration, and toggle live", async ({
	page,
}) => {
	await openFixtureProject(page);
	await openSettingsSection(page, "animations");

	// Verify real click ripple & panel enter animation fire when switching settings
	await expect(page.getByTestId("motion-enabled")).toHaveAttribute("aria-checked", "true");
	await page.getByTestId("motion-style").getByRole("option", { name: "Spring" }).click();
	await expect(page.locator("html")).toHaveAttribute("data-motion", "spring");

	const panelAnimCount = await page.evaluate(() => {
		const el = document.querySelector("[data-settings-content]");
		return el ? el.getAnimations().length : 0;
	});
	expect(panelAnimCount).toBeGreaterThan(0);

	await page.getByTestId("motion-preset-340").click();
	const duration = await page.evaluate(() =>
		document.documentElement.style.getPropertyValue("--motion-duration").trim(),
	);
	expect(duration).toBe("340ms");

	await page.getByTestId("motion-enabled").click();
	await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
	const offDuration = await page.evaluate(() =>
		document.documentElement.style.getPropertyValue("--motion-duration").trim(),
	);
	expect(offDuration).toBe("0ms");
});
