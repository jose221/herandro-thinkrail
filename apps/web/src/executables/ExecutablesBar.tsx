import {
	RiCheckLine,
	RiComputerLine,
	RiErrorWarningLine,
	RiLoader4Line,
	RiRobot2Line,
	RiShieldCheckLine,
	RiStopLine,
	RiTerminalBoxLine,
} from "@remixicon/react";
import {
	FILE_EXECUTABLES_PROTOCOL_VERSION,
	type FileExecutableEvent,
	WS_CHANNELS,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@thinkrail/ui/dropdown-menu";
import { cn } from "@thinkrail/ui/utils";
import { useEffect } from "react";
import { fileName } from "@/lib";
import { SettingsSection, useAppStore } from "@/store";
import { getTransport } from "@/transport";
import { loadExecutables, openExecutableRunTerminal, stopExecutableRun } from "./actions";
import { supportsFileExecutables, useExecutablesStore, workspaceExecutablesState } from "./store";

const subscriptions = new Map<string, { count: number; unsubscribe: () => void }>();

export function useExecutablesSubscription(workspaceId: string | null): void {
	const supported = useAppStore(
		(s) => s.protocolVersion !== null && s.protocolVersion >= FILE_EXECUTABLES_PROTOCOL_VERSION,
	);
	useEffect(() => {
		if (!supported || !workspaceId) return;
		let entry = subscriptions.get(workspaceId);
		if (!entry) {
			void loadExecutables(workspaceId);
			const unsubscribe = getTransport().subscribe(WS_CHANNELS.fileExecutablesEvent, (raw) => {
				const event = raw as FileExecutableEvent | null;
				if (!event || typeof event.workspaceId !== "string") return;
				useExecutablesStore.getState().applyEvent(event);
				if (event.kind === "job" && event.job.status === "completed") {
					void loadExecutables(event.workspaceId);
				}
			});
			entry = { count: 0, unsubscribe };
			subscriptions.set(workspaceId, entry);
		}
		entry.count += 1;
		return () => {
			const current = subscriptions.get(workspaceId);
			if (!current) return;
			current.count -= 1;
			if (current.count <= 0) {
				current.unsubscribe();
				subscriptions.delete(workspaceId);
			}
		};
	}, [supported, workspaceId]);
}

export function RunStatusIcon({
	status,
	className,
}: {
	status: import("@thinkrail/contracts").FileExecutableRunStatus;
	className?: string;
}) {
	if (status === "starting" || status === "running") {
		return (
			<RiLoader4Line
				className={cn(
					"shrink-0 animate-spin text-feedback-info motion-reduce:animate-none",
					className,
				)}
				aria-hidden
			/>
		);
	}
	if (status === "exited") {
		return <RiCheckLine className={cn("shrink-0 text-feedback-success", className)} aria-hidden />;
	}
	if (status === "stopped") {
		return <RiStopLine className={cn("shrink-0 text-text-muted", className)} aria-hidden />;
	}
	return (
		<RiErrorWarningLine className={cn("shrink-0 text-feedback-error", className)} aria-hidden />
	);
}

export function PlacementIcon({
	placement,
	className,
}: {
	placement: "host" | "sandbox";
	className?: string;
}) {
	return placement === "sandbox" ? (
		<RiShieldCheckLine className={cn("shrink-0", className)} aria-hidden />
	) : (
		<RiComputerLine className={cn("shrink-0", className)} aria-hidden />
	);
}

export function ExecutablesBar({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const supported = useAppStore((s) => supportsFileExecutables(s.protocolVersion));
	useExecutablesSubscription(workspaceId);
	const state = useExecutablesStore((store) => workspaceExecutablesState(store, workspaceId));
	if (!supported) return null;
	const live = state.runs.filter((run) => run.status === "running" || run.status === "starting");
	const activeJob = state.analysisJobs.find(
		(job) => job.status === "running" || job.status === "queued",
	);
	if (live.length === 0 && !activeJob) return null;
	const latest = live[live.length - 1];
	return (
		<div
			data-testid="topbar-executables"
			className="flex shrink-0 items-center gap-2 rounded-sm bg-control-bg px-4 py-2"
		>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						data-testid="executables-bar-trigger"
						aria-label={t("executables.runs.title")}
						className="flex h-24 items-center gap-6 rounded-sm px-6 tr-text-action text-text-default hover:bg-control-bg-hovered focus-visible:focus-ring data-[state=open]:bg-control-bg-selected"
					>
						{live.length > 0 ? (
							<>
								<RiLoader4Line
									className="size-12 shrink-0 animate-spin text-feedback-info motion-reduce:animate-none"
									aria-hidden
								/>
								<span className="max-w-[12rem] truncate">
									{t("executables.bar.running", { count: live.length })}
								</span>
								<span className="hidden max-w-[10rem] truncate text-text-subtle sm:inline">
									{latest?.file.split("/").at(-1) ?? latest?.ruleName}
								</span>
							</>
						) : (
							<>
								<RiRobot2Line className="size-12 shrink-0 text-feedback-info" aria-hidden />
								<span className="max-w-[12rem] truncate">{t("executables.ai.status.running")}</span>
							</>
						)}
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="min-w-[18rem]">
					<DropdownMenuLabel>{t("executables.runs.title")}</DropdownMenuLabel>
					{live.map((run) => (
						<DropdownMenuItem
							key={run.id}
							onSelect={() => {
								useExecutablesStore.getState().selectRun(workspaceId, run.id);
								openExecutableRunTerminal(workspaceId, run);
							}}
						>
							<RunStatusIcon status={run.status} className="size-12" />
							<span className="min-w-0 flex-1 truncate">{fileName(run.file)}</span>
							<span className="flex shrink-0 items-center gap-4 tr-text-metadata text-text-subtle">
								<PlacementIcon placement={run.placement} className="size-12" />
								{run.placement === "sandbox"
									? t("executables.runs.placement.sandbox")
									: t("executables.runs.placement.host")}
							</span>
						</DropdownMenuItem>
					))}
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={() => void stopExecutableRun(workspaceId, undefined, true)}>
						<RiStopLine />
						{t("executables.bar.stopAll")}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => openExecutablesSettings()}>
						<RiTerminalBoxLine />
						{t("executables.bar.settings")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<IconButton
				variant="ghost"
				size="s"
				icon={RiTerminalBoxLine}
				label={t("executables.bar.open")}
				tooltip={t("executables.bar.open")}
				data-testid="executables-bar-open"
				onClick={() => openExecutablesSettings()}
			/>
		</div>
	);
}

function openExecutablesSettings(): void {
	useAppStore.getState().openSettings(SettingsSection.Executables);
}
