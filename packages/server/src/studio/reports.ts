import { randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	type ReportCreateInput,
	type ReportDocument,
	type ReportExportPdfResult,
	type ReportListPage,
	type ReportListQuery,
	type ReportSummary,
	type ReportUpdateInput,
	STUDIO_MEDIA_ROUTE_PREFIX,
	type StudioScope,
} from "@thinkrail/contracts";
import { buildStyledReportHtml, findPdfBrowser } from "../fs";
import {
	assertSafeStudioId,
	ensureStudioBucketDir,
	normalizeTags,
	readJsonFile,
	resolveOwnerId,
	resolveStudioMediaFileByUrl,
	sanitizeSlug,
	studioBucketDir,
	writeJsonFile,
} from "./paths";

interface ReportsIndexFile {
	version: 1;
	items: ReportSummary[];
}

const PDF_TIMEOUT_MS = 25_000;

function indexPath(scope: StudioScope, ownerId: string): string {
	return join(studioBucketDir(scope, ownerId, "reports"), "index.json");
}

function contentPath(scope: StudioScope, ownerId: string, id: string): string {
	return join(
		studioBucketDir(scope, ownerId, "reports"),
		`${assertSafeStudioId(id, "reportId")}.md`,
	);
}

function readIndex(scope: StudioScope, ownerId: string): ReportsIndexFile {
	return readJsonFile<ReportsIndexFile>(indexPath(scope, ownerId), { version: 1, items: [] });
}

function writeIndex(scope: StudioScope, ownerId: string, data: ReportsIndexFile): void {
	ensureStudioBucketDir(scope, ownerId, "reports");
	writeJsonFile(indexPath(scope, ownerId), data);
}

function countWords(markdown: string): number {
	const stripped = markdown.replace(/```[\s\S]*?```/g, " ").replace(/[#*_`[\]()>|~-]/g, " ");
	const matches = stripped.trim().match(/\S+/g);
	return matches ? matches.length : 0;
}

function collectBuckets(
	projectId: string,
	workspaceId?: string,
	scope: StudioScope | "all" = "all",
): Array<{ scope: StudioScope; ownerId: string }> {
	const buckets: Array<{ scope: StudioScope; ownerId: string }> = [];
	if (scope === "all" || scope === "project") {
		if (projectId) buckets.push({ scope: "project", ownerId: projectId });
	}
	if ((scope === "all" || scope === "workspace") && workspaceId) {
		buckets.push({ scope: "workspace", ownerId: workspaceId });
	}
	return buckets;
}

function locateReport(
	id: string,
	projectId: string,
	workspaceId?: string,
): { scope: StudioScope; ownerId: string; summary: ReportSummary; index: ReportsIndexFile } | null {
	assertSafeStudioId(id, "reportId");
	for (const bucket of collectBuckets(projectId, workspaceId, "all")) {
		const idx = readIndex(bucket.scope, bucket.ownerId);
		const summary = idx.items.find((item) => item.id === id);
		if (summary) return { ...bucket, summary, index: idx };
	}
	return null;
}

export function listReports(query: ReportListQuery): ReportListPage {
	const all: ReportSummary[] = [];
	const tagSet = new Set<string>();
	for (const bucket of collectBuckets(query.projectId, query.workspaceId, query.scope ?? "all")) {
		const idx = readIndex(bucket.scope, bucket.ownerId);
		for (const item of idx.items) {
			all.push(item);
			for (const tag of item.tags) tagSet.add(tag);
		}
	}

	const search = query.search?.trim().toLowerCase() ?? "";
	const tagFilter = query.tag?.trim().toLowerCase() ?? "";
	let filtered = all;
	if (tagFilter) {
		filtered = filtered.filter((item) => item.tags.includes(tagFilter));
	}
	if (search) {
		const terms = search.split(/\s+/).filter(Boolean);
		filtered = filtered.filter((item) => {
			const haystack =
				`${item.title} ${item.description ?? ""} ${item.tags.join(" ")}`.toLowerCase();
			return terms.every((term) => haystack.includes(term));
		});
	}

	const sortBy = query.sortBy ?? "updatedAt";
	const sortOrder = query.sortOrder ?? "desc";
	const dir = sortOrder === "asc" ? 1 : -1;
	filtered.sort((a, b) => {
		if (sortBy === "title") return a.title.localeCompare(b.title) * dir;
		if (sortBy === "createdAt") return (a.createdAt - b.createdAt) * dir;
		return (a.updatedAt - b.updatedAt) * dir;
	});

	const pageSize = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 20)));
	const total = filtered.length;
	const maxPage = Math.max(1, Math.ceil(total / pageSize));
	const page = Math.max(1, Math.min(maxPage, Math.floor(query.page ?? 1)));
	const start = (page - 1) * pageSize;

	return {
		items: filtered.slice(start, start + pageSize),
		total,
		page,
		pageSize,
		allTags: [...tagSet].sort((a, b) => a.localeCompare(b)),
	};
}

