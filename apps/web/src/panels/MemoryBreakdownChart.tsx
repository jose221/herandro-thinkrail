import type { MonitoredProcess, SandboxUsage } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useState } from "react";

type BreakdownChartMode = "donut" | "pie" | "bar";

interface BreakdownSlice {
	id: string;
	label: string;
	bytes: number;
	fillClass: string;
	dotClass: string;
}

const THREE_GB = 3 * 1024 * 1024 * 1024;

function formatRam(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
	return `${mb.toFixed(1)} MB`;
}

function buildSlices(
	processes: MonitoredProcess[],
	sandboxes: SandboxUsage[],
	labels: Record<string, string>,
): BreakdownSlice[] {
	const sums = {
		host: 0,
		voice: 0,
		android: 0,
		sandbox: 0,
		devServer: 0,
		terminal: 0,
		other: 0,
	};

	for (const p of processes) {
		if (p.kind === "host") sums.host += p.rssBytes;
		else if (p.kind === "voice") sums.voice += p.rssBytes;
		else if (p.kind === "android") sums.android += p.rssBytes;
		else if (p.kind === "dev-server") sums.devServer += p.rssBytes;
		else if (p.kind === "terminal") sums.terminal += p.rssBytes;
		else sums.other += p.rssBytes;
	}
	for (const s of sandboxes) {
		sums.sandbox += s.cgroup.memoryBytes;
	}

	const raw: BreakdownSlice[] = [
		{
			id: "host",
			label: labels.host ?? "Host",
			bytes: sums.host,
			fillClass: "fill-primary",
			dotClass: "bg-primary",
		},
		{
			id: "voice",
			label: labels.voice ?? "Voice / TTS",
			bytes: sums.voice,
			fillClass: "fill-feedback-warning",
			dotClass: "bg-feedback-warning",
		},
		{
			id: "sandbox",
			label: labels.sandbox ?? "Sandboxes",
			bytes: sums.sandbox,
			fillClass: "fill-series-6",
			dotClass: "bg-series-6",
		},
		{
			id: "android",
			label: labels.android ?? "Android",
			bytes: sums.android,
			fillClass: "fill-series-4",
			dotClass: "bg-series-4",
		},
		{
			id: "devServer",
			label: labels.devServer ?? "Dev server",
			bytes: sums.devServer,
			fillClass: "fill-series-2",
			dotClass: "bg-series-2",
		},
		{
			id: "terminal",
			label: labels.terminal ?? "Terminal",
			bytes: sums.terminal,
			fillClass: "fill-series-5",
			dotClass: "bg-series-5",
		},
		{
			id: "other",
			label: labels.other ?? "Other",
			bytes: sums.other,
			fillClass: "fill-text-subtle",
			dotClass: "bg-text-subtle",
		},
	];
	return raw.filter((s) => s.bytes > 0).sort((a, b) => b.bytes - a.bytes);
}

