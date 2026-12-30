import {
	type CanvasDrawCommand,
	type PresentationTheme,
	SLIDE_CANVAS_HEIGHT,
	SLIDE_CANVAS_WIDTH,
	type SlideCanvasElement,
	type SlideChartElement,
	type SlideData,
	type SlideElement,
	STUDIO_COLOR_SWATCHES,
} from "@thinkrail/contracts";
import { cn } from "@thinkrail/ui/utils";
import { memo, useEffect, useRef, useState } from "react";

const FALLBACK_SERIES = [
	STUDIO_COLOR_SWATCHES[2],
	STUDIO_COLOR_SWATCHES[4],
	STUDIO_COLOR_SWATCHES[7],
	STUDIO_COLOR_SWATCHES[12],
	STUDIO_COLOR_SWATCHES[6],
	STUDIO_COLOR_SWATCHES[9],
].filter((c): c is string => Boolean(c));

function drawCanvasCommands(
	ctx: CanvasRenderingContext2D,
	commands: readonly CanvasDrawCommand[],
	width: number,
	height: number,
	backgroundColor?: string,
): void {
	ctx.clearRect(0, 0, width, height);
	if (backgroundColor) {
		ctx.fillStyle = backgroundColor;
		ctx.fillRect(0, 0, width, height);
	}
	for (const cmd of commands) {
		ctx.save();
		if (cmd.op === "grid") {
			const step = Math.max(8, cmd.step || 32);
			ctx.strokeStyle = cmd.stroke || STUDIO_COLOR_SWATCHES[15] || "currentColor";
			ctx.globalAlpha = 0.35;
			ctx.lineWidth = 1;
			ctx.beginPath();
			for (let x = step; x < width; x += step) {
				ctx.moveTo(x, 0);
				ctx.lineTo(x, height);
			}
			for (let y = step; y < height; y += step) {
				ctx.moveTo(0, y);
				ctx.lineTo(width, y);
			}
			ctx.stroke();
		} else if (cmd.op === "rect") {
			ctx.beginPath();
			if (cmd.radius && cmd.radius > 0) {
				ctx.roundRect(cmd.x, cmd.y, cmd.w, cmd.h, cmd.radius);
			} else {
				ctx.rect(cmd.x, cmd.y, cmd.w, cmd.h);
			}
			if (cmd.fill) {
				ctx.fillStyle = cmd.fill;
				ctx.fill();
			}
			if (cmd.stroke) {
				ctx.strokeStyle = cmd.stroke;
				ctx.lineWidth = cmd.lineWidth ?? 2;
				ctx.stroke();
			}
		} else if (cmd.op === "circle") {
			ctx.beginPath();
			ctx.arc(cmd.cx, cmd.cy, cmd.r, 0, Math.PI * 2);
			if (cmd.fill) {
				ctx.fillStyle = cmd.fill;
				ctx.fill();
			}
			if (cmd.stroke) {
				ctx.strokeStyle = cmd.stroke;
				ctx.lineWidth = cmd.lineWidth ?? 2;
				ctx.stroke();
			}
		} else if (cmd.op === "line") {
			ctx.strokeStyle = cmd.stroke || STUDIO_COLOR_SWATCHES[2] || "currentColor";
			ctx.lineWidth = cmd.lineWidth ?? 2;
			if (cmd.dashed) ctx.setLineDash([6, 4]);
			ctx.beginPath();
			ctx.moveTo(cmd.x1, cmd.y1);
			ctx.lineTo(cmd.x2, cmd.y2);
			ctx.stroke();
		} else if (cmd.op === "arrow") {
			const stroke = cmd.stroke || STUDIO_COLOR_SWATCHES[2] || "currentColor";
			const lw = cmd.lineWidth ?? 2.5;
			const angle = Math.atan2(cmd.y2 - cmd.y1, cmd.x2 - cmd.x1);
			const len = Math.max(10, lw * 4);
			ctx.strokeStyle = stroke;
			ctx.fillStyle = stroke;
			ctx.lineWidth = lw;
			ctx.beginPath();
			ctx.moveTo(cmd.x1, cmd.y1);
			ctx.lineTo(cmd.x2, cmd.y2);
			ctx.stroke();
			ctx.beginPath();
			ctx.moveTo(cmd.x2, cmd.y2);
			ctx.lineTo(
				cmd.x2 - len * Math.cos(angle - Math.PI / 6),
				cmd.y2 - len * Math.sin(angle - Math.PI / 6),
			);
			ctx.lineTo(
				cmd.x2 - len * Math.cos(angle + Math.PI / 6),
				cmd.y2 - len * Math.sin(angle + Math.PI / 6),
			);
			ctx.closePath();
			ctx.fill();
		} else if (cmd.op === "polygon" && cmd.points.length >= 2) {
			ctx.beginPath();
			const first = cmd.points[0];
			if (first) {
				ctx.moveTo(first.x, first.y);
				for (let i = 1; i < cmd.points.length; i += 1) {
					const pt = cmd.points[i];
					if (pt) ctx.lineTo(pt.x, pt.y);
				}
			}
			ctx.closePath();
			if (cmd.fill) {
				ctx.fillStyle = cmd.fill;
				ctx.fill();
			}
			if (cmd.stroke) {
				ctx.strokeStyle = cmd.stroke;
				ctx.lineWidth = cmd.lineWidth ?? 2;
				ctx.stroke();
			}
		} else if (cmd.op === "text") {
			ctx.fillStyle = cmd.color || STUDIO_COLOR_SWATCHES[0] || "currentColor";
			ctx.font = `${cmd.fontWeight ?? 600} ${cmd.fontSize ?? 16}px sans-serif`;
			ctx.textAlign = cmd.align ?? "left";
			ctx.fillText(cmd.text, cmd.x, cmd.y);
		}
		ctx.restore();
	}
}

