import {
	RiArrowDownSLine,
	RiBugLine,
	RiCodeSSlashLine,
	RiPlayLine,
	RiSettings3Line,
	RiStopLine,
} from "@remixicon/react";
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
import { fileName } from "../lib";
import { EMPTY_WORKSPACE_DEBUG_STATE, selectActiveFilePath, useAppStore } from "../store";
import {
	launchWorkspaceRunOrDebug,
	openDebugJsonInTab,
	stopWorkspaceDebug,
	supportsDebug,
	useDebugEventSubscription,
} from "./debugActions";

export function RunDebugBar({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const supported = useAppStore((s) => supportsDebug(s.protocolVersion));
	const debugState = useAppStore(
		(s) => s.debugByWorkspace[workspaceId] ?? EMPTY_WORKSPACE_DEBUG_STATE,
	);
	const activeFilePath = useAppStore((s) => selectActiveFilePath(s, workspaceId));

	useDebugEventSubscription(workspaceId);

	if (!supported) return null;

	const isAutoMode =
		debugState.selectedConfigId === "__auto__" ||
		debugState.selectedConfigId === "__current_file__";
	const selectedConfig = isAutoMode
		? null
		: (debugState.configs.find((c) => c.id === debugState.selectedConfigId) ?? null);
	const resolvedAuto = debugState.resolvedAuto;

	const selectedLabel = selectedConfig
		? selectedConfig.name
		: resolvedAuto
			? `${t("debug.auto")} · ${resolvedAuto.name}`
			: activeFilePath
				? `${t("debug.auto")} · ${fileName(activeFilePath)}`
				: t("debug.auto");
	const selectedTooltip = selectedConfig
		? (selectedConfig.command ?? selectedConfig.program ?? selectedConfig.name)
		: resolvedAuto
			? (resolvedAuto.command ?? resolvedAuto.program ?? resolvedAuto.name)
			: undefined;

	const liveSessions = debugState.sessions.filter(
		(item) => item.status === "starting" || item.status === "running" || item.status === "paused",
	);
	const runningCount = liveSessions.length;
	const isDebugging = liveSessions.some((item) => item.mode === "debug");
	const savedConfigs = debugState.configs.filter((c) => !c.detected);
	const detectedConfigs = debugState.configs.filter((c) => c.detected);

	return (
		<div
			data-testid="topbar-run-debug"
			className="flex shrink-0 items-center gap-2 rounded-sm bg-control-bg px-4 py-2"
		>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						data-testid="run-debug-config-trigger"
						aria-label={t("debug.selectConfig")}
						title={selectedTooltip}
						className="flex h-24 max-w-[16rem] items-center gap-4 rounded-sm px-6 tr-text-action text-text-default hover:bg-control-bg-hovered focus-visible:focus-ring data-[state=open]:bg-control-bg-selected"
					>
						<span className="min-w-0 truncate">{selectedLabel}</span>
						<RiArrowDownSLine className="size-12 shrink-0 text-text-muted" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="min-w-[16rem]">
					<DropdownMenuItem
						data-testid="run-debug-select-current-file"
						onSelect={() => useAppStore.getState().setSelectedDebugConfig(workspaceId, "__auto__")}
					>
						<span className="min-w-0 flex-1 truncate">{t("debug.auto")}</span>
						{resolvedAuto ? (
							<span className="max-w-[10rem] truncate tr-text-metadata text-text-subtle">
								{resolvedAuto.name}
							</span>
						) : activeFilePath ? (
							<span className="truncate tr-text-metadata text-text-subtle">
								{fileName(activeFilePath)}
							</span>
						) : null}
					</DropdownMenuItem>
					{savedConfigs.length > 0 ? <DropdownMenuSeparator /> : null}
					{savedConfigs.map((cfg) => (
						<DropdownMenuItem
							key={cfg.id}
							onSelect={() => useAppStore.getState().setSelectedDebugConfig(workspaceId, cfg.id)}
						>
							<span className="min-w-0 flex-1 truncate">{cfg.name}</span>
							<span className="tr-text-metadata uppercase text-text-subtle">{cfg.type}</span>
						</DropdownMenuItem>
					))}
					{detectedConfigs.length > 0 ? (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuLabel>{t("debug.autoDetected")}</DropdownMenuLabel>
							{detectedConfigs.map((cfg) => (
								<DropdownMenuItem
									key={cfg.id}
									onSelect={() =>
										useAppStore.getState().setSelectedDebugConfig(workspaceId, cfg.id)
									}
								>
									<span className="min-w-0 flex-1 truncate">{cfg.name}</span>
									<span className="tr-text-metadata uppercase text-text-subtle">{cfg.type}</span>
								</DropdownMenuItem>
							))}
						</>
					) : null}
					<DropdownMenuSeparator />
					<DropdownMenuItem
						data-testid="run-debug-open-configs"
						onSelect={() => useAppStore.getState().setDebugConfigDialogOpen(true)}
					>
						<RiSettings3Line />
						{t("debug.editConfigs")}
					</DropdownMenuItem>
					<DropdownMenuItem
						data-testid="run-debug-open-json"
						onSelect={() => void openDebugJsonInTab(workspaceId)}
					>
						<RiCodeSSlashLine />
						{t("debug.editDebugJson")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>

			<IconButton
				variant="ghost"
				size="s"
				icon={RiPlayLine}
				label={t("debug.run")}
				tooltip={t("debug.run")}
				data-testid="topbar-debug-run"
				onClick={() => void launchWorkspaceRunOrDebug(workspaceId, "run")}
			/>

			<IconButton
				variant={isDebugging ? "soft-primary" : "ghost"}
				size="s"
				icon={RiBugLine}
				label={t("debug.debug")}
				tooltip={t("debug.debug")}
				data-testid="topbar-debug-start"
				onClick={() => void launchWorkspaceRunOrDebug(workspaceId, "debug")}
			/>

			{runningCount > 0 ? (
				<div className="flex items-center gap-2">
					{runningCount > 1 ? (
						<span className="inline-flex items-center gap-4 px-4 tr-text-metadata tabular-nums text-text-muted">
							<span className="size-6 rounded-full bg-feedback-success" />
							<span>{runningCount}</span>
						</span>
					) : null}
					<IconButton
						variant="destructive"
						size="s"
						icon={RiStopLine}
						label={runningCount > 1 ? t("debug.stopAll") : t("debug.stop")}
						tooltip={runningCount > 1 ? t("debug.stopAll") : t("debug.stop")}
						data-testid="topbar-debug-stop"
						onClick={() =>
							void stopWorkspaceDebug(
								workspaceId,
								runningCount === 1 ? liveSessions[0]?.sessionId : undefined,
								runningCount > 1,
							)
						}
					/>
				</div>
			) : null}
		</div>
	);
}
