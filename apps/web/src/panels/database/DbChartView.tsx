import { useT } from "@thinkrail/locales/react";
import { cn } from "@thinkrail/ui/utils";
import { useMemo, useState } from "react";
import { aggregateChartRows, type ChartAggregate, type ChartType } from "./queryTools";

const CHART_COLORS = [
	"var(--color-primary)",
	"var(--color-feedback-success)",
	"var(--color-feedback-warning)",
	"var(--color-feedback-error)",
	"var(--color-text-muted)",
	"var(--color-control-border-active)",
] as const;

const CHART_TYPES: readonly ChartType[] = ["bar", "line", "area", "pie", "donut", "scatter"];

export function DbChartView({
	columns,
	rows,
}: {
	columns: readonly { name: string }[];
	rows: readonly Record<string, unknown>[];
}) {
	const t = useT();
	const [chartType, setChartType] = useState<ChartType>("bar");
	const [xCol, setXCol] = useState<string>(() => columns[0]?.name ?? "");
	const [yCol, setYCol] = useState<string>(() => columns[1]?.name ?? columns[0]?.name ?? "");
	const [aggregate, setAggregate] = useState<ChartAggregate>("count");

	const activeX = columns.some((c) => c.name === xCol) ? xCol : (columns[0]?.name ?? "");
	const activeY = columns.some((c) => c.name === yCol)
		? yCol
		: (columns[1]?.name ?? columns[0]?.name ?? "");

	const points = useMemo(
		() => aggregateChartRows(rows, activeX, activeY, aggregate),
		[rows, activeX, activeY, aggregate],
	);

	const maxVal = useMemo(() => Math.max(1, ...points.map((p) => p.value)), [points]);
	const totalVal = useMemo(
		() => points.reduce((acc, p) => acc + Math.max(0, p.value), 0),
		[points],
	);

	const chartLabel = (type: ChartType) => {
		if (type === "bar") return t("db.chart.bar");
		if (type === "line") return t("db.chart.line");
		if (type === "area") return t("db.chart.area");
		if (type === "pie") return t("db.chart.pie");
		if (type === "donut") return t("db.chart.donut");
		return t("db.chart.scatter");
	};

	const selectClass =
		"h-control-s rounded-md bg-control-bg px-8 text-text-default tr-text-metadata hover:bg-control-bg-hovered focus-visible:focus-ring";

	const linePoints = points.map((p, idx) => ({
		...p,
		x: points.length === 1 ? 304 : 36 + (idx / (points.length - 1)) * 536,
		y: 186 - (p.value / maxVal) * 160,
	}));

	return (
		<div className="flex h-full min-h-0 flex-col gap-12 p-12">
			<div className="flex flex-wrap items-center gap-8 rounded-md bg-container-elevated-bg px-12 py-8">
				<div className="inline-flex flex-wrap items-center gap-2 rounded-md bg-container-workspace-bg p-2">
					{CHART_TYPES.map((type) => (
						<button
							key={type}
							type="button"
							onClick={() => setChartType(type)}
							className={cn(
								"rounded-sm px-8 py-4 tr-text-metadata transition-colors",
								chartType === type
									? "bg-control-bg text-text-default"
									: "text-text-muted hover:text-text-default",
							)}
						>
							{chartLabel(type)}
						</button>
					))}
				</div>

				<label className="flex items-center gap-6 text-text-muted tr-text-metadata">
					<span>{t("db.chart.xAxis")}</span>
					<select
						value={activeX}
						onChange={(e) => setXCol(e.currentTarget.value)}
						className={selectClass}
					>
						{columns.map((c) => (
							<option key={c.name} value={c.name}>
								{c.name}
							</option>
						))}
					</select>
				</label>

				<label className="flex items-center gap-6 text-text-muted tr-text-metadata">
					<span>{t("db.chart.aggregate")}</span>
					<select
						value={aggregate}
						onChange={(e) => setAggregate(e.currentTarget.value as ChartAggregate)}
						className={selectClass}
					>
						<option value="count">COUNT</option>
						<option value="sum">SUM</option>
						<option value="avg">AVG</option>
						<option value="min">MIN</option>
						<option value="max">MAX</option>
					</select>
				</label>

				{aggregate !== "count" ? (
					<label className="flex items-center gap-6 text-text-muted tr-text-metadata">
						<span>{t("db.chart.yAxis")}</span>
						<select
							value={activeY}
							onChange={(e) => setYCol(e.currentTarget.value)}
							className={selectClass}
						>
							{columns.map((c) => (
								<option key={c.name} value={c.name}>
									{c.name}
								</option>
							))}
						</select>
					</label>
				) : null}
			</div>

			<div className="flex min-h-0 flex-1 flex-col overflow-auto rounded-md bg-container-elevated-bg p-16">
				{points.length === 0 ? (
					<div className="flex h-full items-center justify-center text-text-subtle tr-text-ui">
						{t("db.chart.empty")}
					</div>
				) : chartType === "bar" ? (
					<div className="flex flex-col gap-8">
						{points.map((point) => (
							<div key={point.label} className="flex items-center gap-12 tr-text-metadata">
								<span className="w-128 shrink-0 truncate text-text-muted" title={point.label}>
									{point.label}
								</span>
								<div className="h-20 min-w-0 flex-1 overflow-hidden rounded-sm bg-control-bg">
									<div
										className="h-full rounded-sm bg-primary transition-all"
										style={{ width: `${Math.max(2, (point.value / maxVal) * 100)}%` }}
										title={`${point.label}: ${point.value}`}
									/>
								</div>
								<span className="w-56 shrink-0 text-right text-text-default tr-code-text">
									{point.value}
								</span>
							</div>
						))}
					</div>
				) : chartType === "line" || chartType === "area" || chartType === "scatter" ? (
					<div className="flex min-h-[240px] flex-1 flex-col gap-8">
						<svg
							viewBox="0 0 600 220"
							className="h-full max-h-[300px] w-full"
							role="img"
							aria-label={chartLabel(chartType)}
						>
							<line
								x1="28"
								y1="190"
								x2="580"
								y2="190"
								stroke="var(--color-border-muted)"
								strokeWidth="1"
							/>
							{chartType === "area" && linePoints.length > 1 ? (
								<polygon
									fill="var(--color-primary)"
									fillOpacity="0.18"
									points={`${linePoints[0]?.x ?? 36},190 ${linePoints
										.map((p) => `${p.x},${p.y}`)
										.join(" ")} ${linePoints[linePoints.length - 1]?.x ?? 572},190`}
								/>
							) : null}
							{(chartType === "line" || chartType === "area") && linePoints.length > 1 ? (
								<polyline
									fill="none"
									stroke="var(--color-primary)"
									strokeWidth="2.5"
									strokeLinejoin="round"
									strokeLinecap="round"
									points={linePoints.map((p) => `${p.x},${p.y}`).join(" ")}
								/>
							) : null}
							{linePoints.map((p, idx) => (
								<g key={p.label}>
									<circle
										cx={p.x}
										cy={p.y}
										r={chartType === "scatter" ? "6" : "4"}
										fill={CHART_COLORS[idx % CHART_COLORS.length]}
									>
										<title>{`${p.label}: ${p.value}`}</title>
									</circle>
								</g>
							))}
						</svg>
						<div className="flex flex-wrap gap-8 text-text-muted tr-text-metadata">
							{points.slice(0, 12).map((p) => (
								<span key={p.label} className="rounded-sm bg-control-bg px-6 py-2">
									{p.label}: <strong className="text-text-default">{p.value}</strong>
								</span>
							))}
						</div>
					</div>
				) : (
					<div className="flex flex-wrap items-center justify-center gap-24">
						<svg
							viewBox="0 0 220 220"
							className="size-200 shrink-0"
							role="img"
							aria-label={chartLabel(chartType)}
						>
							{(() => {
								let acc = 0;
								return points.map((p, idx) => {
									const ratio = totalVal > 0 ? Math.max(0, p.value) / totalVal : 0;
									const startAngle = acc * Math.PI * 2 - Math.PI / 2;
									acc += ratio;
									const endAngle = acc * Math.PI * 2 - Math.PI / 2;
									const x1 = 110 + 92 * Math.cos(startAngle);
									const y1 = 110 + 92 * Math.sin(startAngle);
									const x2 = 110 + 92 * Math.cos(endAngle);
									const y2 = 110 + 92 * Math.sin(endAngle);
									const large = ratio > 0.5 ? 1 : 0;
									const d =
										ratio >= 0.999
											? "M 110 18 A 92 92 0 1 1 109.99 18 Z"
											: `M 110 110 L ${x1} ${y1} A 92 92 0 ${large} 1 ${x2} ${y2} Z`;
									return (
										<path key={p.label} d={d} fill={CHART_COLORS[idx % CHART_COLORS.length]}>
											<title>{`${p.label}: ${p.value} (${Math.round(ratio * 100)}%)`}</title>
										</path>
									);
								});
							})()}
							{chartType === "donut" ? (
								<circle cx="110" cy="110" r="46" fill="var(--color-container-elevated-bg)" />
							) : null}
							{chartType === "donut" ? (
								<text
									x="110"
									y="114"
									textAnchor="middle"
									fill="var(--color-text-default)"
									fontSize="14"
									fontWeight="600"
								>
									{totalVal}
								</text>
							) : null}
						</svg>
						<div className="flex min-w-160 flex-col gap-6 tr-text-metadata">
							{points.map((p, idx) => {
								const pct = totalVal > 0 ? Math.round((p.value / totalVal) * 100) : 0;
								return (
									<div key={p.label} className="flex items-center gap-8">
										<span
											className="size-10 shrink-0 rounded-xs"
											style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
										/>
										<span className="max-w-160 truncate text-text-default">{p.label}</span>
										<span className="ml-auto text-text-muted tr-code-text">
											{p.value} ({pct}%)
										</span>
									</div>
								);
							})}
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
