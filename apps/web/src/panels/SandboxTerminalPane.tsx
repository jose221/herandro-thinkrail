import {
	RiPlayLine,
	RiSettings3Line,
	RiShieldCheckLine,
	RiTerminalWindowLine,
} from "@remixicon/react";
import {
	SANDBOX_TERMINAL_PROTOCOL_VERSION,
	type SandboxTerminalState,
	type SandboxTerminalStatus,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { SettingsNotice } from "@/settingsKit";
import { SettingsSection, toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { supportsSandbox } from "./SandboxBar";

const TerminalInstance = lazy(() => import("./TerminalInstance"));

function initialStatus(workspaceId: string): SandboxTerminalStatus {
	return { workspaceId, state: "starting" };
}

export function SandboxTerminalPane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const supported =
		supportsSandbox(protocolVersion) &&
		protocolVersion !== null &&
		protocolVersion >= SANDBOX_TERMINAL_PROTOCOL_VERSION;
	const [status, setStatus] = useState<SandboxTerminalStatus>(() => initialStatus(workspaceId));
	const [starting, setStarting] = useState(false);

	const load = useCallback(() => {
		if (!supported) return;
		getTransport()
			.request("sandbox.terminal.status", { workspaceId })
			.then(setStatus, () => setStatus(initialStatus(workspaceId)));
	}, [supported, workspaceId]);

	useEffect(() => {
		setStatus(initialStatus(workspaceId));
		load();
		const timer = setInterval(load, 4000);
		return () => clearInterval(timer);
	}, [load, workspaceId]);

	const start = () => {
		setStarting(true);
		getTransport()
			.request("sandbox.start", { workspaceId })
			.then(
				() => load(),
				(error: unknown) => toast.error(errorText(error), t("panels.sandboxTerminal.startFailed")),
			)
			.finally(() => setStarting(false));
	};

	if (!supported) {
		return (
			<div
				data-testid="sandbox-terminal-panel"
				className="flex h-full items-center justify-center p-16"
			>
				<SettingsNotice variant="info" testId="sandbox-terminal-unsupported">
					{t("panels.sandboxTerminal.unsupported")}
				</SettingsNotice>
			</div>
		);
	}

	const running = status.state === "running";
	const stateKey: Record<SandboxTerminalState, MessageKey> = {
		disabled: "panels.sandboxTerminal.disabled",
		starting: "panels.sandboxTerminal.starting",
		running: "panels.sandboxTerminal.running",
		"not-running": "panels.sandboxTerminal.noSandbox",
	};

	return (
		<div
			data-testid="sandbox-terminal-panel"
			className="flex h-full min-h-0 flex-col bg-container-terminal-bg"
		>
			<div className="flex h-32 shrink-0 items-center gap-8 border-b border-border-default bg-container-elevated-bg px-12">
				<span className="relative inline-flex">
					<RiTerminalWindowLine className="size-14 text-text-default" />
					<RiShieldCheckLine className="absolute -right-2 -bottom-2 size-8 text-feedback-success" />
				</span>
				<span className="truncate tr-text-ui text-text-default">
					{t("panels.sandboxTerminal.title")}
				</span>
				{running && status.environmentName ? (
					<span
						className="truncate tr-text-metadata text-text-muted"
						data-testid="sandbox-terminal-environment"
					>
						{t("panels.sandboxTerminal.environment", { name: status.environmentName })}
					</span>
				) : null}
				<span className="ml-auto" />
				<IconButton
					variant="ghost"
					size="s"
					icon={RiSettings3Line}
					label={t("panels.sandboxTerminal.openSettings")}
					tooltip={t("panels.sandboxTerminal.openSettings")}
					onClick={() => useAppStore.getState().openSettings(SettingsSection.Sandbox)}
				/>
			</div>
			<div className="min-h-0 flex-1">
				{running ? (
					<Suspense fallback={null}>
						<TerminalInstance
							key={workspaceId}
							tabKey="sandbox"
							workspaceId={workspaceId}
							sandbox
						/>
					</Suspense>
				) : (
					<div className="flex h-full items-center justify-center p-16">
						<div className="flex max-w-[38rem] flex-col items-center gap-12 text-center">
							<SettingsNotice
								variant={status.state === "disabled" ? "neutral" : "info"}
								testId="sandbox-terminal-empty"
							>
								{status.state === "disabled"
									? t("panels.sandboxTerminal.disabled")
									: status.state === "starting"
										? t("panels.sandboxTerminal.starting")
										: t(stateKey[status.state])}
								{status.lastError ? ` ${status.lastError}` : ""}
							</SettingsNotice>
							{status.state === "not-running" ? (
								<Button
									variant="outline"
									size="m"
									iconLeft={RiPlayLine}
									disabled={starting}
									onClick={start}
									data-testid="sandbox-terminal-start"
								>
									{starting
										? t("panels.sandboxTerminal.starting")
										: t("panels.sandboxTerminal.start")}
								</Button>
							) : null}
							{status.state === "disabled" ? (
								<Button
									variant="outline"
									size="m"
									iconLeft={RiSettings3Line}
									onClick={() => useAppStore.getState().openSettings(SettingsSection.Sandbox)}
								>
									{t("panels.sandboxTerminal.openSettings")}
								</Button>
							) : null}
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
