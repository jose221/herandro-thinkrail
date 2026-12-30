import {
	RiArrowGoBackLine,
	RiArrowRightUpLine,
	RiCloseLine,
	RiCropLine,
	RiDeleteBinLine,
	RiEyeOffLine,
	RiPencilLine,
	RiSaveLine,
	RiSendPlaneLine,
	RiShapeLine,
	RiText,
} from "@remixicon/react";
import { type CaptureFrame, STUDIO_COLOR_SWATCHES } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useRef, useState } from "react";

export interface AnnotatedRegion {
	id: string;
	/** Normalized 0..1 image coordinates */
	x: number;
	y: number;
	width: number;
	height: number;
	note: string;
}

export type AnnotatorTool = "rect" | "arrow" | "freehand" | "redact" | "text" | "crop";

export type AnnotatorMark =
	| {
			id: string;
			kind: "rect";
			x: number;
			y: number;
			width: number;
			height: number;
			color: string;
			note: string;
	  }
	| {
			id: string;
			kind: "redact";
			x: number;
			y: number;
			width: number;
			height: number;
			style: "pixelate" | "solid";
	  }
	| {
			id: string;
			kind: "arrow";
			x1: number;
			y1: number;
			x2: number;
			y2: number;
			color: string;
	  }
	| {
			id: string;
			kind: "freehand";
			points: Array<{ x: number; y: number }>;
			color: string;
	  }
	| {
			id: string;
			kind: "text";
			x: number;
			y: number;
			text: string;
			color: string;
	  };

interface DragState {
	startX: number;
	startY: number;
	currentX: number;
	currentY: number;
	points: Array<{ x: number; y: number }>;
}

const INPUT_CLASS =
	"min-h-28 min-w-0 flex-1 rounded-sm border border-control-border-default bg-control-bg px-8 tr-text-metadata text-text-default placeholder:text-text-muted focus-visible:border-control-border-active focus-visible:focus-ring";

const DEFAULT_COLOR = STUDIO_COLOR_SWATCHES[9] ?? STUDIO_COLOR_SWATCHES[0] ?? "currentColor";
const PICKER_SWATCHES = [
	STUDIO_COLOR_SWATCHES[9],
	STUDIO_COLOR_SWATCHES[2],
	STUDIO_COLOR_SWATCHES[6],
	STUDIO_COLOR_SWATCHES[7],
	STUDIO_COLOR_SWATCHES[12],
	STUDIO_COLOR_SWATCHES[0],
	STUDIO_COLOR_SWATCHES[17],
].filter((c): c is string => Boolean(c));

function clamp01(value: number): number {
	return Math.max(0, Math.min(1, value));
}

function normalizedRect(drag: DragState): { x: number; y: number; width: number; height: number } {
	const left = Math.min(drag.startX, drag.currentX);
	const top = Math.min(drag.startY, drag.currentY);
	const right = Math.max(drag.startX, drag.currentX);
	const bottom = Math.max(drag.startY, drag.currentY);
	return {
		x: clamp01(left),
		y: clamp01(top),
		width: clamp01(right - left),
		height: clamp01(bottom - top),
	};
}

function drawPixelatedRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	pixelSize: number,
): void {
	const step = Math.max(8, Math.round(pixelSize));
	const imageData = ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h));
	const { data, width, height } = imageData;
	for (let py = 0; py < height; py += step) {
		for (let px = 0; px < width; px += step) {
			const sx = Math.min(width - 1, px + Math.floor(step / 2));
			const sy = Math.min(height - 1, py + Math.floor(step / 2));
			const srcIdx = (sy * width + sx) * 4;
			const r = data[srcIdx] ?? 24;
			const g = data[srcIdx + 1] ?? 24;
			const b = data[srcIdx + 2] ?? 27;
			const a = data[srcIdx + 3] ?? 255;
			const endY = Math.min(height, py + step);
			const endX = Math.min(width, px + step);
			for (let yy = py; yy < endY; yy += 1) {
				for (let xx = px; xx < endX; xx += 1) {
					const dst = (yy * width + xx) * 4;
					data[dst] = r;
					data[dst + 1] = g;
					data[dst + 2] = b;
					data[dst + 3] = a;
				}
			}
		}
	}
	ctx.putImageData(imageData, x, y);
}

