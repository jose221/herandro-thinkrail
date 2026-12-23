import { RiRefreshLine } from "@remixicon/react";
import type { AcpAccountQuota, AcpSessionSnapshot } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@thinkrail/ui/popover";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getTransport } from "../transport";

const QUOTA_CACHE_TTL_MS = 120_000;
const QUOTA_REFRESH_MIN_GAP_MS = 30_000;

interface QuotaCacheEntry {
	quotas: AcpAccountQuota[];
	accountPlan?: string;
	fetchedAt: number;
	inFlight?: Promise<void>;
}

const quotaCache = new Map<string, QuotaCacheEntry>();

function cacheKey(generation: number, clientId: string): string {
	return `${generation}:${clientId}`;
}

export function quotaWindowBadge(window: string): string | null {
	if (/five\s*hour|5\s*h/i.test(window)) return "5h";
	if (/weekly|week/i.test(window)) return "7d";
	if (/daily|day|24\s*h/i.test(window)) return "24h";
	if (/month/i.test(window)) return "30d";
	return null;
}

function windowSortRank(window: string): number {
	const badge = quotaWindowBadge(window);
	if (badge === "5h") return 0;
	if (badge === "24h") return 1;
	if (badge === "7d") return 2;
	if (badge === "30d") return 3;
	return 4;
}

export function quotaPercent(remaining: string): number | null {
	const match = /-?\d+(\.\d+)?/.exec(remaining);
	if (!match) return null;
	const value = Number.parseFloat(match[0]);
	if (!Number.isFinite(value)) return null;
	return Math.max(0, Math.min(100, value));
}

export function quotaRemainingClass(remaining: string): string {
	const pct = quotaPercent(remaining);
	if (pct === null || pct >= 50) return "text-feedback-success";
	if (pct >= 20) return "text-feedback-warning";
	return "text-feedback-error";
}

export function quotaBar(percent: number): string {
	const clamped = Math.max(0, Math.min(100, percent));
	const filled = Math.max(0, Math.min(5, Math.round(clamped / 20)));
	return `${"▰".repeat(filled)}${"▱".repeat(5 - filled)}`;
}

export function formatCompactCount(value: number): string {
	if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
	if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
	return String(value);
}

export function formatQuotaReset(raw: string): string {
	const ms = Date.parse(raw);
	if (Number.isNaN(ms)) return raw;
	return new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(ms));
}

export function selectHeaderQuotas(
	quotas: readonly AcpAccountQuota[],
	activeModelHint?: string,
): AcpAccountQuota[] {
	if (quotas.length === 0) return [];
	const groups = new Map<string, AcpAccountQuota[]>();
	for (const quota of quotas) {
		const list = groups.get(quota.label) ?? [];
		list.push(quota);
		groups.set(quota.label, list);
	}
	let chosen: AcpAccountQuota[] = [...(groups.values().next().value ?? [])];
	if (activeModelHint && groups.size > 1) {
		const tokens = activeModelHint
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter((token) => token.length >= 3);
		let bestScore = 0;
		for (const [label, items] of groups) {
			const lowerLabel = label.toLowerCase();
			const score = tokens.reduce((sum, token) => sum + (lowerLabel.includes(token) ? 1 : 0), 0);
			if (score > bestScore) {
				bestScore = score;
				chosen = [...items];
			}
		}
	}
	return [...chosen]
		.sort((a, b) => windowSortRank(a.window) - windowSortRank(b.window))
		.slice(0, 2);
}

