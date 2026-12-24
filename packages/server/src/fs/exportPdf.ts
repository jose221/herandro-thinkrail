import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildStyledReportHtml } from "./reportTemplate";

const RENDER_TIMEOUT_MS = 25_000;

export interface ExportPdfResult {
	ok: boolean;
	path?: string;
	absolutePath?: string;
	engine?: string;
	fallbackHtml?: string;
	error?: "NO_BROWSER" | "RENDER_FAILED" | "INVALID_PATH";
}

function browserCandidates(): { label: string; bin: string }[] {
	if (process.platform === "darwin") {
		return [
			{
				label: "Google Chrome",
				bin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			},
			{
				label: "Microsoft Edge",
				bin: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			},
			{
				label: "Brave Browser",
				bin: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
			},
			{ label: "Chromium", bin: "/Applications/Chromium.app/Contents/MacOS/Chromium" },
			{ label: "chromium", bin: "chromium" },
			{ label: "google-chrome", bin: "google-chrome" },
		];
	}
	if (process.platform === "win32") {
		const pf = process.env.ProgramFiles ?? "C:\\Program Files";
		const pf86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
		const local = process.env.LOCALAPPDATA ?? "";
		return [
			{ label: "Google Chrome", bin: join(pf, "Google", "Chrome", "Application", "chrome.exe") },
			{ label: "Google Chrome", bin: join(pf86, "Google", "Chrome", "Application", "chrome.exe") },
			{ label: "Google Chrome", bin: join(local, "Google", "Chrome", "Application", "chrome.exe") },
			{
				label: "Microsoft Edge",
				bin: join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
			},
			{ label: "Microsoft Edge", bin: join(pf, "Microsoft", "Edge", "Application", "msedge.exe") },
			{ label: "chrome", bin: "chrome" },
			{ label: "msedge", bin: "msedge" },
		];
	}
	return [
		{ label: "google-chrome", bin: "google-chrome" },
		{ label: "chromium", bin: "chromium" },
		{ label: "chromium-browser", bin: "chromium-browser" },
		{ label: "brave-browser", bin: "brave-browser" },
		{ label: "microsoft-edge", bin: "microsoft-edge" },
	];
}

export function findPdfBrowser(): { label: string; path: string } | null {
	for (const candidate of browserCandidates()) {
		if (isAbsolute(candidate.bin)) {
			if (existsSync(candidate.bin)) return { label: candidate.label, path: candidate.bin };
			continue;
		}
		const resolved = Bun.which(candidate.bin);
		if (resolved) return { label: candidate.label, path: resolved };
	}
	return null;
}

export function resolvePdfOutputPath(
	worktreeRoot: string,
	sourcePath: string,
): { abs: string; rel: string } | null {
	const root = resolve(worktreeRoot);
	const absSource = resolve(root, sourcePath);
	const relSource = relative(root, absSource).replace(/\\/g, "/");
	if (!relSource || relSource.startsWith("..") || relSource.split("/").includes(".git")) {
		return null;
	}
	const ext = extname(absSource);
	const stem = ext ? basename(absSource, ext) : basename(absSource);
	if (!stem) return null;
	const abs = join(dirname(absSource), `${stem}.pdf`);
	const rel = relative(root, abs).replace(/\\/g, "/");
	if (!rel || rel.startsWith("..")) return null;
	return { abs, rel };
}

async function runHeadlessPrint(
	browserPath: string,
	htmlUrl: string,
	outputPdf: string,
	headlessFlag: "--headless=new" | "--headless",
): Promise<boolean> {
	const args = [
		headlessFlag,
		"--disable-gpu",
		"--no-sandbox",
		"--no-pdf-header-footer",
		`--print-to-pdf=${outputPdf}`,
		htmlUrl,
	];
	let timer: ReturnType<typeof setTimeout> | null = null;
	try {
		const proc = Bun.spawn([browserPath, ...args], {
			stdout: "ignore",
			stderr: "ignore",
			windowsHide: true,
		});
		const timedOut = await Promise.race([
			proc.exited.then((code) => ({ code, timeout: false })),
			new Promise<{ code: number; timeout: boolean }>((done) => {
				timer = setTimeout(() => {
					try {
						proc.kill();
					} catch {}
					done({ code: -1, timeout: true });
				}, RENDER_TIMEOUT_MS);
			}),
		]);
		if (timedOut.timeout || timedOut.code !== 0) return false;
		if (!existsSync(outputPdf)) return false;
		return statSync(outputPdf).size > 0;
	} catch {
		return false;
	} finally {
		if (timer) clearTimeout(timer);
	}
}

export async function exportHtmlToPdf(input: {
	worktreeRoot: string;
	sourcePath: string;
	bodyHtml: string;
	title: string;
}): Promise<ExportPdfResult> {
	const target = resolvePdfOutputPath(input.worktreeRoot, input.sourcePath);
	if (!target) return { ok: false, error: "INVALID_PATH" };

	const html = buildStyledReportHtml({
		title: input.title,
		path: input.sourcePath,
		bodyHtml: input.bodyHtml,
	});
	const browser = findPdfBrowser();
	if (!browser) return { ok: false, error: "NO_BROWSER", fallbackHtml: html };

	const tempDir = mkdtempSync(join(tmpdir(), "thinkrail-pdf-"));
	const tempHtml = join(tempDir, "report.html");
	try {
		writeFileSync(tempHtml, html, "utf8");
		mkdirSync(dirname(target.abs), { recursive: true });
		const htmlUrl = pathToFileURL(tempHtml).toString();
		const ok =
			(await runHeadlessPrint(browser.path, htmlUrl, target.abs, "--headless=new")) ||
			(await runHeadlessPrint(browser.path, htmlUrl, target.abs, "--headless"));
		if (!ok) return { ok: false, error: "RENDER_FAILED", fallbackHtml: html };
		return {
			ok: true,
			path: target.rel,
			absolutePath: target.abs,
			engine: browser.label,
		};
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
}
