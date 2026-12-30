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
	type CanvasDrawCommand,
	type PresentationDeck,
	type PresentationExportResult,
	type PresentationTheme,
	SLIDE_CANVAS_HEIGHT,
	SLIDE_CANVAS_WIDTH,
	type SlideCanvasElement,
	type SlideChartElement,
	type SlideData,
	type SlideElement,
} from "@thinkrail/contracts";
import PptxGenJS from "pptxgenjs";
import { findPdfBrowser } from "../fs";
import { rasterizeSvgToPng } from "./media";
import { resolveStudioMediaFileByUrl, sanitizeSlug } from "./paths";
import { getPresentation } from "./presentations";

const PDF_TIMEOUT_MS = 30_000;
const PPTX_SCALE = 128; // 1280px = 10in, 720px = 5.625in (LAYOUT_16x9)

function cleanHex(color: string | undefined, fallback: string): string {
	const raw = (color ?? fallback).trim().replace(/^#/, "");
	if (/^[0-9a-fA-F]{6}$/.test(raw)) return raw.toUpperCase();
	if (/^[0-9a-fA-F]{3}$/.test(raw)) {
		return raw
			.split("")
			.map((c) => `${c}${c}`)
			.join("")
			.toUpperCase();
	}
	return fallback.replace(/^#/, "").toUpperCase();
}

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function resolveImageToDataUri(src: string): string | null {
	if (!src) return null;
	if (src.startsWith("data:image/")) return src;
	const local = resolveStudioMediaFileByUrl(src);
	if (local && existsSync(local)) {
		const ext = extname(local).toLowerCase();
		const mime =
			ext === ".jpg" || ext === ".jpeg"
				? "image/jpeg"
				: ext === ".svg"
					? "image/svg+xml"
					: "image/png";
		return `data:${mime};base64,${readFileSync(local).toString("base64")}`;
	}
	return null;
}

export function canvasCommandsToSvg(
	commands: readonly CanvasDrawCommand[],
	width: number,
	height: number,
	backgroundColor?: string,
): string {
	const parts: string[] = [];
	if (backgroundColor) {
		parts.push(
			`<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXml(backgroundColor)}"/>`,
		);
	}
	for (const cmd of commands) {
		switch (cmd.op) {
			case "grid": {
				const step = Math.max(8, cmd.step || 32);
				const stroke = escapeXml(cmd.stroke || "#CBD5E1");
				for (let x = step; x < width; x += step) {
					parts.push(
						`<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="${stroke}" stroke-opacity="0.35" stroke-width="1"/>`,
					);
				}
				for (let y = step; y < height; y += step) {
					parts.push(
						`<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="${stroke}" stroke-opacity="0.35" stroke-width="1"/>`,
					);
				}
				break;
			}
			case "rect": {
				const fill = cmd.fill ? escapeXml(cmd.fill) : "none";
				const stroke = cmd.stroke ? escapeXml(cmd.stroke) : "none";
				parts.push(
					`<rect x="${cmd.x}" y="${cmd.y}" width="${cmd.w}" height="${cmd.h}" rx="${cmd.radius ?? 0}" fill="${fill}" stroke="${stroke}" stroke-width="${cmd.lineWidth ?? 2}"/>`,
				);
				break;
			}
			case "circle": {
				const fill = cmd.fill ? escapeXml(cmd.fill) : "none";
				const stroke = cmd.stroke ? escapeXml(cmd.stroke) : "none";
				parts.push(
					`<circle cx="${cmd.cx}" cy="${cmd.cy}" r="${cmd.r}" fill="${fill}" stroke="${stroke}" stroke-width="${cmd.lineWidth ?? 2}"/>`,
				);
				break;
			}
			case "line": {
				const stroke = escapeXml(cmd.stroke || "#38BDF8");
				const dash = cmd.dashed ? ' stroke-dasharray="6 4"' : "";
				parts.push(
					`<line x1="${cmd.x1}" y1="${cmd.y1}" x2="${cmd.x2}" y2="${cmd.y2}" stroke="${stroke}" stroke-width="${cmd.lineWidth ?? 2}"${dash}/>`,
				);
				break;
			}
			case "arrow": {
				const stroke = escapeXml(cmd.stroke || "#38BDF8");
				const lw = cmd.lineWidth ?? 2.5;
				const angle = Math.atan2(cmd.y2 - cmd.y1, cmd.x2 - cmd.x1);
				const len = Math.max(10, lw * 4);
				const hx1 = cmd.x2 - len * Math.cos(angle - Math.PI / 6);
				const hy1 = cmd.y2 - len * Math.sin(angle - Math.PI / 6);
				const hx2 = cmd.x2 - len * Math.cos(angle + Math.PI / 6);
				const hy2 = cmd.y2 - len * Math.sin(angle + Math.PI / 6);
				parts.push(
					`<line x1="${cmd.x1}" y1="${cmd.y1}" x2="${cmd.x2}" y2="${cmd.y2}" stroke="${stroke}" stroke-width="${lw}"/>` +
						`<polygon points="${cmd.x2},${cmd.y2} ${Math.round(hx1)},${Math.round(hy1)} ${Math.round(hx2)},${Math.round(hy2)}" fill="${stroke}"/>`,
				);
				break;
			}
			case "polygon": {
				const pts = cmd.points.map((p) => `${p.x},${p.y}`).join(" ");
				const fill = cmd.fill ? escapeXml(cmd.fill) : "none";
				const stroke = cmd.stroke ? escapeXml(cmd.stroke) : "none";
				parts.push(
					`<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${cmd.lineWidth ?? 2}"/>`,
				);
				break;
			}
			case "text": {
				const anchor = cmd.align === "center" ? "middle" : cmd.align === "right" ? "end" : "start";
				parts.push(
					`<text x="${cmd.x}" y="${cmd.y}" text-anchor="${anchor}" font-family="Helvetica, Arial, sans-serif" font-size="${cmd.fontSize ?? 16}" font-weight="${cmd.fontWeight ?? 600}" fill="${escapeXml(cmd.color || "#0F172A")}">${escapeXml(cmd.text)}</text>`,
				);
				break;
			}
		}
	}
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join("")}</svg>`;
}

export function chartElementToSvg(el: SlideChartElement, theme: PresentationTheme): string {
	const w = Math.max(200, Math.round(el.width));
	const h = Math.max(160, Math.round(el.height));
	const palette = [theme.primary, theme.secondary, theme.accent, "#16A34A", "#7C3AED", "#EA580C"];
	const fg = el.textColor || theme.text;
	const muted = theme.mutedText;
	const parts: string[] = [];

	if (el.backgroundColor) {
		parts.push(
			`<rect x="0" y="0" width="${w}" height="${h}" rx="12" fill="${escapeXml(el.backgroundColor)}"/>`,
		);
	}
	const titleOffset = el.title ? 34 : 12;
	if (el.title) {
		parts.push(
			`<text x="16" y="26" font-family="Helvetica, Arial, sans-serif" font-size="16" font-weight="700" fill="${escapeXml(fg)}">${escapeXml(el.title)}</text>`,
		);
	}

	if (el.chartType === "kpi") {
		const firstSeries = el.series[0];
		const count = Math.max(1, el.labels.length);
		const gap = 14;
		const cardW = (w - 32 - gap * (count - 1)) / count;
		const cardH = h - titleOffset - 24;
		el.labels.forEach((label, i) => {
			const x = 16 + i * (cardW + gap);
			const val = firstSeries?.values[i] ?? 0;
			const color = palette[i % palette.length] ?? theme.primary;
			parts.push(
				`<rect x="${x}" y="${titleOffset}" width="${cardW}" height="${cardH}" rx="12" fill="${escapeXml(theme.surface)}" stroke="${escapeXml(theme.border)}" stroke-width="1"/>` +
					`<text x="${x + 18}" y="${titleOffset + cardH * 0.52}" font-family="Helvetica, Arial, sans-serif" font-size="${Math.min(44, Math.max(24, Math.round(cardW * 0.22)))}" font-weight="800" fill="${escapeXml(color)}">${escapeXml(`${val}${el.unit ?? ""}`)}</text>` +
					`<text x="${x + 18}" y="${titleOffset + cardH * 0.8}" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="${escapeXml(muted)}">${escapeXml(label)}</text>`,
			);
		});
		return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`;
	}

	if (el.chartType === "pie" || el.chartType === "donut") {
		const values = el.series[0]?.values ?? [];
		const total = values.reduce((acc, v) => acc + Math.max(0, v), 0) || 1;
		const cx = w * 0.36;
		const cy = titleOffset + (h - titleOffset) / 2;
		const r = Math.min(w * 0.28, (h - titleOffset) * 0.42);
		let angle = -Math.PI / 2;
		values.forEach((v, i) => {
			const slice = (Math.max(0, v) / total) * Math.PI * 2;
			const x1 = cx + r * Math.cos(angle);
			const y1 = cy + r * Math.sin(angle);
			const x2 = cx + r * Math.cos(angle + slice);
			const y2 = cy + r * Math.sin(angle + slice);
			const large = slice > Math.PI ? 1 : 0;
			const color =
				el.series[0]?.color && values.length === 1
					? el.series[0].color
					: (palette[i % palette.length] ?? theme.primary);
			parts.push(
				`<path d="M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z" fill="${escapeXml(color)}"/>`,
			);
			angle += slice;
		});
		if (el.chartType === "donut") {
			parts.push(
				`<circle cx="${cx}" cy="${cy}" r="${r * 0.54}" fill="${escapeXml(el.backgroundColor || theme.background)}"/>`,
			);
		}
		el.labels.forEach((label, i) => {
			const ly = titleOffset + 24 + i * 24;
			const color = palette[i % palette.length] ?? theme.primary;
			const val = values[i] ?? 0;
			parts.push(
				`<rect x="${Math.round(w * 0.68)}" y="${ly - 11}" width="12" height="12" rx="3" fill="${escapeXml(color)}"/>` +
					`<text x="${Math.round(w * 0.68) + 20}" y="${ly}" font-family="Helvetica, Arial, sans-serif" font-size="13" fill="${escapeXml(fg)}">${escapeXml(`${label}: ${val}${el.unit ?? ""}`)}</text>`,
			);
		});
		return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`;
	}

	// Bar / Line / Area chart
	const padL = 48;
	const padR = 20;
	const padB = 38;
	const padT = titleOffset + 12;
	const plotW = Math.max(40, w - padL - padR);
	const plotH = Math.max(40, h - padT - padB);
	const allVals = el.series.flatMap((s) => s.values);
	const maxVal = Math.max(1, ...allVals);

	for (let step = 0; step <= 4; step += 1) {
		const y = padT + plotH - (plotH * step) / 4;
		const tick = Math.round((maxVal * step) / 4);
		parts.push(
			`<line x1="${padL}" y1="${y}" x2="${padL + plotW}" y2="${y}" stroke="${escapeXml(theme.border)}" stroke-opacity="0.6" stroke-width="1"/>` +
				`<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-size="11" fill="${escapeXml(muted)}">${tick}</text>`,
		);
	}

	const count = Math.max(1, el.labels.length);
	const groupW = plotW / count;

	if (el.chartType === "bar") {
		const seriesCount = Math.max(1, el.series.length);
		const barW = Math.max(8, (groupW * 0.72) / seriesCount);
		el.series.forEach((s, si) => {
			const color = s.color || palette[si % palette.length] || theme.primary;
			s.values.forEach((v, i) => {
				const bh = Math.max(2, (Math.max(0, v) / maxVal) * plotH);
				const bx = padL + i * groupW + groupW * 0.14 + si * barW;
				const by = padT + plotH - bh;
				parts.push(
					`<rect x="${bx}" y="${by}" width="${Math.max(4, barW - 3)}" height="${bh}" rx="4" fill="${escapeXml(color)}"/>`,
				);
				if (el.showValues !== false) {
					parts.push(
						`<text x="${bx + (barW - 3) / 2}" y="${by - 5}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="11" font-weight="600" fill="${escapeXml(fg)}">${v}${escapeXml(el.unit ?? "")}</text>`,
					);
				}
			});
		});
	} else {
		el.series.forEach((s, si) => {
			const color = s.color || palette[si % palette.length] || theme.primary;
			const pts = s.values.map((v, i) => ({
				x: padL + i * groupW + groupW / 2,
				y: padT + plotH - (Math.max(0, v) / maxVal) * plotH,
				v,
			}));
			if (pts.length > 0) {
				const linePts = pts.map((p) => `${p.x},${p.y}`).join(" ");
				if (el.chartType === "area") {
					const first = pts[0];
					const last = pts[pts.length - 1];
					if (first && last) {
						const areaPts = `${first.x},${padT + plotH} ${linePts} ${last.x},${padT + plotH}`;
						parts.push(
							`<polygon points="${areaPts}" fill="${escapeXml(color)}" fill-opacity="0.18"/>`,
						);
					}
				}
				parts.push(
					`<polyline points="${linePts}" fill="none" stroke="${escapeXml(color)}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
				);
				for (const p of pts) {
					parts.push(`<circle cx="${p.x}" cy="${p.y}" r="4.5" fill="${escapeXml(color)}"/>`);
				}
			}
		});
	}

	el.labels.forEach((label, i) => {
		const lx = padL + i * groupW + groupW / 2;
		parts.push(
			`<text x="${lx}" y="${padT + plotH + 20}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="11" fill="${escapeXml(muted)}">${escapeXml(label.slice(0, 14))}</text>`,
		);
	});

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join("")}</svg>`;
}

function addPptxElement(
	pptx: PptxGenJS,
	slide: PptxGenJS.Slide,
	el: SlideElement,
	theme: PresentationTheme,
): void {
	const x = el.x / PPTX_SCALE;
	const y = el.y / PPTX_SCALE;
	const w = el.width / PPTX_SCALE;
	const h = el.height / PPTX_SCALE;

	if (el.type === "text") {
		const color = cleanHex(
			el.color ?? (el.role === "subtitle" || el.role === "caption" ? theme.mutedText : theme.text),
			theme.text,
		);
		const fontSize = Math.max(10, Math.round((el.fontSize ?? 18) * 0.72));
		const bold = el.fontWeight === "bold" || el.fontWeight === "semibold" || el.role === "title";
		const fill = el.backgroundColor
			? { color: cleanHex(el.backgroundColor, theme.surface) }
			: undefined;
		const lines = el.text.split(/\r?\n/);
		if (el.bullets && lines.length > 0) {
			const runs = lines.map((line, idx) => ({
				text: line.replace(/^[-*•]\s+/, ""),
				options: {
					bullet: true,
					breakLine: idx < lines.length - 1,
					paraSpaceAfter: 6,
				},
			}));
			slide.addText(runs, {
				x,
				y,
				w,
				h,
				isTextBox: true,
				color,
				fontSize,
				bold,
				italic: el.italic ?? false,
				align: el.align ?? "left",
				valign: "top",
				margin: 0.06,
				...(fill ? { fill } : {}),
			});
		} else {
			slide.addText(el.text, {
				x,
				y,
				w,
				h,
				isTextBox: true,
				color,
				fontSize,
				bold,
				italic: el.italic ?? false,
				align: el.align ?? "left",
				valign: el.role === "stat" ? "middle" : "top",
				margin: 0.06,
				...(fill ? { fill } : {}),
			});
		}
		return;
	}

	if (el.type === "shape") {
		const shapeType =
			el.shape === "ellipse"
				? pptx.ShapeType.ellipse
				: el.shape === "roundRect"
					? pptx.ShapeType.roundRect
					: el.shape === "line"
						? pptx.ShapeType.line
						: el.shape === "arrow"
							? pptx.ShapeType.rightArrow
							: pptx.ShapeType.rect;
		slide.addShape(shapeType, {
			x,
			y,
			w,
			h,
			...(el.fill ? { fill: { color: cleanHex(el.fill, theme.surface) } } : {}),
			...(el.stroke
				? {
						line: {
							color: cleanHex(el.stroke, theme.border),
							pt: Math.max(1, (el.strokeWidth ?? 2) * 0.75),
						},
					}
				: {}),
			...(el.shape === "roundRect" ? { rectRadius: 0.12 } : {}),
		});
		return;
	}

	if (el.type === "image") {
		const data = resolveImageToDataUri(el.src);
		if (data) {
			if (data.startsWith("data:image/svg+xml;base64,")) {
				const svgText = Buffer.from(
					data.slice("data:image/svg+xml;base64,".length),
					"base64",
				).toString("utf8");
				const png = rasterizeSvgToPng(svgText, Math.round(el.width * 2));
				slide.addImage({
					data: `image/png;base64,${png.toString("base64")}`,
					x,
					y,
					w,
					h,
				});
			} else {
				const prefixless = data.replace(/^data:/, "");
				slide.addImage({ data: prefixless, x, y, w, h });
			}
		} else if (/^https?:\/\//.test(el.src)) {
			slide.addImage({ path: el.src, x, y, w, h });
		}
		return;
	}

	if (el.type === "table") {
		const headerBg = cleanHex(el.headerBg, theme.primary);
		const headerColor = cleanHex(el.headerColor, "#FFFFFF");
		const rowBg = cleanHex(el.rowBg, theme.surface);
		const altRowBg = cleanHex(el.altRowBg, theme.background);
		const textColor = cleanHex(el.textColor, theme.text);
		const borderColor = cleanHex(el.borderColor, theme.border);
		const fontSize = Math.max(9, Math.round((el.fontSize ?? 14) * 0.75));

		const tableRows: PptxGenJS.TableRow[] = [
			el.headers.map((header) => ({
				text: header,
				options: {
					bold: true,
					fill: { color: headerBg },
					color: headerColor,
					fontSize,
					align: "left" as const,
				},
			})),
			...el.rows.map((row, rowIdx) =>
				row.map((cell) => ({
					text: cell,
					options: {
						fill: { color: rowIdx % 2 === 0 ? rowBg : altRowBg },
						color: textColor,
						fontSize,
						align: "left" as const,
					},
				})),
			),
		];
		slide.addTable(tableRows, {
			x,
			y,
			w,
			border: { type: "solid", pt: 0.75, color: borderColor },
			margin: 0.06,
		});
		return;
	}

	if (el.type === "chart") {
		if (el.chartType === "kpi") {
			const svg = chartElementToSvg(el, theme);
			const png = rasterizeSvgToPng(svg, Math.round(el.width * 2));
			slide.addImage({
				data: `image/png;base64,${png.toString("base64")}`,
				x,
				y,
				w,
				h,
			});
			return;
		}
		const chartType =
			el.chartType === "line"
				? pptx.ChartType.line
				: el.chartType === "area"
					? pptx.ChartType.area
					: el.chartType === "pie"
						? pptx.ChartType.pie
						: el.chartType === "donut"
							? pptx.ChartType.doughnut
							: pptx.ChartType.bar;
		const palette = [theme.primary, theme.secondary, theme.accent, "#16A34A", "#7C3AED"].map((c) =>
			cleanHex(c, "2563EB"),
		);
		const chartData = el.series.map((series) => ({
			name: series.name,
			labels: el.labels,
			values: series.values,
		}));
		slide.addChart(chartType, chartData, {
			x,
			y,
			w,
			h,
			showTitle: Boolean(el.title),
			title: el.title ?? "",
			titleColor: cleanHex(el.textColor, theme.text),
			showLegend: el.showLegend ?? el.series.length > 1,
			showValue: el.showValues ?? true,
			chartColors: el.series.map((s, i) =>
				cleanHex(s.color, palette[i % palette.length] ?? "2563EB"),
			),
			catAxisLabelColor: cleanHex(theme.mutedText, "64748B"),
			valAxisLabelColor: cleanHex(theme.mutedText, "64748B"),
			valGridLine: { color: cleanHex(theme.border, "CBD5E1"), size: 0.5 },
			catGridLine: { style: "none" },
		});
		return;
	}

	if (el.type === "svg") {
		try {
			const png = rasterizeSvgToPng(el.markup, Math.max(256, Math.round(el.width * 2)));
			slide.addImage({
				data: `image/png;base64,${png.toString("base64")}`,
				x,
				y,
				w,
				h,
			});
		} catch {
			// Skip malformed SVG gracefully
		}
		return;
	}

	if (el.type === "canvas") {
		try {
			const svg = canvasCommandsToSvg(
				(el as SlideCanvasElement).commands,
				Math.round(el.width),
				Math.round(el.height),
				el.backgroundColor,
			);
			const png = rasterizeSvgToPng(svg, Math.max(256, Math.round(el.width * 2)));
			slide.addImage({
				data: `image/png;base64,${png.toString("base64")}`,
				x,
				y,
				w,
				h,
			});
		} catch {}
		return;
	}

	if (el.type === "iframe") {
		slide.addText(
			`Embedded Interactive Frame${el.title ? `: ${el.title}` : ""}${el.url ? `\n${el.url}` : ""}`,
			{
				x,
				y,
				w,
				h,
				isTextBox: true,
				fill: { color: cleanHex(theme.surface, "F8FAFC") },
				color: cleanHex(theme.mutedText, "475569"),
				fontSize: 12,
				align: "center",
				valign: "middle",
			},
		);
	}
}

export async function exportPresentationToPptx(input: {
	id: string;
	projectId: string;
	workspaceId?: string;
	worktreeRoot?: string;
	outputRelativePath?: string;
}): Promise<PresentationExportResult> {
	const deck = getPresentation(input.id, input.projectId, input.workspaceId);
	if (!deck) return { ok: false, format: "pptx", error: "NOT_FOUND" };

	const pptx = new PptxGenJS();
	pptx.layout = "LAYOUT_16x9";
	pptx.title = deck.title;
	if (deck.subtitle) pptx.subject = deck.subtitle;
	pptx.author = "Herandro ThinkRail";

	for (const slideData of deck.slides) {
		const slide = pptx.addSlide();
		slide.background = {
			color: cleanHex(slideData.backgroundColor ?? deck.theme.background, "FFFFFF"),
		};
		const sortedElements = [...slideData.elements].sort(
			(a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0),
		);
		for (const el of sortedElements) {
			addPptxElement(pptx, slide, el, deck.theme);
		}
		if (slideData.notes?.trim()) {
			slide.addNotes(slideData.notes.trim());
		}
	}

	const output = await pptx.write({ outputType: "nodebuffer" });
	const bytes = Buffer.isBuffer(output) ? output : Buffer.from(output as Uint8Array);
	const fileName = `${sanitizeSlug(deck.title, "presentation")}.pptx`;

	let savedPath: string | undefined;
	let savedAbs: string | undefined;
	if (input.worktreeRoot && input.outputRelativePath?.trim()) {
		const root = resolve(input.worktreeRoot);
		const targetAbs = resolve(root, input.outputRelativePath.trim());
		if (!targetAbs.startsWith(`${root}/`)) {
			return { ok: false, format: "pptx", error: "INVALID_PATH" };
		}
		mkdirSync(dirname(targetAbs), { recursive: true });
		writeFileSync(targetAbs, bytes);
		savedAbs = targetAbs;
		savedPath = input.outputRelativePath.trim();
	}

	return {
		ok: true,
		format: "pptx",
		fileName,
		...(savedPath ? { path: savedPath } : {}),
		...(savedAbs ? { absolutePath: savedAbs } : {}),
		dataBase64: bytes.toString("base64"),
	};
}

function renderSlideElementHtml(el: SlideElement, theme: PresentationTheme): string {
	const style = [
		"position:absolute",
		`left:${el.x}px`,
		`top:${el.y}px`,
		`width:${el.width}px`,
		`height:${el.height}px`,
		el.rotation ? `transform:rotate(${el.rotation}deg)` : "",
		el.opacity !== undefined ? `opacity:${el.opacity}` : "",
		el.zIndex !== undefined ? `z-index:${el.zIndex}` : "",
		"box-sizing:border-box",
	]
		.filter(Boolean)
		.join(";");

	if (el.type === "text") {
		const color =
			el.color ?? (el.role === "subtitle" || el.role === "caption" ? theme.mutedText : theme.text);
		const fontFamily = el.fontFamily ?? (el.role === "title" ? theme.headingFont : theme.bodyFont);
		const lines = el.text.split(/\r?\n/);
		const body = el.bullets
			? `<ul style="margin:0;padding-left:22px;display:flex;flex-direction:column;gap:8px">${lines
					.map((l) => `<li>${escapeXml(l.replace(/^[-*•]\s+/, ""))}</li>`)
					.join("")}</ul>`
			: lines.map((l) => `<div>${escapeXml(l) || "&nbsp;"}</div>`).join("");
		return `<div style="${style};color:${escapeXml(color)};font-family:${escapeXml(fontFamily)};font-size:${el.fontSize ?? 18}px;font-weight:${el.fontWeight ?? "normal"};text-align:${el.align ?? "left"};font-style:${el.italic ? "italic" : "normal"};background:${escapeXml(el.backgroundColor ?? "transparent")};padding:${el.padding ?? 8}px;border-radius:${el.borderRadius ?? 0}px;line-height:1.35;overflow:hidden;">${body}</div>`;
	}

	if (el.type === "shape") {
		const radius =
			el.shape === "ellipse"
				? "50%"
				: el.shape === "roundRect"
					? `${el.borderRadius ?? 14}px`
					: "0";
		return `<div style="${style};background:${escapeXml(el.fill ?? "transparent")};border:${el.stroke ? `${el.strokeWidth ?? 2}px solid ${escapeXml(el.stroke)}` : "none"};border-radius:${radius};"></div>`;
	}

	if (el.type === "image") {
		const src = resolveImageToDataUri(el.src) ?? el.src;
		return `<div style="${style};overflow:hidden;border-radius:${el.borderRadius ?? 8}px;"><img src="${escapeXml(src)}" alt="${escapeXml(el.alt ?? "")}" style="width:100%;height:100%;object-fit:${el.fit ?? "contain"};display:block;"/></div>`;
	}

	if (el.type === "table") {
		const head = el.headers
			.map(
				(h) =>
					`<th style="background:${escapeXml(el.headerBg ?? theme.primary)};color:${escapeXml(el.headerColor ?? "#FFFFFF")};padding:8px 12px;text-align:left;border:1px solid ${escapeXml(el.borderColor ?? theme.border)};">${escapeXml(h)}</th>`,
			)
			.join("");
		const rows = el.rows
			.map(
				(row, idx) =>
					`<tr>${row
						.map(
							(cell) =>
								`<td style="background:${escapeXml(idx % 2 === 0 ? (el.rowBg ?? theme.surface) : (el.altRowBg ?? theme.background))};color:${escapeXml(el.textColor ?? theme.text)};padding:8px 12px;border:1px solid ${escapeXml(el.borderColor ?? theme.border)};">${escapeXml(cell)}</td>`,
						)
						.join("")}</tr>`,
			)
			.join("");
		return `<div style="${style};overflow:hidden;"><table style="width:100%;border-collapse:collapse;font-size:${el.fontSize ?? 14}px;font-family:${escapeXml(theme.bodyFont)};"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
	}

	if (el.type === "chart") {
		return `<div style="${style};overflow:hidden;">${chartElementToSvg(el, theme)}</div>`;
	}

	if (el.type === "svg") {
		return `<div style="${style};overflow:hidden;">${el.markup}</div>`;
	}

	if (el.type === "canvas") {
		return `<div style="${style};overflow:hidden;">${canvasCommandsToSvg(el.commands, Math.round(el.width), Math.round(el.height), el.backgroundColor)}</div>`;
	}

	return `<div style="${style};border:1px dashed ${escapeXml(theme.border)};display:flex;align-items:center;justify-content:center;color:${escapeXml(theme.mutedText)};font-size:14px;">${escapeXml(el.title || el.url || "Embedded Frame")}</div>`;
}

export function buildPresentationPrintHtml(deck: PresentationDeck): string {
	const slidesHtml = deck.slides
		.map((slide: SlideData, index: number) => {
			const bg = slide.backgroundColor ?? deck.theme.background;
			const elements = [...slide.elements]
				.sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
				.map((el) => renderSlideElementHtml(el, deck.theme))
				.join("");
			return `<section class="slide" style="background:${escapeXml(bg)};">${elements}<div class="slide-num" style="color:${escapeXml(deck.theme.mutedText)};">${index + 1} / ${deck.slides.length}</div></section>`;
		})
		.join("\n");

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeXml(deck.title)}</title>
<style>
  @page { size: ${SLIDE_CANVAS_WIDTH}px ${SLIDE_CANVAS_HEIGHT}px; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body { margin: 0; padding: 0; background: #000; }
  .slide {
    position: relative;
    width: ${SLIDE_CANVAS_WIDTH}px;
    height: ${SLIDE_CANVAS_HEIGHT}px;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
  }
  .slide-num {
    position: absolute;
    right: 24px;
    bottom: 16px;
    font-family: Inter, Helvetica, Arial, sans-serif;
    font-size: 12px;
    opacity: 0.7;
  }
</style>
</head>
<body>${slidesHtml}</body>
</html>`;
}