export function useAcpClientQuotas(
	clientId: string | undefined,
	generation: number,
	enabled: boolean,
	isRunning: boolean,
): {
	quotas: AcpAccountQuota[];
	accountPlan: string | undefined;
	loading: boolean;
	refresh: () => void;
} {
	const [quotas, setQuotas] = useState<AcpAccountQuota[]>([]);
	const [accountPlan, setAccountPlan] = useState<string | undefined>(undefined);
	const [loading, setLoading] = useState(false);
	const wasRunningRef = useRef(isRunning);
	const mountedRef = useRef(true);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const fetchQuotas = useCallback(
		async (force: boolean) => {
			if (!enabled || !clientId || generation <= 0) return;
			const key = cacheKey(generation, clientId);
			const existing = quotaCache.get(key);
			const now = Date.now();
			if (existing && !force && now - existing.fetchedAt < QUOTA_CACHE_TTL_MS) {
				if (mountedRef.current) {
					setQuotas(existing.quotas);
					setAccountPlan(existing.accountPlan);
				}
				return;
			}
			if (existing?.inFlight) {
				await existing.inFlight;
				const updated = quotaCache.get(key);
				if (updated && mountedRef.current) {
					setQuotas(updated.quotas);
					setAccountPlan(updated.accountPlan);
				}
				return;
			}
			if (mountedRef.current) setLoading(true);
			const promise = getTransport()
				.request("acp.client.check", { clientId })
				.then((result) => {
					const nextEntry: QuotaCacheEntry = {
						quotas: result.accountQuotas ?? [],
						...(result.accountPlan ? { accountPlan: result.accountPlan } : {}),
						fetchedAt: Date.now(),
					};
					quotaCache.set(key, nextEntry);
					if (mountedRef.current) {
						setQuotas(nextEntry.quotas);
						setAccountPlan(nextEntry.accountPlan);
					}
				})
				.catch(() => {
					const fallback: QuotaCacheEntry = {
						quotas: existing?.quotas ?? [],
						...(existing?.accountPlan ? { accountPlan: existing.accountPlan } : {}),
						fetchedAt: Date.now(),
					};
					quotaCache.set(key, fallback);
				})
				.finally(() => {
					const current = quotaCache.get(key);
					if (current) {
						delete current.inFlight;
					}
					if (mountedRef.current) setLoading(false);
				});
			quotaCache.set(key, {
				quotas: existing?.quotas ?? [],
				...(existing?.accountPlan ? { accountPlan: existing.accountPlan } : {}),
				fetchedAt: existing?.fetchedAt ?? 0,
				inFlight: promise,
			});
			await promise;
		},
		[clientId, enabled, generation],
	);

	useEffect(() => {
		void fetchQuotas(false);
	}, [fetchQuotas]);

	useEffect(() => {
		const finishedRun = wasRunningRef.current && !isRunning;
		wasRunningRef.current = isRunning;
		if (!finishedRun || !enabled || !clientId || generation <= 0) return;
		const existing = quotaCache.get(cacheKey(generation, clientId));
		if (!existing || Date.now() - existing.fetchedAt >= QUOTA_REFRESH_MIN_GAP_MS) {
			void fetchQuotas(true);
		}
	}, [clientId, enabled, fetchQuotas, generation, isRunning]);

	const refresh = useCallback(() => {
		void fetchQuotas(true);
	}, [fetchQuotas]);

	return { quotas, accountPlan, loading, refresh };
}

