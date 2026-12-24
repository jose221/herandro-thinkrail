import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
	BrowserPerformanceMode,
	BrowserPreferences,
	BrowserViewportMode,
} from "@thinkrail/contracts";

const DEFAULT_PREFS: BrowserPreferences = {
	viewport: "desktop",
	performanceMode: "balanced",
	losslessText: false,
};

function prefsPath(): string {
	const baseDir = process.env.THINKRAIL_DATA_DIR || join(homedir(), ".thinkrail");
	return join(baseDir, "browser-prefs.json");
}

function isViewportMode(value: unknown): value is BrowserViewportMode {
	return value === "desktop" || value === "tablet" || value === "mobile";
}

function isPerformanceMode(value: unknown): value is BrowserPerformanceMode {
	return value === "eco" || value === "balanced" || value === "performance";
}

function sanitizeBrowserPreferences(raw: unknown): BrowserPreferences {
	if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
	const rec = raw as Record<string, unknown>;
	const viewport = isViewportMode(rec.viewport) ? rec.viewport : "desktop";
	const performanceMode = isPerformanceMode(rec.performanceMode) ? rec.performanceMode : "balanced";
	const losslessText = typeof rec.losslessText === "boolean" ? rec.losslessText : false;
	const deviceId =
		typeof rec.deviceId === "string" && rec.deviceId.trim().length > 0 && rec.deviceId.length <= 64
			? rec.deviceId.trim()
			: undefined;
	const width =
		typeof rec.width === "number" &&
		Number.isFinite(rec.width) &&
		rec.width >= 320 &&
		rec.width <= 3840
			? Math.round(rec.width)
			: undefined;
	const height =
		typeof rec.height === "number" &&
		Number.isFinite(rec.height) &&
		rec.height >= 240 &&
		rec.height <= 2160
			? Math.round(rec.height)
			: undefined;
	return {
		viewport,
		performanceMode,
		losslessText,
		...(deviceId ? { deviceId } : {}),
		...(width !== undefined ? { width } : {}),
		...(height !== undefined ? { height } : {}),
	};
}

export function getBrowserPreferencesSync(): BrowserPreferences {
	try {
		const raw = readFileSync(prefsPath(), "utf8");
		return sanitizeBrowserPreferences(JSON.parse(raw));
	} catch {
		return { ...DEFAULT_PREFS };
	}
}

export async function getBrowserPreferences(): Promise<BrowserPreferences> {
	try {
		const raw = await readFile(prefsPath(), "utf8");
		return sanitizeBrowserPreferences(JSON.parse(raw));
	} catch {
		return { ...DEFAULT_PREFS };
	}
}

export async function setBrowserPreferences(next: BrowserPreferences): Promise<BrowserPreferences> {
	const sanitized = sanitizeBrowserPreferences(next);
	try {
		const file = prefsPath();
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, JSON.stringify(sanitized, null, 2), "utf8");
	} catch {}
	return sanitized;
}