function arcPath(
	cx: number,
	cy: number,
	r: number,
	startAngle: number,
	endAngle: number,
	innerR: number,
): string {
	const sweep = Math.min(endAngle - startAngle, Math.PI * 2 - 0.0001);
	const largeArc = sweep > Math.PI ? 1 : 0;
	const x1 = cx + r * Math.cos(startAngle);
	const y1 = cy + r * Math.sin(startAngle);
	const x2 = cx + r * Math.cos(startAngle + sweep);
	const y2 = cy + r * Math.sin(startAngle + sweep);
	if (innerR <= 0) {
		return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
	}
	const ix1 = cx + innerR * Math.cos(startAngle + sweep);
	const iy1 = cy + innerR * Math.sin(startAngle + sweep);
	const ix2 = cx + innerR * Math.cos(startAngle);
	const iy2 = cy + innerR * Math.sin(startAngle);
	return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2} ${iy2} Z`;
}

export function MemoryBreakdownChart({
	processes,
	sandboxes,
	scopeLabel,
}: {
	processes: MonitoredProcess[];
	sandboxes: SandboxUsage[];
	scopeLabel: string;
}) {
	const t = useT();
	const [mode, setMode] = useState<BreakdownChartMode>("donut");

	const slices = buildSlices(processes, sandboxes, {
		host: t("memory.kind.host"),
		voice: t("memory.kind.voice"),
		sandbox: t("memory.sandbox"),
		android: t("memory.kind.android"),
		devServer: t("memory.kind.devServer"),
		terminal: t("memory.kind.terminal"),
		other: t("memory.kind.other"),
	});
	const totalBytes = slices.reduce((sum, s) => sum + s.bytes, 0);
	const pctOf3Gb = Math.min(100, Math.round((totalBytes / THREE_GB) * 100));
	const overTarget = totalBytes > THREE_GB;

	if (totalBytes === 0) return null;

	let angle = -Math.PI / 2;
	const arcs = slices.map((slice) => {
		const sweep = (slice.bytes / totalBytes) * Math.PI * 2;
		const start = angle;
		angle += sweep;
		return { slice, start, end: angle };
	});

	return (
		<section
			data-testid="memory-ecosystem-breakdown"
			className="flex min-w-0 flex-col gap-8 rounded-md bg-sunken p-12"
		>
			<div className="flex flex-wrap items-center justify-between gap-8">
				<div className="flex flex-col gap-2">
					<h3 className="tr-text-eyebrow text-text-muted">{t("memory.ecosystem.title")}</h3>
					<div className="flex flex-wrap items-baseline gap-6">
						<span className="tr-title-compact tabular-nums text-text-default">
							{formatRam(totalBytes)}
						</span>
						<span className="tr-text-metadata text-text-subtle">
							{scopeLabel} ·{" "}
							<span className={cn(overTarget ? "text-feedback-warning" : "text-primary")}>
								{t("memory.ecosystem.ofTarget", { pct: Math.round((totalBytes / THREE_GB) * 100) })}
							</span>
						</span>
					</div>
				</div>
				<div className="flex items-center gap-4">
					<Button
						variant={mode === "donut" ? "primary" : "ghost"}
						size="s"
						onClick={() => setMode("donut")}
					>
						{t("memory.ecosystem.chartDonut")}
					</Button>
					<Button
						variant={mode === "pie" ? "primary" : "ghost"}
						size="s"
						onClick={() => setMode("pie")}
					>
						{t("memory.ecosystem.chartPie")}
					</Button>
					<Button
						variant={mode === "bar" ? "primary" : "ghost"}
						size="s"
						onClick={() => setMode("bar")}
					>
						{t("memory.ecosystem.chartBar")}
					</Button>
				</div>
			</div>

			<progress
				value={pctOf3Gb}
				max={100}
				aria-label={t("memory.ecosystem.title")}
				className={cn(
					"h-4 w-full overflow-hidden rounded-full bg-control-bg",
					overTarget ? "accent-feedback-warning" : "accent-primary",
				)}
			/>

			{mode === "bar" ? (
				<div className="flex flex-col gap-6">
					{slices.map((slice) => {
						const pct = Math.max(2, Math.round((slice.bytes / totalBytes) * 100));
						return (
							<div key={slice.id} className="flex flex-col gap-2 tr-text-metadata">
								<div className="flex items-center justify-between gap-8">
									<span className="inline-flex items-center gap-6 text-text-default">
										<span className={cn("inline-block size-8 rounded-full", slice.dotClass)} />
										{slice.label}
									</span>
									<span className="tabular-nums text-text-muted">
										{formatRam(slice.bytes)} ({Math.round((slice.bytes / totalBytes) * 100)}%)
									</span>
								</div>
								<progress
									value={pct}
									max={100}
									className="h-4 w-full overflow-hidden rounded-full bg-control-bg accent-primary"
								/>
							</div>
						);
					})}
				</div>
			) : (
				<div className="flex flex-wrap items-center gap-16">
					<svg
						viewBox="0 0 100 100"
						className="size-120 shrink-0"
						role="img"
						aria-label={t("memory.ecosystem.title")}
					>
						{arcs.map(({ slice, start, end }) => (
							<path
								key={slice.id}
								d={arcPath(50, 50, 44, start, end, mode === "donut" ? 24 : 0)}
								className={slice.fillClass}
							>
								<title>{`${slice.label}: ${formatRam(slice.bytes)} (${Math.round((slice.bytes / totalBytes) * 100)}%)`}</title>
							</path>
						))}
						{mode === "donut" ? (
							<text
								x="50"
								y="53"
								textAnchor="middle"
								className="fill-text-default tr-text-metadata tabular-nums"
							>
								{formatRam(totalBytes)}
							</text>
						) : null}
					</svg>
					<ul className="flex min-w-0 flex-1 flex-col gap-6 tr-text-metadata">
						{slices.map((slice) => (
							<li key={slice.id} className="flex items-center justify-between gap-8">
								<span className="inline-flex min-w-0 items-center gap-6 text-text-default">
									<span
										className={cn("inline-block size-8 shrink-0 rounded-full", slice.dotClass)}
									/>
									<span className="truncate">{slice.label}</span>
								</span>
								<span className="shrink-0 tabular-nums text-text-muted">
									{formatRam(slice.bytes)} · {Math.round((slice.bytes / totalBytes) * 100)}%
								</span>
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
}