const CanvasElementView = memo(function CanvasElementView({ el }: { el: SlideCanvasElement }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		drawCanvasCommands(ctx, el.commands, el.width, el.height, el.backgroundColor);
	}, [el.commands, el.width, el.height, el.backgroundColor]);

	return (
		<canvas
			ref={canvasRef}
			width={Math.round(el.width)}
			height={Math.round(el.height)}
			className="block size-full"
		/>
	);
});

const ChartElementView = memo(function ChartElementView({
	el,
	theme,
}: {
	el: SlideChartElement;
	theme: PresentationTheme;
}) {
	const w = Math.max(200, Math.round(el.width));
	const h = Math.max(160, Math.round(el.height));
	const palette = [theme.primary, theme.secondary, theme.accent, ...FALLBACK_SERIES];
	const fg = el.textColor || theme.text;
	const muted = theme.mutedText;
	const titleOffset = el.title ? 34 : 12;

	if (el.chartType === "kpi") {
		const values = el.series[0]?.values ?? [];
		const count = Math.max(1, el.labels.length);
		const gap = 14;
		const cardW = (w - 32 - gap * (count - 1)) / count;
		const cardH = Math.max(60, h - titleOffset - 20);
		return (
			<svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} className="block size-full">
				{el.backgroundColor ? (
					<rect x="0" y="0" width={w} height={h} rx="12" fill={el.backgroundColor} />
				) : null}
				{el.title ? (
					<text x="16" y="24" fontSize="16" fontWeight="700" fill={fg}>
						{el.title}
					</text>
				) : null}
				{el.labels.map((label, i) => {
					const x = 16 + i * (cardW + gap);
					const color = palette[i % palette.length] ?? theme.primary;
					return (
						<g key={`${label}-${i}`}>
							<rect
								x={x}
								y={titleOffset}
								width={cardW}
								height={cardH}
								rx="12"
								fill={theme.surface}
								stroke={theme.border}
							/>
							<text
								x={x + 18}
								y={titleOffset + cardH * 0.52}
								fontSize={Math.min(44, Math.max(22, Math.round(cardW * 0.2)))}
								fontWeight="800"
								fill={color}
							>
								{values[i] ?? 0}
								{el.unit ?? ""}
							</text>
							<text x={x + 18} y={titleOffset + cardH * 0.8} fontSize="14" fill={muted}>
								{label}
							</text>
						</g>
					);
				})}
			</svg>
		);
	}

	if (el.chartType === "pie" || el.chartType === "donut") {
		const values = el.series[0]?.values ?? [];
		const total = values.reduce((acc, v) => acc + Math.max(0, v), 0) || 1;
		const cx = w * 0.36;
		const cy = titleOffset + (h - titleOffset) / 2;
		const r = Math.min(w * 0.28, (h - titleOffset) * 0.42);
		const slices: Array<{ d: string; color: string; key: string }> = [];
		let angle = -Math.PI / 2;
		values.forEach((v, i) => {
			const sweep = (Math.max(0, v) / total) * Math.PI * 2;
			const x1 = cx + r * Math.cos(angle);
			const y1 = cy + r * Math.sin(angle);
			const x2 = cx + r * Math.cos(angle + sweep);
			const y2 = cy + r * Math.sin(angle + sweep);
			const large = sweep > Math.PI ? 1 : 0;
			slices.push({
				d: `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`,
				color: palette[i % palette.length] ?? theme.primary,
				key: `${i}`,
			});
			angle += sweep;
		});

		return (
			<svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} className="block size-full">
				{el.backgroundColor ? (
					<rect x="0" y="0" width={w} height={h} rx="12" fill={el.backgroundColor} />
				) : null}
				{el.title ? (
					<text x="16" y="24" fontSize="16" fontWeight="700" fill={fg}>
						{el.title}
					</text>
				) : null}
				{slices.map((s) => (
					<path key={s.key} d={s.d} fill={s.color} />
				))}
				{el.chartType === "donut" ? (
					<circle cx={cx} cy={cy} r={r * 0.54} fill={el.backgroundColor || theme.background} />
				) : null}
				{el.labels.map((label, i) => {
					const ly = titleOffset + 24 + i * 24;
					return (
						<g key={`${label}-${i}`}>
							<rect
								x={Math.round(w * 0.68)}
								y={ly - 11}
								width="12"
								height="12"
								rx="3"
								fill={palette[i % palette.length] ?? theme.primary}
							/>
							<text x={Math.round(w * 0.68) + 20} y={ly} fontSize="13" fill={fg}>
								{label}: {values[i] ?? 0}
								{el.unit ?? ""}
							</text>
						</g>
					);
				})}
			</svg>
		);
	}

	const padL = 48;
	const padR = 20;
	const padB = 38;
	const padT = titleOffset + 12;
	const plotW = Math.max(40, w - padL - padR);
	const plotH = Math.max(40, h - padT - padB);
	const allVals = el.series.flatMap((s) => s.values);
	const maxVal = Math.max(1, ...allVals);
	const count = Math.max(1, el.labels.length);
	const groupW = plotW / count;

	return (
		<svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} className="block size-full">
			{el.backgroundColor ? (
				<rect x="0" y="0" width={w} height={h} rx="12" fill={el.backgroundColor} />
			) : null}
			{el.title ? (
				<text x="16" y="24" fontSize="16" fontWeight="700" fill={fg}>
					{el.title}
				</text>
			) : null}
			{[0, 1, 2, 3, 4].map((step) => {
				const y = padT + plotH - (plotH * step) / 4;
				const tick = Math.round((maxVal * step) / 4);
				return (
					<g key={step}>
						<line
							x1={padL}
							y1={y}
							x2={padL + plotW}
							y2={y}
							stroke={theme.border}
							strokeOpacity="0.6"
						/>
						<text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill={muted}>
							{tick}
						</text>
					</g>
				);
			})}

			{el.chartType === "bar"
				? el.series.map((s, si) => {
						const color = s.color || palette[si % palette.length] || theme.primary;
						const barW = Math.max(8, (groupW * 0.72) / Math.max(1, el.series.length));
						return (
							<g key={`${s.name}-${si}`}>
								{s.values.map((v, i) => {
									const bh = Math.max(2, (Math.max(0, v) / maxVal) * plotH);
									const bx = padL + i * groupW + groupW * 0.14 + si * barW;
									const by = padT + plotH - bh;
									return (
										<g key={`${i}`}>
											<rect
												x={bx}
												y={by}
												width={Math.max(4, barW - 3)}
												height={bh}
												rx="4"
												fill={color}
											/>
											{el.showValues !== false ? (
												<text
													x={bx + (barW - 3) / 2}
													y={by - 5}
													textAnchor="middle"
													fontSize="11"
													fontWeight="600"
													fill={fg}
												>
													{v}
													{el.unit ?? ""}
												</text>
											) : null}
										</g>
									);
								})}
							</g>
						);
					})
				: el.series.map((s, si) => {
						const color = s.color || palette[si % palette.length] || theme.primary;
						const pts = s.values.map((v, i) => ({
							x: padL + i * groupW + groupW / 2,
							y: padT + plotH - (Math.max(0, v) / maxVal) * plotH,
						}));
						const linePts = pts.map((p) => `${p.x},${p.y}`).join(" ");
						const first = pts[0];
						const last = pts[pts.length - 1];
						return (
							<g key={`${s.name}-${si}`}>
								{el.chartType === "area" && first && last ? (
									<polygon
										points={`${first.x},${padT + plotH} ${linePts} ${last.x},${padT + plotH}`}
										fill={color}
										fillOpacity="0.18"
									/>
								) : null}
								<polyline
									points={linePts}
									fill="none"
									stroke={color}
									strokeWidth="3"
									strokeLinecap="round"
									strokeLinejoin="round"
								/>
								{pts.map((p, idx) => (
									<circle key={idx} cx={p.x} cy={p.y} r="4.5" fill={color} />
								))}
							</g>
						);
					})}

			{el.labels.map((label, i) => (
				<text
					key={`${label}-${i}`}
					x={padL + i * groupW + groupW / 2}
					y={padT + plotH + 20}
					textAnchor="middle"
					fontSize="11"
					fill={muted}
				>
					{label.slice(0, 14)}
				</text>
			))}
		</svg>
	);
});