export function AcpHeaderTelemetry({
	clientId,
	generation,
	enabled,
	isRunning,
	usage,
	activeModelHint,
}: {
	clientId: string | undefined;
	generation: number;
	enabled: boolean;
	isRunning: boolean;
	usage: AcpSessionSnapshot["usage"] | undefined;
	activeModelHint?: string | undefined;
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const { quotas, accountPlan, loading, refresh } = useAcpClientQuotas(
		clientId,
		generation,
		enabled,
		isRunning,
	);

	const headerQuotas = useMemo(
		() => selectHeaderQuotas(quotas, activeModelHint),
		[activeModelHint, quotas],
	);

	const contextPercent =
		usage && usage.size > 0 ? Math.max(0, Math.min(100, (usage.used / usage.size) * 100)) : null;

	const hasAny = headerQuotas.length > 0 || Boolean(usage);
	if (!hasAny) return null;

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					data-testid="acp-header-telemetry"
					className="hidden shrink-0 items-center gap-4 rounded-sm px-6 py-2 whitespace-nowrap text-text-muted tr-text-metadata tabular-nums transition-colors hover:bg-control-bg-hovered hover:text-text-default focus-visible:focus-ring sm:inline-flex"
				>
					{headerQuotas.map((quota, index) => {
						const tag = quotaWindowBadge(quota.window) ?? quota.label;
						return (
							<span
								key={`${quota.label}:${quota.window}`}
								className="inline-flex items-center gap-4"
							>
								{index > 0 ? <span aria-hidden="true">·</span> : null}
								<span
									data-testid="acp-header-quota-item"
									className="inline-flex items-center gap-2"
								>
									<span>{tag}</span>
									<span className={quotaRemainingClass(quota.remaining)}>{quota.remaining}</span>
								</span>
							</span>
						);
					})}
					{headerQuotas.length > 0 && usage ? <span aria-hidden="true">·</span> : null}
					{usage?.cost ? (
						<span>
							{`${usage.cost.amount.toLocaleString()} ${usage.cost.currency}`}
							{contextPercent !== null ? " ·" : ""}
						</span>
					) : null}
					{contextPercent !== null ? (
						<span className="inline-flex items-center gap-4">
							<span aria-hidden="true" className="text-primary">
								{quotaBar(100 - contextPercent)}
							</span>
							<span>{`${Math.round(contextPercent)}%`}</span>
						</span>
					) : usage ? (
						<span>
							{t("acp.chat.usage", {
								used: formatCompactCount(usage.used),
								size: formatCompactCount(usage.size),
							})}
						</span>
					) : null}
				</button>
			</PopoverTrigger>
			<PopoverContent
				align="end"
				side="bottom"
				data-testid="acp-header-quota-popover"
				className="flex w-320 flex-col gap-8 p-8"
			>
				{quotas.length > 0 ? (
					<div className="flex min-w-0 flex-col gap-6">
						<div className="flex items-center justify-between gap-8">
							<div className="flex min-w-0 items-center gap-6">
								<span className="tr-text-label-pill text-text-muted">
									{t("settings.acp.quotasHeading")}
								</span>
								{accountPlan ? (
									<span className="truncate rounded-sm border border-border-default bg-container-content-bg px-6 py-2 tr-code-text-small text-text-muted">
										{accountPlan}
									</span>
								) : null}
							</div>
							<IconButton
								size="s"
								icon={RiRefreshLine}
								label={t("chat.modelPicker.refresh")}
								tooltip={t("chat.modelPicker.refresh")}
								disabled={loading}
								onClick={refresh}
								className={cn(loading && "[&_svg]:animate-spin")}
							/>
						</div>
						<div className="flex flex-col gap-4">
							{quotas.map((quota) => {
								const badge = quotaWindowBadge(quota.window);
								const pct = quotaPercent(quota.remaining);
								return (
									<div
										key={`${quota.label}:${quota.window}`}
										className="flex min-w-0 flex-col gap-2 rounded-sm border border-border-default bg-control-bg px-8 py-6"
									>
										<div className="flex items-center justify-between gap-8">
											<div className="flex min-w-0 items-center gap-6">
												<span className="truncate tr-text-ui text-text-default">{quota.label}</span>
												{badge ? (
													<span className="shrink-0 rounded-sm border border-border-default bg-container-content-bg px-4 py-2 tr-code-text-small text-text-muted">
														{badge}
													</span>
												) : null}
											</div>
											<span
												className={cn(
													"shrink-0 tr-code-text-small tabular-nums",
													quotaRemainingClass(quota.remaining),
												)}
											>
												{quota.remaining}
											</span>
										</div>
										<div className="flex flex-wrap items-center justify-between gap-4 tr-text-metadata text-text-muted">
											<span className="inline-flex items-center gap-6">
												{pct !== null ? (
													<span aria-hidden="true" className={quotaRemainingClass(quota.remaining)}>
														{quotaBar(pct)}
													</span>
												) : null}
												<span>{quota.window}</span>
											</span>
											{quota.resetsAt ? (
												<span>
													{t("settings.acp.resetsAt", {
														date: formatQuotaReset(quota.resetsAt),
													})}
												</span>
											) : null}
										</div>
									</div>
								);
							})}
						</div>
					</div>
				) : null}
				{usage ? (
					<div
						className={cn(
							"flex flex-col gap-4 tr-text-metadata text-text-muted",
							quotas.length > 0 && "border-t border-border-default pt-8",
						)}
					>
						<div className="flex items-center justify-between gap-8">
							<span className="text-text-default">{t("chat.header.context")}</span>
							<span className="tabular-nums">
								{`${formatCompactCount(usage.used)} / ${formatCompactCount(usage.size)}`}
							</span>
						</div>
						{contextPercent !== null ? (
							<div className="flex items-center justify-between gap-8">
								<span aria-hidden="true" className="text-primary">
									{quotaBar(100 - contextPercent)}
								</span>
								<span className="tabular-nums">{`${contextPercent.toFixed(1)}%`}</span>
							</div>
						) : null}
						{usage.cost ? (
							<div className="flex items-center justify-between gap-8">
								<span>{usage.cost.currency}</span>
								<span className="tabular-nums text-text-default">
									{usage.cost.amount.toLocaleString()}
								</span>
							</div>
						) : null}
					</div>
				) : null}
			</PopoverContent>
		</Popover>
	);
}