function decodeImage(frame: CaptureFrame): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.src = `data:${frame.mimeType};base64,${frame.data}`;
		image.onload = () => resolve(image);
		image.onerror = () => reject(new Error("Could not decode capture image."));
	});
}

export async function renderAnnotatedMarks(
	frame: CaptureFrame,
	marks: readonly AnnotatorMark[],
	crop?: { x: number; y: number; width: number; height: number } | null,
): Promise<CaptureFrame> {
	if (marks.length === 0 && !crop) return frame;
	const image = await decodeImage(frame);
	const width = image.naturalWidth || frame.width;
	const height = image.naturalHeight || frame.height;
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return frame;
	ctx.drawImage(image, 0, 0, width, height);

	const rootStyle = getComputedStyle(document.documentElement);
	const fallbackStroke =
		rootStyle.getPropertyValue("--feedback-error").trim() ||
		rootStyle.getPropertyValue("--text-default").trim();
	const badgeTextColor =
		rootStyle.getPropertyValue("--control-destructive-text").trim() ||
		rootStyle.getPropertyValue("--text-on-primary").trim();
	const darkFill = STUDIO_COLOR_SWATCHES[0] ?? fallbackStroke;
	const lineWidth = Math.max(3, Math.round(Math.min(width, height) * 0.0045));
	const badgeRadius = Math.max(12, Math.round(Math.min(width, height) * 0.022));

	let rectIndex = 0;
	for (const mark of marks) {
		if (mark.kind === "redact") {
			const px = Math.round(mark.x * width);
			const py = Math.round(mark.y * height);
			const pw = Math.max(8, Math.round(mark.width * width));
			const ph = Math.max(8, Math.round(mark.height * height));
			ctx.save();
			if (mark.style === "pixelate") {
				drawPixelatedRect(ctx, px, py, pw, ph, Math.max(10, Math.min(pw, ph) / 4));
			} else {
				ctx.fillStyle = darkFill;
				ctx.fillRect(px, py, pw, ph);
			}
			ctx.restore();
			continue;
		}

		if (mark.kind === "rect") {
			rectIndex += 1;
			const px = Math.round(mark.x * width);
			const py = Math.round(mark.y * height);
			const pw = Math.max(8, Math.round(mark.width * width));
			const ph = Math.max(8, Math.round(mark.height * height));
			const color = mark.color || fallbackStroke;

			ctx.save();
			ctx.fillStyle = color;
			ctx.globalAlpha = 0.14;
			ctx.fillRect(px, py, pw, ph);
			ctx.globalAlpha = 1;
			ctx.strokeStyle = color;
			ctx.lineWidth = lineWidth;
			ctx.strokeRect(px, py, pw, ph);

			const badgeX = Math.max(badgeRadius, Math.min(width - badgeRadius, px));
			const badgeY = Math.max(badgeRadius, Math.min(height - badgeRadius, py));
			ctx.beginPath();
			ctx.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2);
			ctx.fillStyle = color;
			ctx.fill();

			ctx.fillStyle = badgeTextColor;
			ctx.font = `700 ${Math.round(badgeRadius * 1.1)}px sans-serif`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText(String(rectIndex), badgeX, badgeY + 1);
			ctx.restore();
			continue;
		}

		if (mark.kind === "arrow") {
			const x1 = Math.round(mark.x1 * width);
			const y1 = Math.round(mark.y1 * height);
			const x2 = Math.round(mark.x2 * width);
			const y2 = Math.round(mark.y2 * height);
			const color = mark.color || fallbackStroke;
			const angle = Math.atan2(y2 - y1, x2 - x1);
			const headLen = Math.max(14, lineWidth * 4.5);
			ctx.save();
			ctx.strokeStyle = color;
			ctx.fillStyle = color;
			ctx.lineWidth = lineWidth;
			ctx.lineCap = "round";
			ctx.beginPath();
			ctx.moveTo(x1, y1);
			ctx.lineTo(x2, y2);
			ctx.stroke();

			ctx.beginPath();
			ctx.moveTo(x2, y2);
			ctx.lineTo(
				x2 - headLen * Math.cos(angle - Math.PI / 6),
				y2 - headLen * Math.sin(angle - Math.PI / 6),
			);
			ctx.lineTo(
				x2 - headLen * Math.cos(angle + Math.PI / 6),
				y2 - headLen * Math.sin(angle + Math.PI / 6),
			);
			ctx.closePath();
			ctx.fill();
			ctx.restore();
			continue;
		}

		if (mark.kind === "freehand" && mark.points.length >= 2) {
			const color = mark.color || fallbackStroke;
			ctx.save();
			ctx.strokeStyle = color;
			ctx.lineWidth = lineWidth;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.beginPath();
			const first = mark.points[0];
			if (first) {
				ctx.moveTo(first.x * width, first.y * height);
				for (let i = 1; i < mark.points.length; i += 1) {
					const pt = mark.points[i];
					if (pt) ctx.lineTo(pt.x * width, pt.y * height);
				}
			}
			ctx.stroke();
			ctx.restore();
			continue;
		}

		if (mark.kind === "text" && mark.text.trim()) {
			const tx = Math.round(mark.x * width);
			const ty = Math.round(mark.y * height);
			const fontSize = Math.max(14, Math.round(Math.min(width, height) * 0.025));
			ctx.save();
			ctx.font = `600 ${fontSize}px sans-serif`;
			const metrics = ctx.measureText(mark.text.trim());
			const padX = 10;
			const boxW = metrics.width + padX * 2;
			const boxH = fontSize * 1.65;
			ctx.fillStyle = mark.color || darkFill;
			ctx.beginPath();
			ctx.roundRect(tx, ty, boxW, boxH, 6);
			ctx.fill();
			ctx.fillStyle = badgeTextColor;
			ctx.textBaseline = "middle";
			ctx.fillText(mark.text.trim(), tx + padX, ty + boxH / 2);
			ctx.restore();
		}
	}

	let outputCanvas = canvas;
	let outW = width;
	let outH = height;
	if (crop && crop.width > 0.02 && crop.height > 0.02) {
		const cx = Math.round(crop.x * width);
		const cy = Math.round(crop.y * height);
		const cw = Math.max(16, Math.round(crop.width * width));
		const ch = Math.max(16, Math.round(crop.height * height));
		const cropped = document.createElement("canvas");
		cropped.width = cw;
		cropped.height = ch;
		const cctx = cropped.getContext("2d");
		if (cctx) {
			cctx.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
			outputCanvas = cropped;
			outW = cw;
			outH = ch;
		}
	}

	const dataUrl = outputCanvas.toDataURL("image/png");
	const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
	return {
		mimeType: "image/png",
		data: base64,
		width: outW,
		height: outH,
	};
}

