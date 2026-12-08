import { expect, test } from "bun:test";
import { TooltipProvider } from "@thinkrail/ui/tooltip";
import { renderToStaticMarkup } from "react-dom/server";
import { AndroidEmulatorPane, supportsAndroidEmulatorProtocol } from "./AndroidEmulatorPane";

test("renders an explicit, stopped-by-default Android emulator surface", () => {
	const markup = renderToStaticMarkup(
		<TooltipProvider>
			<AndroidEmulatorPane workspaceId="workspace-1" />
		</TooltipProvider>,
	);

	expect(markup).toContain('data-testid="android-emulator-pane"');
	expect(markup).toContain('data-testid="android-emulator-start"');
	expect(markup).toContain('data-testid="android-emulator-stop"');
	expect(markup).toContain('data-testid="android-emulator-screen-refresh"');
	expect(markup).toContain('data-testid="android-emulator-install"');
	expect(markup).toContain(
		'data-testid="android-emulator-perf-balanced" data-active="true" aria-pressed="true"',
	);
	expect(markup).toContain(
		'data-testid="android-emulator-display-embedded" data-active="true" aria-pressed="true"',
	);
	expect(markup).toContain('data-testid="android-emulator-logcat-console"');
	expect(markup).toContain("Start an emulator to inspect its screen.");
	expect(markup).not.toContain('data-testid="android-emulator-screen-live" aria-pressed="true"');
});

test("gates Android requests on protocol v100", () => {
	expect(supportsAndroidEmulatorProtocol(null)).toBe(false);
	expect(supportsAndroidEmulatorProtocol(99)).toBe(false);
	expect(supportsAndroidEmulatorProtocol(100)).toBe(true);
});
