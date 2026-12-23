import {
	RiCheckboxBlankCircleLine,
	RiCheckboxCircleFill,
	RiCheckLine,
	RiCloseCircleLine,
	RiErrorWarningLine,
	RiLoader4Line,
	RiRefreshLine,
	RiTimeLine,
} from "@remixicon/react";
import type { AcpPlanEntry, AcpToolCallSummary } from "@thinkrail/contracts";
import { ACP_PROTOCOL_VERSION } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useMemo, useSyncExternalStore } from "react";
import { useAppStore } from "../store";
import {
	formatCompactCount,
	formatQuotaReset,
	quotaBar,
	quotaPercent,
	quotaRemainingClass,
	quotaWindowBadge,
	useAcpClientQuotas,
} from "./AcpHeaderQuota";
import { useAcpStore } from "./acpStore";
import { getAcpUsageSummary, subscribeAcpUsageLedger } from "./acpUsageLedger";
import { acpSessionStateKey } from "./sessionState";

function PlanStatusIcon({ status }: { status: AcpPlanEntry["status"] }) {
	if (status === "completed") {
		return <RiCheckboxCircleFill className="size-14 shrink-0 text-feedback-success" aria-hidden />;
	}
	if (status === "in_progress") {
		return (
			<RiLoader4Line
				className="size-14 shrink-0 animate-spin text-feedback-info motion-reduce:animate-none"
				aria-hidden
			/>
		);
	}
	return <RiCheckboxBlankCircleLine className="size-14 shrink-0 text-text-subtle" aria-hidden />;
}

export function AcpPlanRailPane({ sessionId }: { sessionId: string }) {
	const t = useT();
	const plan = useAcpStore((state) => state.snapshotsBySession[sessionId]?.plan);
	const items = plan ?? [];
	const completedCount = items.filter((item) => item.status === "completed").length;

	if (items.length === 0) {
		return (
			<div
				data-testid="acp-plan-rail-empty"
				className="flex h-full items-center justify-center p-16 text-center text-text-muted tr-text-ui"
			>
				{t("shell.workbench.planRailEmpty")}
			</div>
		);
	}

	return (
		<div
			data-testid="acp-plan-rail"
			className="flex h-full min-h-0 flex-col gap-8 overflow-auto p-12"
		>
			<div className="flex items-center justify-between gap-8">
				<span className="tr-text-eyebrow text-text-muted">{t("acp.chat.plan")}</span>
				<span className="tabular-nums text-text-subtle tr-text-metadata">
					{`${completedCount} / ${items.length}`}
				</span>
			</div>
			<ul className="flex min-w-0 flex-col gap-4">
				{items.map((item, index) => (
					<li
						key={`${index}:${item.content}`}
						className="flex min-w-0 items-start gap-8 rounded-md bg-container-elevated-bg px-8 py-6"
					>
						<span className="mt-2">
							<PlanStatusIcon status={item.status} />
						</span>
						<div className="flex min-w-0 flex-1 flex-col gap-2">
							<span
								className={cn(
									"break-words tr-text-ui",
									item.status === "completed"
										? "text-text-muted line-through"
										: "text-text-default",
								)}
							>
								{item.content}
							</span>
							{item.priority === "high" ? (
								<span className="text-feedback-warning tr-text-metadata">{item.priority}</span>
							) : null}
						</div>
					</li>
				))}
			</ul>
		</div>
	);
}

