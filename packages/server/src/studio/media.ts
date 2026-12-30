import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import {
	type HttpRequestVisualInput,
	type MediaAnnotationOp,
	STUDIO_MEDIA_ROUTE_PREFIX,
	type StudioMediaAsset,
	type StudioMediaSource,
	type StudioScope,
} from "@thinkrail/contracts";
import { getHttpHistory } from "../httpRequests";
import {
	assertSafeStudioId,
	ensureStudioBucketDir,
	normalizeTags,
	readJsonFile,
	resolveOwnerId,
	resolveStudioMediaFileByUrl,
	sanitizeSlug,
	studioBucketDir,
	studioMediaUrl,
	writeJsonFile,
} from "./paths";

interface MediaIndexFile {
	version: 1;
	items: StudioMediaAsset[];
}

const DEFAULT_REDACT_HEADERS = new Set([
	"authorization",
	"proxy-authorization",
	"cookie",
	"set-cookie",
	"x-api-key",
	"api-key",
	"x-auth-token",
	"x-access-token",
]);

function indexPath(scope: StudioScope, ownerId: string): string {
	return join(studioBucketDir(scope, ownerId, "media"), "index.json");
}

function readIndex(scope: StudioScope, ownerId: string): MediaIndexFile {
	return readJsonFile<MediaIndexFile>(indexPath(scope, ownerId), { version: 1, items: [] });
}

