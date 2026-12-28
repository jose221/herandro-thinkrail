import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBrowserLaunchArgs, resolveBrowserScreencastProfile } from "./cdp";
import { getBrowserPreferences, setBrowserPreferences } from "./prefs";

const originalDataDir = process.env.THINKRAIL_DATA_DIR;
const tempDirs: string[] = [];

async function withTempDataDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "tr-browser-prefs-"));
	tempDirs.push(dir);
	process.env.THINKRAIL_DATA_DIR = dir;
	return dir;
}

afterEach(async () => {
	if (originalDataDir === undefined) delete process.env.THINKRAIL_DATA_DIR;
	else process.env.THINKRAIL_DATA_DIR = originalDataDir;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) await rm(dir, { recursive: true, force: true });
	}
});

test("resolveBrowserScreencastProfile scales Retina resolution and caps eco mode to 1x", () => {
	const eco = resolveBrowserScreencastProfile(
		{ width: 800, height: 600, deviceScaleFactor: 2 },
		"eco",
		false,
	);
	expect(eco.effectiveDpr).toBe(1);
	expect(eco.maxWidth).toBe(800);
	expect(eco.maxHeight).toBe(600);
	expect(eco.format).toBe("jpeg");
	expect(eco.quality).toBe(70);
	expect(eco.everyNthFrame).toBe(2);
	expect(eco.minFrameIntervalMs).toBe(80);

	const balanced = resolveBrowserScreencastProfile(
		{ width: 800, height: 600, deviceScaleFactor: 2 },
		"balanced",
		false,
	);
	expect(balanced.effectiveDpr).toBe(2);
	expect(balanced.maxWidth).toBe(1600);
	expect(balanced.maxHeight).toBe(1200);
	expect(balanced.format).toBe("jpeg");
	expect(balanced.quality).toBe(90);
	expect(balanced.everyNthFrame).toBe(1);
	expect(balanced.minFrameIntervalMs).toBe(33);

	const balancedCapped = resolveBrowserScreencastProfile(
		{ width: 1800, height: 1200, deviceScaleFactor: 3 },
		"balanced",
		false,
	);
	expect(balancedCapped.effectiveDpr).toBe(2);
	expect(balancedCapped.maxWidth).toBe(2880);
	expect(balancedCapped.maxHeight).toBe(2160);

	const performancePng = resolveBrowserScreencastProfile(
		{ width: 640, height: 480, deviceScaleFactor: 3 },
		"performance",
		true,
	);
	expect(performancePng.effectiveDpr).toBe(3);
	expect(performancePng.maxWidth).toBe(1920);
	expect(performancePng.maxHeight).toBe(1440);
	expect(performancePng.format).toBe("png");
	expect(performancePng.quality).toBeUndefined();
	expect(performancePng.minFrameIntervalMs).toBe(16);
	expect(performancePng.key).not.toBe(balanced.key);
});

test("browser prefs sanitize performanceMode and losslessText with balanced defaults", async () => {
	const dir = await withTempDataDir();
	const defaults = await getBrowserPreferences();
	expect(defaults).toEqual({
		viewport: "desktop",
		performanceMode: "balanced",
		losslessText: false,
	});

	const saved = await setBrowserPreferences({
		viewport: "mobile",
		deviceId: "iphone-se",
		width: 375,
		height: 667,
		performanceMode: "performance",
		losslessText: true,
	});
	expect(saved).toEqual({
		viewport: "mobile",
		deviceId: "iphone-se",
		width: 375,
		height: 667,
		performanceMode: "performance",
		losslessText: true,
	});

	const reloaded = await getBrowserPreferences();
	expect(reloaded).toEqual(saved);

	await writeFile(
		join(dir, "browser-prefs.json"),
		JSON.stringify({ viewport: "tablet", performanceMode: "turbo", losslessText: "yes" }),
		"utf8",
	);
	expect(await getBrowserPreferences()).toEqual({
		viewport: "tablet",
		performanceMode: "balanced",
		losslessText: false,
	});
});

test("buildBrowserLaunchArgs adapts scale factor, throttling, and Linux GPU flags", () => {
	const eco = buildBrowserLaunchArgs({
		profileDir: "/tmp/p",
		performanceMode: "eco",
		platform: "darwin",
	});
	expect(eco).toContain("--force-device-scale-factor=1");
	expect(eco).not.toContain("--disable-background-timer-throttling");
	expect(eco).not.toContain("--disable-renderer-backgrounding");

	const balanced = buildBrowserLaunchArgs({
		profileDir: "/tmp/p",
		performanceMode: "balanced",
		platform: "darwin",
	});
	expect(balanced).toContain("--force-device-scale-factor=2");
	expect(balanced).not.toContain("--disable-background-timer-throttling");

	const perf = buildBrowserLaunchArgs({
		profileDir: "/tmp/p",
		performanceMode: "performance",
		platform: "linux",
		linuxEnableGpu: false,
	});
	expect(perf).toContain("--force-device-scale-factor=2");
	expect(perf).toContain("--disable-background-timer-throttling");
	expect(perf).toContain("--disable-renderer-backgrounding");
	expect(perf).toContain("--disable-gpu");

	const linuxGpu = buildBrowserLaunchArgs({
		profileDir: "/tmp/p",
		performanceMode: "balanced",
		platform: "linux",
		linuxEnableGpu: true,
	});
	expect(linuxGpu).not.toContain("--disable-gpu");
	expect(linuxGpu).toContain("--no-sandbox");
});