export function AcpContextRailPane({ sessionId }: { sessionId: string }) {
	const t = useT();
	const snapshot = useAcpStore((state) => state.snapshotsBySession[sessionId]);
	const status = useAppStore((state) => state.status);
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const connectionGeneration = useAppStore((state) => state.connectionGeneration);
	const supported =
		status === "connected" && protocolVersion !== null && protocolVersion >= ACP_PROTOCOL_VERSION;
	const isRunning = snapshot?.summary.state === "running";
	const { quotas, accountPlan, loading, refresh } = useAcpClientQuotas(
		snapshot?.summary.clientId,
		connectionGeneration,
		supported && Boolean(snapshot),
		isRunning,
	);
	const clientId = snapshot?.summary.clientId;
	const usageTick = useSyncExternalStore(
		subscribeAcpUsageLedger,
		() =>
			clientId
				? `${getAcpUsageSummary(clientId).lastHour}:${getAcpUsageSummary(clientId).lastWeek}`
				: "",
		() => "",
	);
	const modelUsage = useMemo(
		() => (clientId && usageTick !== "" ? getAcpUsageSummary(clientId) : null),
		[clientId, usageTick],
	);

	if (!snapshot) {
		return (
			<div
				data-testid="acp-context-rail-empty"
				className="flex h-full items-center justify-center p-16 text-center text-text-muted tr-text-ui"
			>
				{t("acp.chat.loading")}
			</div>
		);
	}

	const usage = snapshot.usage;
	const contextPercent =
		usage && usage.size > 0 ? Math.max(0, Math.min(100, (usage.used / usage.size) * 100)) : null;

	return (
		<div
			data-testid="acp-context-rail"
			className="flex h-full min-h-0 flex-col gap-12 overflow-auto p-12"
		>
			{usage ? (
				<section className="flex flex-col gap-6 rounded-md bg-container-elevated-bg p-12">
					<div className="flex items-center justify-between gap-8">
						<span className="tr-text-eyebrow text-text-muted">{t("chat.header.context")}</span>
						<span className="tabular-nums text-text-default tr-code-text-small">
							{`${formatCompactCount(usage.used)} / ${formatCompactCount(usage.size)}`}
						</span>
					</div>
					{contextPercent !== null ? (
						<div className="flex items-center justify-between gap-8 tr-text-metadata text-text-muted">
							<span aria-hidden className="text-primary">
								{quotaBar(100 - contextPercent)}
							</span>
							<span className="tabular-nums">{`${contextPercent.toFixed(1)}%`}</span>
						</div>
					) : null}
					{usage.cost ? (
						<div className="flex items-center justify-between gap-8 tr-text-metadata text-text-muted">
							<span>{usage.cost.currency}</span>
							<span className="tabular-nums text-text-default">
								{usage.cost.amount.toLocaleString()}
							</span>
						</div>
					) : null}
				</section>
			) : null}

			{modelUsage && modelUsage.byModel.length > 0 ? (
				<section
					data-testid="acp-context-model-usage"
					className="flex flex-col gap-6 rounded-md bg-container-elevated-bg p-12"
				>
					<div className="flex items-center justify-between gap-8">
						<span className="tr-text-eyebrow text-text-muted">{t("acp.chat.model")}</span>
						<span className="tabular-nums text-text-subtle tr-code-text-small">
							{`~${formatCompactCount(modelUsage.lastHour)} / 1h · ~${formatCompactCount(modelUsage.lastWeek)} / 7d`}
						</span>
					</div>
					<ul className="flex flex-col gap-4">
						{modelUsage.byModel.map((row) => (
							<li
								key={row.model}
								className="flex items-center justify-between gap-8 tr-text-metadata"
							>
								<span className="truncate text-text-default">{row.model}</span>
								<span className="shrink-0 tabular-nums text-text-muted tr-code-text-small">
									{`~${formatCompactCount(row.hour)} · ~${formatCompactCount(row.week)}`}
								</span>
							</li>
						))}
					</ul>
				</section>
			) : null}

			{quotas.length > 0 ? (
				<section className="flex flex-col gap-6">
					<div className="flex items-center justify-between gap-8">
						<div className="flex min-w-0 items-center gap-6">
							<span className="tr-text-eyebrow text-text-muted">
								{t("settings.acp.quotasHeading")}
							</span>
							{accountPlan ? (
								<span className="truncate rounded-sm bg-container-elevated-bg px-6 py-2 tr-code-text-small text-text-muted">
									{accountPlan}
								</span>
							) : null}
						</div>
						<IconButton
							size="s"
							variant="ghost"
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
									className="flex min-w-0 flex-col gap-2 rounded-md bg-container-elevated-bg px-8 py-6"
								>
									<div className="flex items-center justify-between gap-8">
										<div className="flex min-w-0 items-center gap-6">
											<span className="truncate tr-text-ui text-text-default">{quota.label}</span>
											{badge ? (
												<span className="shrink-0 rounded-sm bg-control-bg px-4 py-2 tr-code-text-small text-text-muted">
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
												<span aria-hidden className={quotaRemainingClass(quota.remaining)}>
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
				</section>
			) : null}

			<section className="flex flex-col gap-6">
				<span className="tr-text-eyebrow text-text-muted">{snapshot.summary.clientName}</span>
				<dl className="flex flex-col gap-4 rounded-md bg-container-elevated-bg p-12 tr-text-metadata">
					<div className="flex items-center justify-between gap-8">
						<dt className="text-text-subtle">{t("acp.chat.subtitle")}</dt>
						<dd className="text-text-default">{t(acpSessionStateKey(snapshot.summary.state))}</dd>
					</div>
					{snapshot.currentMode ? (
						<div className="flex items-center justify-between gap-8">
							<dt className="text-text-subtle">{t("acp.chat.mode")}</dt>
							<dd className="truncate text-text-default">
								{snapshot.modes.find((mode) => mode.id === snapshot.currentMode)?.name ??
									snapshot.currentMode}
							</dd>
						</div>
					) : null}
					{snapshot.configOptions.map((option) => {
						const selected =
							option.options.find((choice) => choice.value === option.currentValue)?.name ??
							option.currentValue;
						return (
							<div key={option.id} className="flex items-center justify-between gap-8">
								<dt className="truncate text-text-subtle">{option.name}</dt>
								<dd className="truncate text-text-default">{selected}</dd>
							</div>
						);
					})}
				</dl>
			</section>

			{snapshot.availableCommands.length > 0 ? (
				<section className="flex flex-col gap-6">
					<span className="tr-text-eyebrow text-text-muted">{t("acp.chat.commands")}</span>
					<ul className="flex flex-col gap-4">
						{snapshot.availableCommands.map((command) => (
							<li
								key={command.name}
								className="flex flex-col gap-2 rounded-md bg-container-elevated-bg px-8 py-6"
							>
								<span className="tr-code-text-small text-text-default">{`/${command.name}`}</span>
								{command.description ? (
									<span className="break-words text-text-muted tr-text-metadata">
										{command.description}
									</span>
								) : null}
							</li>
						))}
					</ul>
				</section>
			) : null}
		</div>
	);
}

function ToolStatusIcon({ status }: { status: AcpToolCallSummary["status"] }) {
	if (status === "in-progress") {
		return (
			<RiLoader4Line
				className="size-14 shrink-0 animate-spin text-feedback-info motion-reduce:animate-none"
				aria-hidden
			/>
		);
	}
	if (status === "completed") {
		return <RiCheckLine className="size-14 shrink-0 text-feedback-success" aria-hidden />;
	}
	if (status === "failed") {
		return <RiCloseCircleLine className="size-14 shrink-0 text-feedback-error" aria-hidden />;
	}
	return <RiTimeLine className="size-14 shrink-0 text-text-subtle" aria-hidden />;
}

export function AcpResourcesRailPane({ sessionId }: { sessionId: string }) {
	const t = useT();
	const snapshot = useAcpStore((state) => state.snapshotsBySession[sessionId]);

	const sortedTools = useMemo(() => {
		const tools = snapshot?.toolCalls ?? [];
		const rank = (status: AcpToolCallSummary["status"]) =>
			status === "in-progress" ? 0 : status === "pending" ? 1 : status === "failed" ? 2 : 3;
		return [...tools].sort((a, b) => rank(a.status) - rank(b.status));
	}, [snapshot?.toolCalls]);

	if (!snapshot) {
		return (
			<div
				data-testid="acp-resources-rail-empty"
				className="flex h-full items-center justify-center p-16 text-center text-text-muted tr-text-ui"
			>
				{t("acp.chat.loading")}
			</div>
		);
	}

	const activeCount = sortedTools.filter(
		(tool) => tool.status === "in-progress" || tool.status === "pending",
	).length;
	const hasAttention = Boolean(snapshot.permission || snapshot.interaction);

	if (sortedTools.length === 0 && !hasAttention) {
		return (
			<div
				data-testid="acp-resources-rail-empty"
				className="flex h-full items-center justify-center p-16 text-center text-text-muted tr-text-ui"
			>
				{t("shell.workbench.resourcesRailEmpty")}
			</div>
		);
	}

	return (
		<div
			data-testid="acp-resources-rail"
			className="flex h-full min-h-0 flex-col gap-12 overflow-auto p-12"
		>
			{hasAttention ? (
				<section className="flex flex-col gap-6">
					<span className="tr-text-eyebrow text-feedback-warning">
						{t("acp.chat.state.needsInput")}
					</span>
					{snapshot.permission ? (
						<div className="flex items-start gap-8 rounded-md bg-container-elevated-bg px-8 py-6">
							<RiErrorWarningLine className="mt-2 size-14 shrink-0 text-feedback-warning" />
							<div className="flex min-w-0 flex-col gap-2">
								<span className="tr-text-ui text-text-default">
									{t("acp.chat.permission.title")}
								</span>
								<span className="break-words text-text-muted tr-text-metadata">
									{snapshot.permission.title}
								</span>
							</div>
						</div>
					) : null}
					{snapshot.interaction ? (
						<div className="flex items-start gap-8 rounded-md bg-container-elevated-bg px-8 py-6">
							<RiErrorWarningLine className="mt-2 size-14 shrink-0 text-feedback-warning" />
							<div className="flex min-w-0 flex-col gap-2">
								<span className="tr-text-ui text-text-default">{snapshot.interaction.title}</span>
								<span className="text-text-muted tr-text-metadata">
									{snapshot.interaction.kind}
								</span>
							</div>
						</div>
					) : null}
				</section>
			) : null}

			{sortedTools.length > 0 ? (
				<section className="flex min-w-0 flex-col gap-6">
					<div className="flex items-center justify-between gap-8">
						<span className="tr-text-eyebrow text-text-muted">{t("acp.chat.toolFallback")}</span>
						<span className="tabular-nums text-text-subtle tr-text-metadata">
							{activeCount > 0
								? `${activeCount} / ${sortedTools.length}`
								: String(sortedTools.length)}
						</span>
					</div>
					<ul className="flex min-w-0 flex-col gap-4">
						{sortedTools.map((tool) => (
							<li
								key={tool.id}
								className="flex min-w-0 items-start gap-8 rounded-md bg-container-elevated-bg px-8 py-6"
							>
								<span className="mt-2">
									<ToolStatusIcon status={tool.status} />
								</span>
								<div className="flex min-w-0 flex-1 flex-col gap-2">
									<span className="truncate tr-text-ui text-text-default">{tool.title}</span>
									{tool.kind ? (
										<span className="tr-text-metadata text-text-subtle">{tool.kind}</span>
									) : null}
								</div>
							</li>
						))}
					</ul>
				</section>
			) : null}
		</div>
	);
}