export async function exportPresentationToPdf(input: {
	id: string;
	projectId: string;
	workspaceId?: string;
	worktreeRoot?: string;
	outputRelativePath?: string;
}): Promise<PresentationExportResult> {
	const deck = getPresentation(input.id, input.projectId, input.workspaceId);
	if (!deck) return { ok: false, format: "pdf", error: "NOT_FOUND" };

	const browser = findPdfBrowser();
	if (!browser) return { ok: false, format: "pdf", error: "NO_BROWSER" };

	const html = buildPresentationPrintHtml(deck);
	const fileName = `${sanitizeSlug(deck.title, "presentation")}.pdf`;
	const tempDir = mkdtempSync(join(tmpdir(), "thinkrail-deck-pdf-"));
	const tempHtml = join(tempDir, "deck.html");
	const tempPdf = join(tempDir, fileName);

	const run = async (flag: "--headless=new" | "--headless"): Promise<boolean> => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		try {
			const proc = Bun.spawn(
				[
					browser.path,
					flag,
					"--disable-gpu",
					"--no-sandbox",
					"--no-pdf-header-footer",
					`--print-to-pdf=${tempPdf}`,
					pathToFileURL(tempHtml).toString(),
				],
				{ stdout: "ignore", stderr: "ignore", windowsHide: true },
			);
			const res = await Promise.race([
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
			return !res.timeout && res.code === 0 && existsSync(tempPdf) && statSync(tempPdf).size > 0;
		} catch {
			return false;
		} finally {
			if (timer) clearTimeout(timer);
		}
	};

	try {
		writeFileSync(tempHtml, html, "utf8");
		const ok = (await run("--headless=new")) || (await run("--headless"));
		if (!ok) return { ok: false, format: "pdf", error: "RENDER_FAILED" };
		const bytes = readFileSync(tempPdf);
		let savedPath: string | undefined;
		let savedAbs: string | undefined;
		if (input.worktreeRoot && input.outputRelativePath?.trim()) {
			const root = resolve(input.worktreeRoot);
			const targetAbs = resolve(root, input.outputRelativePath.trim());
			if (!targetAbs.startsWith(`${root}/`)) {
				return { ok: false, format: "pdf", error: "INVALID_PATH" };
			}
			mkdirSync(dirname(targetAbs), { recursive: true });
			writeFileSync(targetAbs, bytes);
			savedAbs = targetAbs;
			savedPath = input.outputRelativePath.trim();
		}
		return {
			ok: true,
			format: "pdf",
			fileName,
			...(savedPath ? { path: savedPath } : {}),
			...(savedAbs ? { absolutePath: savedAbs } : {}),
			dataBase64: bytes.toString("base64"),
		};
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
}