function writeIndex(scope: StudioScope, ownerId: string, data: MediaIndexFile): void {
	ensureStudioBucketDir(scope, ownerId, "media");
	writeJsonFile(indexPath(scope, ownerId), data);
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

export function probeImageDimensions(
	bytes: Buffer,
	mimeType: "image/png" | "image/jpeg" | "image/svg+xml",
): { width: number; height: number } {
	if (mimeType === "image/png" && bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
		const width = bytes.readUInt32BE(16);
		const height = bytes.readUInt32BE(20);
		if (width > 0 && height > 0) return { width, height };
	}
	if (mimeType === "image/jpeg" && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
		let offset = 2;
		while (offset + 9 < bytes.length) {
			if (bytes[offset] !== 0xff) {
				offset += 1;
				continue;
			}
			const marker = bytes[offset + 1] ?? 0;
			const length = bytes.readUInt16BE(offset + 2);
			if (
				(marker >= 0xc0 && marker <= 0xc3) ||
				(marker >= 0xc5 && marker <= 0xc7) ||
				(marker >= 0xc9 && marker <= 0xcb) ||
				(marker >= 0xcd && marker <= 0xcf)
			) {
				const height = bytes.readUInt16BE(offset + 5);
				const width = bytes.readUInt16BE(offset + 7);
				if (width > 0 && height > 0) return { width, height };
				break;
			}
			if (length < 2) break;
			offset += 2 + length;
		}
	}
	if (mimeType === "image/svg+xml") {
		const head = bytes.subarray(0, 1024).toString("utf8");
		const w = Number(head.match(/\bwidth=["'](\d+(?:\.\d+)?)/)?.[1] ?? 0);
		const h = Number(head.match(/\bheight=["'](\d+(?:\.\d+)?)/)?.[1] ?? 0);
		if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
	}
	return { width: 1280, height: 720 };
}

function extensionForMime(mimeType: "image/png" | "image/jpeg" | "image/svg+xml"): string {
	if (mimeType === "image/jpeg") return "jpg";
	if (mimeType === "image/svg+xml") return "svg";
	return "png";
}

function decodeBase64(data: string): Buffer {
	const raw = data.startsWith("data:") ? (data.split(",", 2)[1] ?? "") : data;
	return Buffer.from(raw, "base64");
}

export function listStudioMedia(input: {
	projectId: string;
	workspaceId?: string;
	scope?: StudioScope | "all";
	search?: string;
	source?: StudioMediaSource;
}): StudioMediaAsset[] {
	const all: StudioMediaAsset[] = [];
	for (const bucket of collectBuckets(input.projectId, input.workspaceId, input.scope ?? "all")) {
		const idx = readIndex(bucket.scope, bucket.ownerId);
		all.push(...idx.items);
	}
	const search = input.search?.trim().toLowerCase() ?? "";
	return all
		.filter((item) => (!input.source ? true : item.source === input.source))
		.filter((item) => {
			if (!search) return true;
			const text =
				`${item.title} ${item.notes ?? ""} ${item.tags.join(" ")} ${item.source}`.toLowerCase();
			return text.includes(search);
		})
		.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getStudioMedia(
	id: string,
	projectId: string,
	workspaceId?: string,
): StudioMediaAsset | null {
	assertSafeStudioId(id, "mediaId");
	for (const bucket of collectBuckets(projectId, workspaceId, "all")) {
		const idx = readIndex(bucket.scope, bucket.ownerId);
		const found = idx.items.find((item) => item.id === id);
		if (found) return found;
	}
	return null;
}

export function saveStudioMedia(input: {
	projectId: string;
	workspaceId?: string;
	scope: StudioScope;
	title: string;
	source: StudioMediaSource;
	mimeType: "image/png" | "image/jpeg" | "image/svg+xml";
	dataBase64: string;
	width?: number;
	height?: number;
	tags?: string[];
	notes?: string;
}): StudioMediaAsset {
	const ownerId = resolveOwnerId(input.scope, input.projectId, input.workspaceId);
	const bytes = decodeBase64(input.dataBase64);
	if (bytes.byteLength === 0 || bytes.byteLength > 20 * 1024 * 1024) {
		throw new Error("Media payload is empty or exceeds 20 MB limit");
	}
	const probed = probeImageDimensions(bytes, input.mimeType);
	const width = input.width && input.width > 0 ? Math.round(input.width) : probed.width;
	const height = input.height && input.height > 0 ? Math.round(input.height) : probed.height;
	const id = `med_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
	const ext = extensionForMime(input.mimeType);
	const slug = sanitizeSlug(input.title, "capture").slice(0, 32);
	const fileName = `${slug}-${id}.${ext}`;
	const dir = ensureStudioBucketDir(input.scope, ownerId, "media");
	const absolutePath = join(dir, fileName);
	writeFileSync(absolutePath, bytes, { mode: 0o600 });

	const now = Date.now();
	const asset: StudioMediaAsset = {
		id,
		scope: input.scope,
		projectId: input.projectId,
		...(input.scope === "workspace" && input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		title: input.title.trim().slice(0, 160) || "Capture",
		source: input.source,
		mimeType: input.mimeType,
		fileName,
		width,
		height,
		bytes: bytes.byteLength,
		url: studioMediaUrl(input.scope, ownerId, fileName),
		absolutePath,
		tags: normalizeTags(input.tags),
		...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 1000) } : {}),
		createdAt: now,
		updatedAt: now,
	};

	const idx = readIndex(input.scope, ownerId);
	idx.items.unshift(asset);
	writeIndex(input.scope, ownerId, idx);
	return asset;
}

export function deleteStudioMedia(id: string, projectId: string, workspaceId?: string): boolean {
	assertSafeStudioId(id, "mediaId");
	for (const bucket of collectBuckets(projectId, workspaceId, "all")) {
		const idx = readIndex(bucket.scope, bucket.ownerId);
		const target = idx.items.find((item) => item.id === id);
		if (!target) continue;
		rmSync(target.absolutePath, { force: true });
		idx.items = idx.items.filter((item) => item.id !== id);
		writeIndex(bucket.scope, bucket.ownerId, idx);
		return true;
	}
	return false;
}

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function clamp01(v: number): number {
	return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

function sanitizeColor(color: string | undefined, fallback: string): string {
	if (!color) return fallback;
	const trimmed = color.trim();
	if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
	return fallback;
}

export function rasterizeSvgToPng(svg: string, width?: number): Buffer {
	const resvg = new Resvg(svg, {
		...(width && width > 0 ? { fitTo: { mode: "width", value: Math.round(width) } } : {}),
		font: {
			loadSystemFonts: true,
			defaultFontFamily: "Helvetica",
		},
	});
	const pngData = resvg.render();
	return Buffer.from(pngData.asPng());
}

/**
 * Applies crop, redaction (solid/pixelate/blur), highlights (rect/ellipse), arrows,
 * freehand strokes, and text labels onto a raster image and persists the resulting PNG.
 */
export function annotateStudioImage(input: {
	projectId: string;
	workspaceId?: string;
	scope: StudioScope;
	mediaId?: string;
	dataBase64?: string;
	mimeType?: "image/png" | "image/jpeg";
	title?: string;
	tags?: string[];
	notes?: string;
	operations: readonly MediaAnnotationOp[];
}): StudioMediaAsset {
	let srcBytes: Buffer;
	let srcMime: "image/png" | "image/jpeg";
	let srcWidth: number;
	let srcHeight: number;
	let baseTitle = input.title?.trim() || "Annotated capture";

	if (input.mediaId) {
		const existing = getStudioMedia(input.mediaId, input.projectId, input.workspaceId);
		if (!existing || !existsSync(existing.absolutePath)) {
			throw new Error(`Media asset not found: ${input.mediaId}`);
		}
		if (existing.mimeType === "image/svg+xml") {
			srcBytes = rasterizeSvgToPng(readFileSync(existing.absolutePath, "utf8"), existing.width);
			srcMime = "image/png";
		} else {
			srcBytes = readFileSync(existing.absolutePath);
			srcMime = existing.mimeType;
		}
		const probed = probeImageDimensions(srcBytes, srcMime);
		srcWidth = probed.width;
		srcHeight = probed.height;
		if (!input.title?.trim()) baseTitle = `${existing.title} (annotated)`;
	} else if (input.dataBase64) {
		srcBytes = decodeBase64(input.dataBase64);
		srcMime = input.mimeType ?? "image/png";
		const probed = probeImageDimensions(srcBytes, srcMime);
		srcWidth = probed.width;
		srcHeight = probed.height;
	} else {
		throw new Error("Either mediaId or dataBase64 is required");
	}

	// Determine effective crop (applied last or first on full image space)
	const cropOp = input.operations.find(
		(op): op is Extract<MediaAnnotationOp, { kind: "crop" }> => op.kind === "crop",
	);
	const cropX = cropOp ? Math.round(clamp01(cropOp.x) * srcWidth) : 0;
	const cropY = cropOp ? Math.round(clamp01(cropOp.y) * srcHeight) : 0;
	const cropW = cropOp ? Math.max(16, Math.round(clamp01(cropOp.width) * srcWidth)) : srcWidth;
	const cropH = cropOp ? Math.max(16, Math.round(clamp01(cropOp.height) * srcHeight)) : srcHeight;
	const clampedW = Math.min(cropW, Math.max(16, srcWidth - cropX));
	const clampedH = Math.min(cropH, Math.max(16, srcHeight - cropY));

	const dataUri = `data:${srcMime};base64,${srcBytes.toString("base64")}`;
	const minDim = Math.min(clampedW, clampedH);
	const defaultStroke = Math.max(3, Math.round(minDim * 0.005));
	const defs: string[] = [];
	const layers: string[] = [];
	let badgeCount = 0;

	input.operations.forEach((op, idx) => {
		if (op.kind === "crop") return;

		if (op.kind === "redact") {
			const rx = Math.round(clamp01(op.x) * srcWidth);
			const ry = Math.round(clamp01(op.y) * srcHeight);
			const rw = Math.max(8, Math.round(clamp01(op.width) * srcWidth));
			const rh = Math.max(8, Math.round(clamp01(op.height) * srcHeight));
			const style = op.style ?? "pixelate";
			const fillColor = sanitizeColor(op.color, "#0F172A");

			if (style === "pixelate" || style === "blur") {
				const tile = Math.max(10, Math.round(Math.min(rw, rh) / 4));
				const patternId = `px-${idx}`;
				defs.push(
					`<pattern id="${patternId}" width="${tile * 2}" height="${tile * 2}" patternUnits="userSpaceOnUse">` +
						`<rect width="${tile * 2}" height="${tile * 2}" fill="#1E293B"/>` +
						`<rect x="0" y="0" width="${tile}" height="${tile}" fill="#334155"/>` +
						`<rect x="${tile}" y="${tile}" width="${tile}" height="${tile}" fill="#475569"/>` +
						`<rect x="${tile}" y="0" width="${tile}" height="${tile}" fill="#0F172A"/>` +
						`</pattern>`,
				);
				layers.push(
					`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="4" fill="url(#${patternId})" stroke="#0F172A" stroke-width="1"/>`,
				);
			} else {
				layers.push(
					`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="4" fill="${fillColor}"/>`,
				);
			}

			if (op.label?.trim()) {
				const fontSize = Math.max(11, Math.min(20, Math.round(rh * 0.45)));
				layers.push(
					`<text x="${rx + rw / 2}" y="${ry + rh / 2 + fontSize * 0.35}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC">${escapeXml(op.label.trim())}</text>`,
				);
			}
			return;
		}

		if (op.kind === "rect") {
			badgeCount += 1;
			const rx = Math.round(clamp01(op.x) * srcWidth);
			const ry = Math.round(clamp01(op.y) * srcHeight);
			const rw = Math.max(8, Math.round(clamp01(op.width) * srcWidth));
			const rh = Math.max(8, Math.round(clamp01(op.height) * srcHeight));
			const color = sanitizeColor(op.color, "#DC2626");
			const sw = op.strokeWidth ?? defaultStroke;
			layers.push(
				`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="4" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="${sw}"/>`,
			);
			const badgeText = op.badge?.trim() || String(badgeCount);
			const r = Math.max(13, Math.round(minDim * 0.022));
			const bx = Math.max(cropX + r, Math.min(cropX + clampedW - r, rx));
			const by = Math.max(cropY + r, Math.min(cropY + clampedH - r, ry));
			layers.push(
				`<circle cx="${bx}" cy="${by}" r="${r}" fill="${color}"/>` +
					`<text x="${bx}" y="${by + Math.round(r * 0.36)}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${Math.round(r * 1.1)}" font-weight="700" fill="#FFFFFF">${escapeXml(badgeText)}</text>`,
			);
			return;
		}

		if (op.kind === "ellipse") {
			const rx = Math.round(clamp01(op.x) * srcWidth);
			const ry = Math.round(clamp01(op.y) * srcHeight);
			const rw = Math.max(8, Math.round(clamp01(op.width) * srcWidth));
			const rh = Math.max(8, Math.round(clamp01(op.height) * srcHeight));
			const color = sanitizeColor(op.color, "#DC2626");
			const sw = op.strokeWidth ?? defaultStroke;
			layers.push(
				`<ellipse cx="${rx + rw / 2}" cy="${ry + rh / 2}" rx="${rw / 2}" ry="${rh / 2}" fill="${color}" fill-opacity="0.10" stroke="${color}" stroke-width="${sw}"/>`,
			);
			return;
		}

		if (op.kind === "arrow") {
			const x1 = Math.round(clamp01(op.x1) * srcWidth);
			const y1 = Math.round(clamp01(op.y1) * srcHeight);
			const x2 = Math.round(clamp01(op.x2) * srcWidth);
			const y2 = Math.round(clamp01(op.y2) * srcHeight);
			const color = sanitizeColor(op.color, "#DC2626");
			const sw = op.strokeWidth ?? defaultStroke;
			const angle = Math.atan2(y2 - y1, x2 - x1);
			const headLen = Math.max(14, sw * 4.5);
			const hx1 = x2 - headLen * Math.cos(angle - Math.PI / 6);
			const hy1 = y2 - headLen * Math.sin(angle - Math.PI / 6);
			const hx2 = x2 - headLen * Math.cos(angle + Math.PI / 6);
			const hy2 = y2 - headLen * Math.sin(angle + Math.PI / 6);
			layers.push(
				`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"/>` +
					`<polygon points="${x2},${y2} ${Math.round(hx1)},${Math.round(hy1)} ${Math.round(hx2)},${Math.round(hy2)}" fill="${color}"/>`,
			);
			if (op.label?.trim()) {
				const fs = Math.max(14, Math.round(minDim * 0.022));
				const padX = 8;
				const labelW = Math.max(40, op.label.trim().length * fs * 0.62 + padX * 2);
				const labelH = fs + 12;
				layers.push(
					`<rect x="${x1 - 4}" y="${y1 - labelH - 4}" width="${Math.round(labelW)}" height="${labelH}" rx="6" fill="${color}"/>` +
						`<text x="${x1 - 4 + padX}" y="${y1 - 10}" font-family="Helvetica, Arial, sans-serif" font-size="${fs}" font-weight="700" fill="#FFFFFF">${escapeXml(op.label.trim())}</text>`,
				);
			}
			return;
		}

		if (op.kind === "freehand" && op.points.length >= 2) {
			const color = sanitizeColor(op.color, "#DC2626");
			const sw = op.strokeWidth ?? defaultStroke;
			const pts = op.points
				.map(
					(pt) =>
						`${Math.round(clamp01(pt.x) * srcWidth)},${Math.round(clamp01(pt.y) * srcHeight)}`,
				)
				.join(" ");
			layers.push(
				`<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`,
			);
			return;
		}

		if (op.kind === "text" && op.text.trim()) {
			const tx = Math.round(clamp01(op.x) * srcWidth);
			const ty = Math.round(clamp01(op.y) * srcHeight);
			const color = sanitizeColor(op.color, "#FFFFFF");
			const bg = sanitizeColor(op.backgroundColor, "#0F172A");
			const fs = op.fontSize ?? Math.max(14, Math.round(minDim * 0.024));
			const label = op.text.trim();
			const padX = 10;
			const w = Math.max(48, Math.round(label.length * fs * 0.6 + padX * 2));
			const h = Math.round(fs * 1.65);
			layers.push(
				`<rect x="${tx}" y="${ty}" width="${w}" height="${h}" rx="6" fill="${bg}" fill-opacity="0.92"/>` +
					`<text x="${tx + padX}" y="${ty + Math.round(h * 0.68)}" font-family="Helvetica, Arial, sans-serif" font-size="${fs}" font-weight="600" fill="${color}">${escapeXml(label)}</text>`,
			);
		}
	});

	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" width="${clampedW}" height="${clampedH}" viewBox="${cropX} ${cropY} ${clampedW} ${clampedH}">` +
		(defs.length > 0 ? `<defs>${defs.join("")}</defs>` : "") +
		`<image href="${dataUri}" x="0" y="0" width="${srcWidth}" height="${srcHeight}" preserveAspectRatio="none"/>` +
		layers.join("") +
		`</svg>`;

	const outPng = rasterizeSvgToPng(svg, clampedW);
	return saveStudioMedia({
		projectId: input.projectId,
		...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		scope: input.scope,
		title: baseTitle,
		source: "annotated",
		mimeType: "image/png",
		dataBase64: outPng.toString("base64"),
		width: clampedW,
		height: clampedH,
		...(input.tags ? { tags: input.tags } : {}),
		...(input.notes ? { notes: input.notes } : {}),
	});
}

function redactTextPatterns(text: string, patterns: readonly string[]): string {
	let result = text;
	for (const raw of patterns) {
		if (!raw.trim()) continue;
		try {
			const re = new RegExp(raw, "gi");
			result = result.replace(re, "••••••••");
		} catch {
			result = result.split(raw).join("••••••••");
		}
	}
	return result;
}

function prettySnippet(raw: string | undefined, maxLines: number, maxCols: number): string[] {
	if (!raw?.trim()) return ["(empty)"];
	let formatted = raw.trim();
	try {
		formatted = JSON.stringify(JSON.parse(formatted), null, 2);
	} catch {}
	const lines: string[] = [];
	for (const line of formatted.split(/\r?\n/)) {
		if (lines.length >= maxLines) {
			lines.push("… (truncated)");
			break;
		}
		lines.push(line.length > maxCols ? `${line.slice(0, maxCols - 1)}…` : line);
	}
	return lines;
}

/**
 * Renders an HTTP Request + Response summary card as a clean, redacted PNG asset suitable
 * for embedding in chat, Markdown/PDF reports, and Presentations.
 */
export function captureHttpRequestVisual(input: HttpRequestVisualInput): StudioMediaAsset {
	let method = input.method?.toUpperCase() || "GET";
	let url = input.url || "";
	let status = input.status;
	let statusText = input.statusText || "";
	let durationMs = input.durationMs;
	let reqHeaders: Record<string, string> = { ...(input.requestHeaders ?? {}) };
	let reqBody = input.requestBody;
	let resHeaders: Record<string, string> = { ...(input.responseHeaders ?? {}) };
	let resBody = input.responseBody;

	if (input.historyId && input.workspaceId) {
		const entry = getHttpHistory(input.workspaceId, input.historyId);
		if (entry) {
			method = entry.method.toUpperCase();
			url = entry.url;
			status = entry.status;
			statusText = entry.statusText ?? "";
			durationMs = entry.durationMs;
			reqHeaders = { ...(entry.requestHeaders ?? {}) };
			reqBody = entry.requestBody;
			resHeaders = { ...(entry.responseHeaders ?? {}) };
			resBody = entry.responseBody;
		}
	}

	const redactHeaderSet = new Set([
		...DEFAULT_REDACT_HEADERS,
		...(input.redactHeaders ?? []).map((h) => h.toLowerCase().trim()),
	]);
	const patterns = input.redactPatterns ?? [];

	const sanitizeHeaders = (headers: Record<string, string>): Array<[string, string]> =>
		Object.entries(headers)
			.slice(0, 8)
			.map(([k, v]) => [
				k,
				redactHeaderSet.has(k.toLowerCase())
					? "•••••••• (REDACTED)"
					: redactTextPatterns(v, patterns),
			]);

	const safeReqHeaders = sanitizeHeaders(reqHeaders);
	const safeResHeaders = sanitizeHeaders(resHeaders);
	const safeReqBody = prettySnippet(
		reqBody ? redactTextPatterns(reqBody, patterns) : undefined,
		10,
		62,
	);
	const safeResBody = prettySnippet(
		resBody ? redactTextPatterns(resBody, patterns) : undefined,
		14,
		62,
	);
	const safeUrl = redactTextPatterns(url || "https://api.example.com/endpoint", patterns);

	const dark = input.theme === "dark";
	const bg = dark ? "#0F172A" : "#FFFFFF";
	const surface = dark ? "#1E293B" : "#F8FAFC";
	const border = dark ? "#334155" : "#E2E8F0";
	const fg = dark ? "#F8FAFC" : "#0F172A";
	const muted = dark ? "#94A3B8" : "#475569";

	const methodColor =
		method === "GET"
			? "#2563EB"
			: method === "POST"
				? "#16A34A"
				: method === "PUT" || method === "PATCH"
					? "#D97706"
					: "#DC2626";
	const statusColor =
		status === undefined
			? "#64748B"
			: status < 300
				? "#16A34A"
				: status < 400
					? "#D97706"
					: "#DC2626";

	const width = 1120;
	const height = 640;
	const headerLines = (pairs: Array<[string, string]>, x: number, startY: number): string => {
		if (pairs.length === 0) {
			return `<text x="${x}" y="${startY}" font-family="Menlo, Monaco, monospace" font-size="12" fill="${muted}">(no headers)</text>`;
		}
		return pairs
			.map(([k, v], i) => {
				const line = `${k}: ${v}`;
				const clipped = line.length > 58 ? `${line.slice(0, 57)}…` : line;
				return `<text x="${x}" y="${startY + i * 19}" font-family="Menlo, Monaco, monospace" font-size="12" fill="${fg}">${escapeXml(clipped)}</text>`;
			})
			.join("");
	};

	const codeLines = (lines: string[], x: number, startY: number): string =>
		lines
			.map(
				(line, i) =>
					`<text x="${x}" y="${startY + i * 18}" font-family="Menlo, Monaco, monospace" font-size="12" fill="${fg}">${escapeXml(line)}</text>`,
			)
			.join("");

	const displayUrl = safeUrl.length > 82 ? `${safeUrl.slice(0, 81)}…` : safeUrl;
	const statusLabel =
		status !== undefined ? `${status}${statusText ? ` ${statusText}` : ""}` : "PENDING";
	const latencyLabel = durationMs !== undefined ? `${Math.round(durationMs)} ms` : "";

	const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="16" fill="${bg}" stroke="${border}" stroke-width="2"/>
  <rect x="24" y="24" width="${width - 48}" height="64" rx="12" fill="${surface}" stroke="${border}" stroke-width="1"/>
  <rect x="40" y="40" width="84" height="32" rx="8" fill="${methodColor}"/>
  <text x="82" y="61" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="14" font-weight="700" fill="#FFFFFF">${escapeXml(method)}</text>
  <text x="140" y="61" font-family="Menlo, Monaco, monospace" font-size="15" font-weight="600" fill="${fg}">${escapeXml(displayUrl)}</text>
  <rect x="${width - 230}" y="40" width="110" height="32" rx="8" fill="${statusColor}"/>
  <text x="${width - 175}" y="61" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="13" font-weight="700" fill="#FFFFFF">${escapeXml(statusLabel.slice(0, 14))}</text>
  ${latencyLabel ? `<text x="${width - 104}" y="61" font-family="Helvetica, Arial, sans-serif" font-size="13" font-weight="600" fill="${muted}">${escapeXml(latencyLabel)}</text>` : ""}

  <rect x="24" y="108" width="524" height="504" rx="12" fill="${surface}" stroke="${border}" stroke-width="1"/>
  <text x="44" y="138" font-family="Helvetica, Arial, sans-serif" font-size="14" font-weight="700" fill="${muted}">REQUEST</text>
  <text x="44" y="164" font-family="Helvetica, Arial, sans-serif" font-size="12" font-weight="700" fill="${muted}">Headers</text>
  ${headerLines(safeReqHeaders, 44, 188)}
  <line x1="44" y1="354" x2="528" y2="354" stroke="${border}" stroke-width="1"/>
  <text x="44" y="378" font-family="Helvetica, Arial, sans-serif" font-size="12" font-weight="700" fill="${muted}">Body</text>
  ${codeLines(safeReqBody, 44, 402)}

  <rect x="572" y="108" width="524" height="504" rx="12" fill="${surface}" stroke="${border}" stroke-width="1"/>
  <text x="592" y="138" font-family="Helvetica, Arial, sans-serif" font-size="14" font-weight="700" fill="${muted}">RESPONSE</text>
  <text x="592" y="164" font-family="Helvetica, Arial, sans-serif" font-size="12" font-weight="700" fill="${muted}">Headers</text>
  ${headerLines(safeResHeaders, 592, 188)}
  <line x1="592" y1="354" x2="1076" y2="354" stroke="${border}" stroke-width="1"/>
  <text x="592" y="378" font-family="Helvetica, Arial, sans-serif" font-size="12" font-weight="700" fill="${muted}">Body</text>
  ${codeLines(safeResBody, 592, 402)}
</svg>`.trim();

	const png = rasterizeSvgToPng(svg, width);
	const title = input.title?.trim() || `HTTP ${method} ${status ?? ""}`.trim();
	return saveStudioMedia({
		projectId: input.projectId,
		...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
		scope: input.scope,
		title,
		source: "http-request",
		mimeType: "image/png",
		dataBase64: png.toString("base64"),
		width,
		height,
		tags: [...(input.tags ?? []), "http"],
		notes: `${method} ${safeUrl} (${statusLabel})`,
	});
}

export function serveStudioMedia(req: Request): Response | null {
	const url = new URL(req.url);
	if (!url.pathname.startsWith(STUDIO_MEDIA_ROUTE_PREFIX)) return null;
	if (req.method !== "GET" && req.method !== "HEAD") {
		return new Response("Method Not Allowed", { status: 405 });
	}
	const file = resolveStudioMediaFileByUrl(url.pathname);
	if (!file) return new Response("Not Found", { status: 404 });
	const ext = extname(file).toLowerCase();
	const contentType =
		ext === ".jpg" || ext === ".jpeg"
			? "image/jpeg"
			: ext === ".svg"
				? "image/svg+xml; charset=utf-8"
				: "image/png";
	const bytes = readFileSync(file);
	return new Response(req.method === "HEAD" ? null : bytes, {
		status: 200,
		headers: {
			"Content-Type": contentType,
			"Cache-Control": "private, max-age=3600",
			"X-Content-Type-Options": "nosniff",
		},
	});
}
