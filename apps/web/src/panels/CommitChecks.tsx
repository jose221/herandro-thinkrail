import {
	RiCheckboxBlankCircleLine,
	RiCheckboxCircleFill,
	RiCloseCircleFill,
	RiErrorWarningFill,
	RiExternalLinkLine,
	RiLoader4Line,
	RiSubtractLine,
} from "@remixicon/react";
import type { GitCommitCheck, GitCommitChecks } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { cn } from "@thinkrail/ui/utils";

const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);

type CheckTone = {
	icon: typeof RiCheckboxCircleFill;
	className: string;
	chip: string;
};

function toneFor(check: GitCommitCheck): CheckTone {
	if (check.status !== "completed") {
		return {
			icon: RiLoader4Line,
			className: "animate-spin text-feedback-warning",
			chip: "bg-feedback-warning-subtle text-feedback-warning",
		};
	}
	if (check.conclusion === "action_required") {
		return {
			icon: RiErrorWarningFill,
			className: "text-feedback-warning",
			chip: "bg-feedback-warning-subtle text-feedback-warning",
		};
	}
	if (check.conclusion && FAILED.has(check.conclusion)) {
		return {
			icon: RiCloseCircleFill,
			className: "text-feedback-error",
			chip: "bg-feedback-error-subtle text-feedback-error",
		};
	}
	if (check.conclusion === "success") {
		return {
			icon: RiCheckboxCircleFill,
			className: "text-feedback-success",
			chip: "bg-feedback-success-subtle text-feedback-success",
		};
	}
	if (check.conclusion === "skipped") {
		return {
			icon: RiSubtractLine,
			className: "text-text-subtle",
			chip: "bg-control-bg text-text-muted",
		};
	}
	return {
		icon: RiCheckboxBlankCircleLine,
		className: "text-text-muted",
		chip: "bg-control-bg text-text-muted",
	};
}

function duration(check: GitCommitCheck): string | null {
	const start = check.startedAt ? Date.parse(check.startedAt) : Number.NaN;
	const end = check.completedAt ? Date.parse(check.completedAt) : Number.NaN;
	if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
	const seconds = Math.max(1, Math.round((end - start) / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function CommitChecks({
	checks,
	loading,
}: {
	checks: GitCommitChecks | null;
	loading: boolean;
}) {
	const t = useT();
	if (loading) {
		return (
			<div
				data-testid="git-commit-checks-loading"
				className="mt-8 flex items-center gap-8 rounded-md border border-border-default bg-container-sidebar-bg px-12 py-8 tr-text-metadata text-text-muted"
			>
				<RiLoader4Line className="size-16 shrink-0 animate-spin" aria-hidden="true" />
				<span>{t("git.checks.loading")}</span>
			</div>
		);
	}
	if (!checks) return null;
	if (checks.checks.length === 0) {
		return (
			<div
				data-testid="git-commit-checks"
				data-state="none"
				className="mt-8 flex items-center gap-8 rounded-md border border-border-default bg-container-sidebar-bg px-12 py-8 tr-text-metadata text-text-muted"
			>
				<RiCheckboxBlankCircleLine className="size-16 shrink-0" aria-hidden="true" />
				<span>{t("git.checks.none")}</span>
			</div>
		);
	}

	const passed = checks.checks.filter((check) => check.conclusion === "success").length;
	const failed = checks.checks.filter(
		(check) => check.conclusion !== undefined && FAILED.has(check.conclusion),
	).length;
	const stateTone =
		checks.state === "failure"
			? "bg-feedback-error-subtle text-feedback-error"
			: checks.state === "pending"
				? "bg-feedback-warning-subtle text-feedback-warning"
				: "bg-feedback-success-subtle text-feedback-success";
	const stateLabel =
		checks.state === "failure"
			? t("git.checks.stateFailure")
			: checks.state === "pending"
				? t("git.checks.statePending")
				: t("git.checks.stateSuccess");
	const stateIcon =
		checks.state === "failure"
			? RiCloseCircleFill
			: checks.state === "pending"
				? RiLoader4Line
				: RiCheckboxCircleFill;
	const StateIcon = stateIcon;
	const visible = checks.checks.slice(0, 8);

	return (
		<section
			className="mt-8 flex flex-col gap-6"
			data-testid="git-commit-checks"
			data-state={checks.state}
		>
			<header className="flex min-w-0 items-center gap-8">
				<span
					className={cn(
						"flex size-24 shrink-0 items-center justify-center rounded-full",
						stateTone,
					)}
				>
					<StateIcon
						className={cn("size-16", checks.state === "pending" ? "animate-spin" : "")}
						aria-hidden="true"
					/>
				</span>
				<div className="flex min-w-0 flex-1 flex-col">
					<span className="tr-title-compact text-text-default">{t("git.checks.title")}</span>
					<span className="truncate tr-text-metadata text-text-subtle">
						{t("git.checks.summary", { passed, total: checks.checks.length })}
					</span>
				</div>
				<span className={cn("shrink-0 rounded-full px-8 py-2 tr-text-metadata", stateTone)}>
					{stateLabel}
				</span>
				{failed > 0 ? (
					<span className="shrink-0 tabular-nums tr-text-metadata text-feedback-error">
						{t("git.checks.failedCount", { count: failed })}
					</span>
				) : null}
			</header>
			<ul className="flex flex-col gap-2">
				{visible.map((check, index) => {
					const tone = toneFor(check);
					const Icon = tone.icon;
					const took = duration(check);
					const body = (
						<>
							<Icon className={cn("size-16 shrink-0", tone.className)} aria-hidden="true" />
							<span className="min-w-0 flex-1 truncate tr-text-metadata text-text-default">
								{check.name}
							</span>
							{took ? (
								<span className="shrink-0 tabular-nums tr-text-metadata text-text-subtle">
									{took}
								</span>
							) : null}
							{check.url ? (
								<RiExternalLinkLine
									className="size-12 shrink-0 text-text-subtle opacity-0 transition-opacity group-hover:opacity-100"
									aria-hidden="true"
								/>
							) : null}
						</>
					);
					return (
						<li key={`${check.name}:${index}`}>
							{check.url ? (
								<button
									type="button"
									title={check.app ? `${check.name} · ${check.app}` : check.name}
									onClick={() => window.open(check.url, "_blank", "noopener,noreferrer")}
									className="group flex w-full min-w-0 items-center gap-8 rounded-sm px-8 py-4 text-left transition-colors hover:bg-control-bg-hovered"
								>
									{body}
								</button>
							) : (
								<div
									title={check.app ? `${check.name} · ${check.app}` : check.name}
									className="flex w-full min-w-0 items-center gap-8 px-8 py-4"
								>
									{body}
								</div>
							)}
						</li>
					);
				})}
			</ul>
			{checks.checks.length > visible.length ? (
				<span className="px-8 tr-text-metadata text-text-subtle">
					{t("git.checks.more", { count: checks.checks.length - visible.length })}
				</span>
			) : null}
		</section>
	);
}