export function getReport(
	id: string,
	projectId: string,
	workspaceId?: string,
): ReportDocument | null {
	const found = locateReport(id, projectId, workspaceId);
	if (!found) return null;
	const file = contentPath(found.scope, found.ownerId, id);
	const content = existsSync(file) ? readFileSync(file, "utf8") : "";
	return { ...found.summary, content };
}

export function createReport(input: ReportCreateInput): ReportDocument {
	const scope = input.scope;
	const ownerId = resolveOwnerId(scope, input.projectId, input.workspaceId);
	const title = input.title.trim();
	if (!title) throw new Error("Report title is required");
	const content = input.content ?? "";
	const now = Date.now();
	const id = `rpt_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

	ensureStudioBucketDir(scope, ownerId, "reports");
	const file = contentPath(scope, ownerId, id);
	writeFileSync(file, content, { encoding: "utf8", mode: 0o600 });

	const summary: ReportSummary = {
		id,
		scope,
		projectId: input.projectId,
		...(scope === "workspace" && input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		title: title.slice(0, 200),
		...(input.description?.trim() ? { description: input.description.trim().slice(0, 600) } : {}),
		tags: normalizeTags(input.tags),
		createdAt: now,
		updatedAt: now,
		sizeBytes: Buffer.byteLength(content, "utf8"),
		wordCount: countWords(content),
		createdBy: input.createdBy ?? "user",
	};

	const idx = readIndex(scope, ownerId);
	idx.items.unshift(summary);
	writeIndex(scope, ownerId, idx);
	return { ...summary, content };
}

export function updateReport(input: ReportUpdateInput): ReportDocument {
	const found = locateReport(input.id, input.projectId, input.workspaceId);
	if (!found) throw new Error(`Report not found: ${input.id}`);

	const file = contentPath(found.scope, found.ownerId, input.id);
	const nextContent =
		input.content !== undefined
			? input.content
			: existsSync(file)
				? readFileSync(file, "utf8")
				: "";
	if (input.content !== undefined) {
		writeFileSync(file, nextContent, { encoding: "utf8", mode: 0o600 });
	}

	const nextDesc =
		input.description !== undefined
			? input.description.trim().slice(0, 600)
			: found.summary.description;
	const { description: _prevDesc, ...baseSummary } = found.summary;
	const updated: ReportSummary = {
		...baseSummary,
		...(input.title?.trim() ? { title: input.title.trim().slice(0, 200) } : {}),
		...(nextDesc ? { description: nextDesc } : {}),
		...(input.tags !== undefined ? { tags: normalizeTags(input.tags) } : {}),
		updatedAt: Date.now(),
		sizeBytes: Buffer.byteLength(nextContent, "utf8"),
		wordCount: countWords(nextContent),
	};

	found.index.items = found.index.items.map((item) => (item.id === input.id ? updated : item));
	writeIndex(found.scope, found.ownerId, found.index);
	return { ...updated, content: nextContent };
}

export function deleteReport(id: string, projectId: string, workspaceId?: string): boolean {
	const found = locateReport(id, projectId, workspaceId);
	if (!found) return false;
	rmSync(contentPath(found.scope, found.ownerId, id), { force: true });
	found.index.items = found.index.items.filter((item) => item.id !== id);
	writeIndex(found.scope, found.ownerId, found.index);
	return true;
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function mimeForExt(filePath: string): string {
	const ext = extname(filePath).toLowerCase();
	if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
	if (ext === ".svg") return "image/svg+xml";
	if (ext === ".webp") return "image/webp";
	return "image/png";
}

/** Inline `/api/studio-media/...` image URLs to data URIs so headless PDF print always renders them. */
export function inlineStudioMediaUrls(html: string): string {
	const re = new RegExp(`(["'])(${STUDIO_MEDIA_ROUTE_PREFIX.replace(/\//g, "\\/")}[^"']+)\\1`, "g");
	return html.replace(re, (full, quote: string, url: string) => {
		const resolved = resolveStudioMediaFileByUrl(url);
		if (!resolved) return full;
		try {
			const bytes = readFileSync(resolved);
			const mime = mimeForExt(resolved);
			return `${quote}data:${mime};base64,${bytes.toString("base64")}${quote}`;
		} catch {
			return full;
		}
	});
}

/** Lightweight server-side Markdown→HTML converter used when exporting a report without pre-rendered browser HTML. */
export function markdownToBasicHtml(markdown: string): string {
	const lines = markdown.replace(/\r\n/g, "\n").split("\n");
	const out: string[] = [];
	let inCode = false;
	let codeLang = "";
	let codeLines: string[] = [];
	let inList: "ul" | "ol" | null = null;
	let inTable = false;
	let tableHeaderDone = false;

	const closeList = () => {
		if (inList) {
			out.push(`</${inList}>`);
			inList = null;
		}
	};
	const closeTable = () => {
		if (inTable) {
			out.push("</tbody></table>");
			inTable = false;
			tableHeaderDone = false;
		}
	};

	const renderInline = (raw: string): string => {
		let s = escapeHtml(raw);
		s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
			return `<img src="${src}" alt="${alt}" />`;
		});
		s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
		s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
		s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
		s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
		return s;
	};

	for (const line of lines) {
		const fence = line.match(/^```(\S*)/);
		if (fence) {
			closeList();
			closeTable();
			if (!inCode) {
				inCode = true;
				codeLang = fence[1] ?? "";
				codeLines = [];
			} else {
				out.push(
					`<pre><code class="language-${escapeHtml(codeLang)}">${escapeHtml(codeLines.join("\n"))}</code></pre>`,
				);
				inCode = false;
				codeLang = "";
				codeLines = [];
			}
			continue;
		}
		if (inCode) {
			codeLines.push(line);
			continue;
		}

		if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
			closeList();
			const cells = line
				.trim()
				.slice(1, -1)
				.split("|")
				.map((c) => c.trim());
			if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
				tableHeaderDone = true;
				continue;
			}
			if (!inTable) {
				inTable = true;
				out.push("<table><thead><tr>");
				for (const c of cells) out.push(`<th>${renderInline(c)}</th>`);
				out.push("</tr></thead><tbody>");
			} else if (tableHeaderDone || inTable) {
				out.push("<tr>");
				for (const c of cells) out.push(`<td>${renderInline(c)}</td>`);
				out.push("</tr>");
			}
			continue;
		}
		closeTable();

		const trimmed = line.trim();
		if (!trimmed) {
			closeList();
			continue;
		}
		if (/^---+$/.test(trimmed)) {
			closeList();
			out.push("<hr />");
			continue;
		}
		const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
		if (heading?.[1] && heading[2]) {
			closeList();
			const level = heading[1].length;
			out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
			continue;
		}
		const bq = trimmed.match(/^>\s?(.*)$/);
		if (bq) {
			closeList();
			out.push(`<blockquote><p>${renderInline(bq[1] ?? "")}</p></blockquote>`);
			continue;
		}
		const ul = trimmed.match(/^[-*+]\s+(.+)$/);
		if (ul?.[1]) {
			if (inList !== "ul") {
				closeList();
				inList = "ul";
				out.push("<ul>");
			}
			out.push(`<li>${renderInline(ul[1])}</li>`);
			continue;
		}
		const ol = trimmed.match(/^\d+\.\s+(.+)$/);
		if (ol?.[1]) {
			if (inList !== "ol") {
				closeList();
				inList = "ol";
				out.push("<ol>");
			}
			out.push(`<li>${renderInline(ol[1])}</li>`);
			continue;
		}
		closeList();
		out.push(`<p>${renderInline(trimmed)}</p>`);
	}
	closeList();
	closeTable();
	return out.join("\n");
}

async function runHeadlessPdf(
	browserPath: string,
	htmlUrl: string,
	outputPdf: string,
	headlessFlag: "--headless=new" | "--headless",
): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | null = null;
	try {
		const proc = Bun.spawn(
			[
				browserPath,
				headlessFlag,
				"--disable-gpu",
				"--no-sandbox",
				"--no-pdf-header-footer",
				`--print-to-pdf=${outputPdf}`,
				htmlUrl,
			],
			{ stdout: "ignore", stderr: "ignore", windowsHide: true },
		);
		const result = await Promise.race([
			proc.exited.then((code) => ({ code, timeout: false })),
			new Promise<{ code: number; timeout: boolean }>((done) => {
				timer = setTimeout(() => {
					try {
						proc.kill();
					} catch {}
					done({ code: -1, timeout: true });
				}, PDF_TIMEOUT_MS);
			}),
		]);
		return (
			!result.timeout && result.code === 0 && existsSync(outputPdf) && statSync(outputPdf).size > 0
		);
	} catch {
		return false;
	} finally {
		if (timer) clearTimeout(timer);
	}
}

export async function exportReportToPdf(input: {
	id: string;
	projectId: string;
	workspaceId?: string;
	renderedHtml?: string;
	worktreeRoot?: string;
	outputRelativePath?: string;
}): Promise<ReportExportPdfResult> {
	const report = getReport(input.id, input.projectId, input.workspaceId);
	if (!report) return { ok: false, error: "NOT_FOUND" };

	const rawBody = input.renderedHtml?.trim()
		? input.renderedHtml
		: markdownToBasicHtml(report.content);
	const bodyHtml = inlineStudioMediaUrls(rawBody);
	const fileName = `${sanitizeSlug(report.title, "report")}.pdf`;
	const html = buildStyledReportHtml({
		title: report.title,
		path: `${report.scope}/${fileName}`,
		bodyHtml,
	});

	const browser = findPdfBrowser();
	if (!browser) return { ok: false, error: "NO_BROWSER", fallbackHtml: html };

	const tempDir = mkdtempSync(join(tmpdir(), "thinkrail-report-pdf-"));
	const tempHtml = join(tempDir, "report.html");
	const tempPdf = join(tempDir, fileName);
	try {
		writeFileSync(tempHtml, html, "utf8");
		const htmlUrl = pathToFileURL(tempHtml).toString();
		const ok =
			(await runHeadlessPdf(browser.path, htmlUrl, tempPdf, "--headless=new")) ||
			(await runHeadlessPdf(browser.path, htmlUrl, tempPdf, "--headless"));
		if (!ok) return { ok: false, error: "RENDER_FAILED", fallbackHtml: html };

		const pdfBytes = readFileSync(tempPdf);
		let savedPath: string | undefined;
		let savedAbs: string | undefined;
		if (input.worktreeRoot && input.outputRelativePath?.trim()) {
			const root = resolve(input.worktreeRoot);
			const targetAbs = resolve(root, input.outputRelativePath.trim());
			if (!targetAbs.startsWith(`${root}/`)) {
				return { ok: false, error: "INVALID_PATH" };
			}
			mkdirSync(dirname(targetAbs), { recursive: true });
			writeFileSync(targetAbs, pdfBytes);
			savedAbs = targetAbs;
			savedPath = input.outputRelativePath.trim();
		}

		return {
			ok: true,
			fileName,
			...(savedPath ? { path: savedPath } : {}),
			...(savedAbs ? { absolutePath: savedAbs } : {}),
			dataBase64: pdfBytes.toString("base64"),
			engine: browser.label,
		};
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
}