export interface SlideRendererProps {
	slide: SlideData;
	theme: PresentationTheme;
	scale: number;
	interactive?: boolean;
	selectedId?: string | null;
	animate?: boolean;
	onSelectElement?: (id: string | null) => void;
	onChangeElement?: (id: string, patch: Partial<SlideElement>) => void;
}

function sanitizeSvg(markup: string): string {
	return markup
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

export const SlideRenderer = memo(function SlideRenderer({
	slide,
	theme,
	scale,
	interactive = false,
	selectedId = null,
	animate = false,
	onSelectElement,
	onChangeElement,
}: SlideRendererProps) {
	const [editingTextId, setEditingTextId] = useState<string | null>(null);
	const dragRef = useRef<{
		id: string;
		mode: "move" | "resize";
		startX: number;
		startY: number;
		origX: number;
		origY: number;
		origW: number;
		origH: number;
	} | null>(null);

	const bg = slide.backgroundColor || theme.background;
	const sorted = [...slide.elements].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));

	return (
		<div
			style={{
				width: `${SLIDE_CANVAS_WIDTH * scale}px`,
				height: `${SLIDE_CANVAS_HEIGHT * scale}px`,
			}}
			className="relative shrink-0 overflow-hidden rounded-md shadow-sm"
		>
			<div
				style={{
					width: `${SLIDE_CANVAS_WIDTH}px`,
					height: `${SLIDE_CANVAS_HEIGHT}px`,
					transform: `scale(${scale})`,
					transformOrigin: "top left",
					backgroundColor: bg,
					fontFamily: theme.bodyFont,
				}}
				onPointerDown={(e) => {
					if (!interactive) return;
					if (e.target === e.currentTarget) {
						setEditingTextId(null);
						onSelectElement?.(null);
					}
				}}
				onPointerMove={(e) => {
					const drag = dragRef.current;
					if (!drag || !interactive || !onChangeElement) return;
					const dx = (e.clientX - drag.startX) / Math.max(0.1, scale);
					const dy = (e.clientY - drag.startY) / Math.max(0.1, scale);
					if (drag.mode === "move") {
						onChangeElement(drag.id, {
							x: Math.round(drag.origX + dx),
							y: Math.round(drag.origY + dy),
						});
					} else {
						onChangeElement(drag.id, {
							width: Math.max(40, Math.round(drag.origW + dx)),
							height: Math.max(28, Math.round(drag.origH + dy)),
						});
					}
				}}
				onPointerUp={() => {
					dragRef.current = null;
				}}
				className="relative select-none overflow-hidden"
			>
				{sorted.map((el) => {
					const selected = interactive && selectedId === el.id;
					const isEditingText = interactive && editingTextId === el.id && el.type === "text";
					const animClass =
						animate && el.animation && el.animation !== "none"
							? el.animation === "rise"
								? "animate-in fade-in slide-in-from-bottom-4 duration-500"
								: el.animation === "scale"
									? "animate-in fade-in zoom-in-95 duration-500"
									: el.animation === "slide-left"
										? "animate-in fade-in slide-in-from-right-4 duration-500"
										: "animate-in fade-in duration-500"
							: "";

					return (
						<div
							key={el.id}
							role="application"
							style={{
								left: `${el.x}px`,
								top: `${el.y}px`,
								width: `${el.width}px`,
								height: `${el.height}px`,
								opacity: el.opacity ?? 1,
								transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
								zIndex: el.zIndex ?? 1,
							}}
							onPointerDown={(e) => {
								if (!interactive || isEditingText) return;
								e.stopPropagation();
								onSelectElement?.(el.id);
								dragRef.current = {
									id: el.id,
									mode: "move",
									startX: e.clientX,
									startY: e.clientY,
									origX: el.x,
									origY: el.y,
									origW: el.width,
									origH: el.height,
								};
							}}
							onDoubleClick={(e) => {
								if (!interactive || el.type !== "text") return;
								e.stopPropagation();
								setEditingTextId(el.id);
							}}
							className={cn(
								"absolute box-border",
								animClass,
								interactive ? "cursor-move" : "",
								selected ? "ring-2 ring-focus-ring" : "",
							)}
						>
							{el.type === "text" ? (
								isEditingText ? (
									<textarea
										value={el.text}
										onChange={(e) =>
											onChangeElement?.(el.id, {
												text: e.currentTarget.value,
											} as Partial<SlideElement>)
										}
										onBlur={() => setEditingTextId(null)}
										style={{
											color:
												el.color ??
												(el.role === "subtitle" || el.role === "caption"
													? theme.mutedText
													: theme.text),
											backgroundColor: el.backgroundColor ?? "transparent",
											fontSize: `${el.fontSize ?? 18}px`,
											fontWeight: el.fontWeight ?? "normal",
											fontFamily:
												el.fontFamily ?? (el.role === "title" ? theme.headingFont : theme.bodyFont),
											textAlign: el.align ?? "left",
											fontStyle: el.italic ? "italic" : "normal",
											borderRadius: `${el.borderRadius ?? 0}px`,
										}}
										className="size-full resize-none border-0 p-8 outline-none"
									/>
								) : (
									<div
										style={{
											color:
												el.color ??
												(el.role === "subtitle" || el.role === "caption"
													? theme.mutedText
													: theme.text),
											backgroundColor: el.backgroundColor ?? "transparent",
											fontSize: `${el.fontSize ?? 18}px`,
											fontWeight: el.fontWeight ?? "normal",
											fontFamily:
												el.fontFamily ?? (el.role === "title" ? theme.headingFont : theme.bodyFont),
											textAlign: el.align ?? "left",
											fontStyle: el.italic ? "italic" : "normal",
											borderRadius: `${el.borderRadius ?? 0}px`,
											lineHeight: 1.35,
										}}
										className="size-full overflow-hidden whitespace-pre-wrap break-words p-8"
									>
										{el.bullets ? (
											<ul className="m-0 list-disc space-y-6 pl-24">
												{el.text.split(/\r?\n/).map((line, i) => (
													<li key={i}>{line.replace(/^[-*•]\s+/, "")}</li>
												))}
											</ul>
										) : (
											el.text
										)}
									</div>
								)
							) : el.type === "shape" ? (
								<div
									style={{
										backgroundColor: el.fill ?? "transparent",
										border: el.stroke ? `${el.strokeWidth ?? 2}px solid ${el.stroke}` : "none",
										borderRadius:
											el.shape === "ellipse"
												? "9999px"
												: el.shape === "roundRect"
													? `${el.borderRadius ?? 14}px`
													: "0px",
									}}
									className="size-full"
								/>
							) : el.type === "image" ? (
								<div
									style={{ borderRadius: `${el.borderRadius ?? 8}px` }}
									className="size-full overflow-hidden"
								>
									<img
										src={el.src}
										alt={el.alt ?? ""}
										draggable={false}
										style={{ objectFit: el.fit ?? "contain" }}
										className="block size-full"
									/>
								</div>
							) : el.type === "table" ? (
								<div className="size-full overflow-auto">
									<table
										style={{ fontSize: `${el.fontSize ?? 14}px` }}
										className="w-full border-collapse"
									>
										<thead>
											<tr>
												{el.headers.map((h, i) => (
													<th
														key={i}
														style={{
															backgroundColor: el.headerBg ?? theme.primary,
															color: el.headerColor ?? STUDIO_COLOR_SWATCHES[17],
															borderColor: el.borderColor ?? theme.border,
															fontWeight: 600,
														}}
														className="border px-12 py-8 text-left"
													>
														{h}
													</th>
												))}
											</tr>
										</thead>
										<tbody>
											{el.rows.map((row, ri) => (
												<tr key={ri}>
													{row.map((cell, ci) => (
														<td
															key={ci}
															style={{
																backgroundColor:
																	ri % 2 === 0
																		? (el.rowBg ?? theme.surface)
																		: (el.altRowBg ?? theme.background),
																color: el.textColor ?? theme.text,
																borderColor: el.borderColor ?? theme.border,
															}}
															className="border px-12 py-8"
														>
															{cell}
														</td>
													))}
												</tr>
											))}
										</tbody>
									</table>
								</div>
							) : el.type === "chart" ? (
								<ChartElementView el={el} theme={theme} />
							) : el.type === "svg" ? (
								<div
									className="size-full overflow-hidden [&>svg]:size-full"
									dangerouslySetInnerHTML={{ __html: sanitizeSvg(el.markup) }}
								/>
							) : el.type === "canvas" ? (
								<CanvasElementView el={el} />
							) : (
								<iframe
									title={el.title || "Embedded Frame"}
									src={el.url}
									srcDoc={el.url ? undefined : el.html}
									sandbox="allow-scripts allow-same-origin"
									className={cn(
										"size-full rounded-sm border border-border-default",
										interactive ? "pointer-events-none" : "",
									)}
								/>
							)}

							{selected ? (
								<div
									onPointerDown={(e) => {
										e.stopPropagation();
										dragRef.current = {
											id: el.id,
											mode: "resize",
											startX: e.clientX,
											startY: e.clientY,
											origX: el.x,
											origY: el.y,
											origW: el.width,
											origH: el.height,
										};
									}}
									className="absolute -right-6 -bottom-6 size-12 cursor-nwse-resize rounded-xs border border-control-primary-text bg-control-primary-bg"
								/>
							) : null}
						</div>
					);
				})}
			</div>
		</div>
	);
});