export async function renderAnnotatedFrame(
	frame: CaptureFrame,
	regions: readonly AnnotatedRegion[],
): Promise<CaptureFrame> {
	return renderAnnotatedMarks(
		frame,
		regions.map((r) => ({
			id: r.id,
			kind: "rect" as const,
			x: r.x,
			y: r.y,
			width: r.width,
			height: r.height,
			color: DEFAULT_COLOR,
			note: r.note,
		})),
	);
}

export function formatAnnotationSummary(
	frame: Pick<CaptureFrame, "width" | "height">,
	regions: readonly AnnotatedRegion[],
): string[] {
	return regions.map((region, index) => {
		const px = Math.round(region.x * frame.width);
		const py = Math.round(region.y * frame.height);
		const pw = Math.max(1, Math.round(region.width * frame.width));
		const ph = Math.max(1, Math.round(region.height * frame.height));
		const detail = region.note.trim();
		return detail.length > 0
			? `[${index + 1}] (${px},${py} ${pw}×${ph}): ${detail}`
			: `[${index + 1}] (${px},${py} ${pw}×${ph})`;
	});
}

export function CaptureAnnotator({
	frame,
	busy = false,
	onCancel,
	onSend,
	onSaveToStudio,
}: {
	frame: CaptureFrame;
	busy?: boolean;
	onCancel: () => void;
	onSend: (annotatedFrame: CaptureFrame, regionNotes: string[]) => Promise<void> | void;
	onSaveToStudio?: (annotatedFrame: CaptureFrame, regionNotes: string[]) => Promise<void> | void;
}) {
	const t = useT();
	const [tool, setTool] = useState<AnnotatorTool>("rect");
	const [color, setColor] = useState<string>(DEFAULT_COLOR);
	const [redactStyle, setRedactStyle] = useState<"pixelate" | "solid">("pixelate");
	const [textDraft, setTextDraft] = useState("");
	const [marks, setMarks] = useState<AnnotatorMark[]>([]);
	const [cropRect, setCropRect] = useState<{
		x: number;
		y: number;
		width: number;
		height: number;
	} | null>(null);
	const [drag, setDrag] = useState<DragState | null>(null);
	const stageRef = useRef<HTMLDivElement>(null);

	const pointFromPointer = (clientX: number, clientY: number): { x: number; y: number } | null => {
		const stage = stageRef.current;
		if (!stage) return null;
		const rect = stage.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return null;
		return {
			x: clamp01((clientX - rect.left) / rect.width),
			y: clamp01((clientY - rect.top) / rect.height),
		};
	};

	const rectMarks = marks.filter(
		(m): m is Extract<AnnotatorMark, { kind: "rect" }> => m.kind === "rect",
	);
	const hasChanges = marks.length > 0 || cropRect !== null;
	const draftRect = drag ? normalizedRect(drag) : null;

	const buildOutput = async () => {
		const composite = await renderAnnotatedMarks(frame, marks, cropRect);
		const notes = formatAnnotationSummary(
			composite,
			rectMarks.map((r) => ({
				id: r.id,
				x: r.x,
				y: r.y,
				width: r.width,
				height: r.height,
				note: r.note,
			})),
		);
		return { composite, notes };
	};

	const send = () => {
		void buildOutput().then(({ composite, notes }) => onSend(composite, notes));
	};

	const saveToStudio = () => {
		if (!onSaveToStudio) return;
		void buildOutput().then(({ composite, notes }) => onSaveToStudio(composite, notes));
	};

	const toolButtons: Array<{
		id: AnnotatorTool;
		icon: typeof RiShapeLine;
		label: string;
	}> = [
		{ id: "rect", icon: RiShapeLine, label: t("annotator.toolRect") },
		{ id: "arrow", icon: RiArrowRightUpLine, label: t("annotator.toolArrow") },
		{ id: "freehand", icon: RiPencilLine, label: t("annotator.toolFreehand") },
		{ id: "redact", icon: RiEyeOffLine, label: t("annotator.toolRedact") },
		{ id: "text", icon: RiText, label: t("annotator.toolText") },
		{ id: "crop", icon: RiCropLine, label: t("annotator.toolCrop") },
	];

	return (
		<div
			data-testid="capture-annotator"
			className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-sm border border-border-default bg-container-elevated-bg"
		>
			<div className="flex shrink-0 flex-wrap items-center gap-8 border-border-default border-b px-12 py-8">
				<span className="min-w-0 flex-1 truncate tr-title-compact text-text-default">
					{t("browser.annotateTitle")}
				</span>
				<Button
					variant="ghost"
					size="s"
					iconLeft={RiArrowGoBackLine}
					disabled={busy || marks.length === 0}
					onClick={() => setMarks((prev) => prev.slice(0, -1))}
				>
					{t("annotator.undo")}
				</Button>
				<Button
					variant="ghost"
					size="s"
					disabled={busy || !hasChanges}
					onClick={() => {
						setMarks([]);
						setCropRect(null);
					}}
					data-testid="capture-annotator-clear"
				>
					{t("browser.annotateClear")}
				</Button>
				<Button
					variant="outline"
					size="s"
					disabled={busy}
					onClick={onCancel}
					data-testid="capture-annotator-cancel"
				>
					{t("browser.annotateCancel")}
				</Button>
				{onSaveToStudio ? (
					<Button
						variant="outline"
						size="s"
						iconLeft={RiSaveLine}
						loading={busy}
						onClick={saveToStudio}
					>
						{t("annotator.saveToStudio")}
					</Button>
				) : null}
				<Button
					variant="primary"
					size="s"
					iconLeft={RiSendPlaneLine}
					loading={busy}
					disabled={!hasChanges}
					onClick={send}
					data-testid="capture-annotator-send"
				>
					{t("browser.annotateSend")}
				</Button>
			</div>

			{/* Tool palette */}
			<div className="flex shrink-0 flex-wrap items-center gap-8 border-border-muted border-b bg-container-content-bg px-12 py-6">
				<div className="flex flex-wrap items-center gap-4">
					{toolButtons.map((item) => (
						<Button
							key={item.id}
							variant={tool === item.id ? "primary" : "ghost"}
							size="s"
							iconLeft={item.icon}
							onClick={() => setTool(item.id)}
						>
							{item.label}
						</Button>
					))}
				</div>

				{tool === "redact" ? (
					<div className="flex items-center gap-4">
						<Button
							variant={redactStyle === "pixelate" ? "outline" : "ghost"}
							size="s"
							onClick={() => setRedactStyle("pixelate")}
						>
							{t("annotator.redactPixelate")}
						</Button>
						<Button
							variant={redactStyle === "solid" ? "outline" : "ghost"}
							size="s"
							onClick={() => setRedactStyle("solid")}
						>
							{t("annotator.redactSolid")}
						</Button>
					</div>
				) : null}

				{tool === "text" ? (
					<input
						value={textDraft}
						onChange={(e) => setTextDraft(e.currentTarget.value)}
						placeholder={t("annotator.textPlaceholder")}
						className={cn(INPUT_CLASS, "max-w-48")}
					/>
				) : null}

				{tool === "crop" && cropRect ? (
					<Button variant="ghost" size="s" onClick={() => setCropRect(null)}>
						{t("annotator.resetCrop")}
					</Button>
				) : null}

				{tool !== "redact" && tool !== "crop" ? (
					<div className="ml-auto flex items-center gap-4">
						{PICKER_SWATCHES.map((swatch) => (
							<button
								key={swatch}
								type="button"
								aria-label={swatch}
								onClick={() => setColor(swatch)}
								style={{ backgroundColor: swatch }}
								className={cn(
									"size-16 rounded-full border transition-transform",
									color === swatch
										? "scale-110 border-text-default ring-2 ring-focus-ring"
										: "border-border-default",
								)}
							/>
						))}
					</div>
				) : null}
			</div>

			<div className="flex min-h-0 flex-1 flex-col gap-12 overflow-auto p-12">
				<div className="flex min-h-0 justify-center rounded-sm border border-border-muted bg-container-content-bg p-8">
					<div
						ref={stageRef}
						role="application"
						aria-label={t("browser.annotateTitle")}
						data-testid="capture-annotator-stage"
						onPointerDown={(event) => {
							if (busy) return;
							const pt = pointFromPointer(event.clientX, event.clientY);
							if (!pt) return;
							if (tool === "text") {
								const text = textDraft.trim() || t("annotator.defaultLabel");
								setMarks((prev) => [
									...prev,
									{
										id: `${Date.now()}-${prev.length + 1}`,
										kind: "text",
										x: pt.x,
										y: pt.y,
										text,
										color,
									},
								]);
								return;
							}
							event.currentTarget.setPointerCapture(event.pointerId);
							setDrag({
								startX: pt.x,
								startY: pt.y,
								currentX: pt.x,
								currentY: pt.y,
								points: [pt],
							});
						}}
						onPointerMove={(event) => {
							if (!drag) return;
							const pt = pointFromPointer(event.clientX, event.clientY);
							if (!pt) return;
							setDrag((prev) =>
								prev
									? {
											...prev,
											currentX: pt.x,
											currentY: pt.y,
											points: tool === "freehand" ? [...prev.points, pt] : prev.points,
										}
									: null,
							);
						}}
						onPointerUp={(event) => {
							if (!drag) return;
							const pt = pointFromPointer(event.clientX, event.clientY);
							const finalDrag = pt
								? {
										...drag,
										currentX: pt.x,
										currentY: pt.y,
										points: tool === "freehand" ? [...drag.points, pt] : drag.points,
									}
								: drag;
							const rect = normalizedRect(finalDrag);
							setDrag(null);
							if (event.currentTarget.hasPointerCapture(event.pointerId)) {
								event.currentTarget.releasePointerCapture(event.pointerId);
							}

							if (tool === "crop") {
								if (rect.width >= 0.03 && rect.height >= 0.03) setCropRect(rect);
								return;
							}
							if (tool === "freehand") {
								if (finalDrag.points.length >= 2) {
									setMarks((prev) => [
										...prev,
										{
											id: `${Date.now()}-${prev.length + 1}`,
											kind: "freehand",
											points: finalDrag.points,
											color,
										},
									]);
								}
								return;
							}
							if (tool === "arrow") {
								const dist = Math.hypot(
									finalDrag.currentX - finalDrag.startX,
									finalDrag.currentY - finalDrag.startY,
								);
								if (dist >= 0.02) {
									setMarks((prev) => [
										...prev,
										{
											id: `${Date.now()}-${prev.length + 1}`,
											kind: "arrow",
											x1: finalDrag.startX,
											y1: finalDrag.startY,
											x2: finalDrag.currentX,
											y2: finalDrag.currentY,
											color,
										},
									]);
								}
								return;
							}
							if (rect.width < 0.015 || rect.height < 0.015) return;
							if (tool === "redact") {
								setMarks((prev) => [
									...prev,
									{
										id: `${Date.now()}-${prev.length + 1}`,
										kind: "redact",
										...rect,
										style: redactStyle,
									},
								]);
								return;
							}
							setMarks((prev) => [
								...prev,
								{
									id: `${Date.now()}-${prev.length + 1}`,
									kind: "rect",
									...rect,
									color,
									note: "",
								},
							]);
						}}
						onPointerCancel={() => setDrag(null)}
						className="relative max-h-[52vh] w-fit cursor-crosshair select-none touch-none overflow-hidden"
					>
						<img
							src={`data:${frame.mimeType};base64,${frame.data}`}
							alt=""
							draggable={false}
							className="block max-h-[52vh] w-auto max-w-full object-contain"
						/>

						{/* SVG overlay for arrows and freehand strokes */}
						<svg
							aria-hidden="true"
							viewBox="0 0 100 100"
							preserveAspectRatio="none"
							className="pointer-events-none absolute inset-0 size-full"
						>
							{marks.map((mark) => {
								if (mark.kind === "arrow") {
									return (
										<line
											key={mark.id}
											x1={mark.x1 * 100}
											y1={mark.y1 * 100}
											x2={mark.x2 * 100}
											y2={mark.y2 * 100}
											stroke={mark.color}
											strokeWidth="0.9"
											strokeLinecap="round"
										/>
									);
								}
								if (mark.kind === "freehand") {
									const pts = mark.points.map((p) => `${p.x * 100},${p.y * 100}`).join(" ");
									return (
										<polyline
											key={mark.id}
											points={pts}
											fill="none"
											stroke={mark.color}
											strokeWidth="0.9"
											strokeLinecap="round"
											strokeLinejoin="round"
										/>
									);
								}
								return null;
							})}
							{drag && tool === "arrow" ? (
								<line
									x1={drag.startX * 100}
									y1={drag.startY * 100}
									x2={drag.currentX * 100}
									y2={drag.currentY * 100}
									stroke={color}
									strokeWidth="0.9"
									strokeDasharray="2 1"
								/>
							) : null}
							{drag && tool === "freehand" && drag.points.length >= 2 ? (
								<polyline
									points={drag.points.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")}
									fill="none"
									stroke={color}
									strokeWidth="0.9"
									strokeLinecap="round"
								/>
							) : null}
						</svg>

						{/* Rectangular marks (numbered rects, redactions, text pills) */}
						{marks.map((mark) => {
							if (mark.kind === "rect") {
								const badgeNum = rectMarks.findIndex((r) => r.id === mark.id) + 1;
								return (
									<div
										key={mark.id}
										style={{
											left: `${mark.x * 100}%`,
											top: `${mark.y * 100}%`,
											width: `${mark.width * 100}%`,
											height: `${mark.height * 100}%`,
											borderColor: mark.color,
										}}
										className="pointer-events-none absolute border-2 bg-feedback-error-subtle"
									>
										<span
											style={{ backgroundColor: mark.color }}
											className="absolute -top-8 -left-8 flex size-16 items-center justify-center rounded-full tr-text-metadata text-control-destructive-text"
										>
											{badgeNum}
										</span>
									</div>
								);
							}
							if (mark.kind === "redact") {
								return (
									<div
										key={mark.id}
										style={{
											left: `${mark.x * 100}%`,
											top: `${mark.y * 100}%`,
											width: `${mark.width * 100}%`,
											height: `${mark.height * 100}%`,
											backgroundColor: STUDIO_COLOR_SWATCHES[0],
										}}
										className={cn(
											"pointer-events-none absolute flex items-center justify-center rounded-xs border border-border-default text-control-primary-text tr-text-metadata",
											mark.style === "pixelate" ? "opacity-90" : "opacity-100",
										)}
									>
										{mark.style === "pixelate" ? "▓▓▓" : ""}
									</div>
								);
							}
							if (mark.kind === "text") {
								return (
									<div
										key={mark.id}
										style={{
											left: `${mark.x * 100}%`,
											top: `${mark.y * 100}%`,
											backgroundColor: mark.color,
										}}
										className="pointer-events-none absolute rounded-sm px-6 py-2 tr-text-metadata text-control-destructive-text"
									>
										{mark.text}
									</div>
								);
							}
							return null;
						})}

						{/* Crop box overlay */}
						{cropRect ? (
							<div
								style={{
									left: `${cropRect.x * 100}%`,
									top: `${cropRect.y * 100}%`,
									width: `${cropRect.width * 100}%`,
									height: `${cropRect.height * 100}%`,
								}}
								className="pointer-events-none absolute border-2 border-dashed border-primary bg-primary-subtle"
							/>
						) : null}

						{/* Draft rect for rect/redact/crop */}
						{draftRect &&
						(tool === "rect" || tool === "redact" || tool === "crop") &&
						draftRect.width > 0.005 &&
						draftRect.height > 0.005 ? (
							<div
								style={{
									left: `${draftRect.x * 100}%`,
									top: `${draftRect.y * 100}%`,
									width: `${draftRect.width * 100}%`,
									height: `${draftRect.height * 100}%`,
								}}
								className={cn(
									"pointer-events-none absolute border-2 border-dashed",
									tool === "crop"
										? "border-primary bg-primary-subtle"
										: "border-feedback-error bg-feedback-error-subtle",
								)}
							/>
						) : null}
					</div>
				</div>

				{rectMarks.length === 0 ? (
					<p className="text-center text-text-muted tr-text-metadata">
						{t("browser.annotateEmpty")}
					</p>
				) : (
					<ul className="flex flex-col gap-8">
						{rectMarks.map((region, index) => (
							<li key={region.id} className="flex items-center gap-8">
								<span
									style={{ backgroundColor: region.color }}
									className="flex size-20 shrink-0 items-center justify-center rounded-full tr-text-metadata text-control-destructive-text"
								>
									{index + 1}
								</span>
								<input
									value={region.note}
									aria-label={t("browser.annotateRegion", { index: index + 1 })}
									placeholder={t("browser.annotateNotePlaceholder")}
									onChange={(event) => {
										const nextNote = event.currentTarget.value;
										setMarks((prev) =>
											prev.map((item) =>
												item.id === region.id && item.kind === "rect"
													? { ...item, note: nextNote }
													: item,
											),
										);
									}}
									className={INPUT_CLASS}
								/>
								<IconButton
									icon={RiDeleteBinLine}
									label={t("common.delete")}
									variant="ghost"
									size="s"
									onClick={() => setMarks((prev) => prev.filter((item) => item.id !== region.id))}
								/>
							</li>
						))}
					</ul>
				)}
			</div>
		</div>
	);
}
export { RiCloseLine };
