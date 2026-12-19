import { RiArrowDownSLine, RiShieldCheckLine, RiTerminalWindowLine } from "@remixicon/react";
import {
	SANDBOX_PROTOCOL_VERSION,
	SANDBOX_TERMINAL_PROTOCOL_VERSION,
	type SandboxEnvironment,
	type SandboxStatus,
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
import { useCallback, useEffect, useState } from "react";
import { SettingsSection, toast, useAppStore } from "@/store";
import { errorText, getTransport } from "@/transport";

export function supportsSandbox(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= SANDBOX_PROTOCOL_VERSION;
}

function environmentFor(
	status: SandboxStatus | null,
	workspaceId: string,
): SandboxEnvironment | undefined {
	return status?.environments.find((environment) => environment.workspaceIds.includes(workspaceId));
}

export function SandboxBar({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((s) => s.protocolVersion);
	const supported = supportsSandbox(protocolVersion);
	const terminalSupported =
		protocolVersion !== null && protocolVersion >= SANDBOX_TERMINAL_PROTOCOL_VERSION;
	const [status, setStatus] = useState<SandboxStatus | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(() => {
		if (!supported) return;
		getTransport()
			.request("sandbox.status", {})
			.then(setStatus, () => setStatus(null));
	}, [supported]);

	useEffect(() => {
		load();
		const timer = setInterval(load, 10_000);
		const onVisibility = () => {
			if (!document.hidden) load();
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [load, workspaceId]);

	if (!supported) return null;

	const environment = environmentFor(status, workspaceId);
	const enabled = status?.settings.enabled === true;
	const canStart = enabled && status?.settings.defaultMode !== "off";
	const running = environment?.state === "running";
	const known = status !== null;
	const label = busy
		? t("shell.sandbox.working")
		: environment?.state === "error"
			? t("shell.sandbox.error")
			: running
				? t("shell.sandbox.running")
				: environment
					? t("shell.sandbox.stopped")
					: enabled
						? t("shell.sandbox.ready")
						: t("shell.sandbox.off");

	const start = () => {
		setBusy(true);
		getTransport()
			.request(
				"sandbox.start",
				environment && environment.state !== "error"
					? { environmentId: environment.id }
					: { workspaceId },
			)
			.then(
				(next) => setStatus(next),
				(error: unknown) => {
					toast.error(errorText(error), t("shell.sandbox.failed"));
					load();
				},
			)
			.finally(() => setBusy(false));
	};

	const stop = () => {
		if (!environment) return;
		setBusy(true);
		getTransport()
			.request("sandbox.stop", { environmentId: environment.id })
			.then(
				() => load(),
				(error: unknown) => {
					toast.error(errorText(error), t("shell.sandbox.failed"));
					load();
				},
			)
			.finally(() => setBusy(false));
	};

	return (
		<div
			data-testid="topbar-sandbox"
			className="flex shrink-0 items-center rounded-sm bg-control-bg px-2 py-2"
		>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						data-testid="topbar-sandbox-trigger"
						aria-label={t("shell.sandbox.label")}
						title={t("shell.sandbox.label")}
						className="flex h-24 max-w-[14rem] items-center gap-4 rounded-sm px-6 tr-text-action text-text-default hover:bg-control-bg-hovered focus-visible:focus-ring data-[state=open]:bg-control-bg-selected"
					>
						<RiShieldCheckLine
							className={running ? "size-14 text-feedback-success" : "size-14 text-text-muted"}
						/>
						<span className="min-w-0 truncate">{label}</span>
						<RiArrowDownSLine className="size-12 shrink-0 text-text-muted" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="min-w-[16rem]">
					{running ? (
						<DropdownMenuItem disabled={busy} onSelect={stop}>
							{t("shell.sandbox.stop")}
						</DropdownMenuItem>
					) : environment ? (
						<DropdownMenuItem disabled={busy} onSelect={start}>
							{t("shell.sandbox.start")}
						</DropdownMenuItem>
					) : canStart && known ? (
						<DropdownMenuItem disabled={busy} onSelect={start}>
							{t("shell.sandbox.start")}
						</DropdownMenuItem>
					) : (
						<DropdownMenuItem
							onSelect={() => useAppStore.getState().openSettings(SettingsSection.Sandbox)}
						>
							{t("shell.sandbox.configure")}
						</DropdownMenuItem>
					)}
					{environment?.ingressPort ? (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuLabel>{t("shell.sandbox.preview")}</DropdownMenuLabel>
							{[3000, 5173, 8080, 8000].map((port) => (
								<DropdownMenuItem
									key={port}
									onSelect={() =>
										window.open(
											`http://p${port}.localhost:${environment.ingressPort}/`,
											"_blank",
											"noopener,noreferrer",
										)
									}
								>
									{t("shell.sandbox.openPort", { port })}
								</DropdownMenuItem>
							))}
						</>
					) : null}
					<DropdownMenuSeparator />
					<DropdownMenuItem
						onSelect={() => useAppStore.getState().openSettings(SettingsSection.Sandbox)}
					>
						{t("shell.sandbox.settings")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			{terminalSupported ? (
				<IconButton
					variant="ghost"
					size="s"
					icon={RiTerminalWindowLine}
					label={t("shell.sandbox.terminal")}
					tooltip={t("shell.sandbox.terminal")}
					data-testid="topbar-sandbox-terminal"
					onClick={() => useAppStore.getState().requestToolView(workspaceId, "sandboxTerminal")}
				/>
			) : null}
		</div>
	);
}
