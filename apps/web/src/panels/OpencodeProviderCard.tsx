import {
	RiAlertLine as AlertTriangle,
	RiCheckLine as Check,
	RiDownloadLine as Download,
	RiLoader4Line as Loader2,
	RiRefreshLine as RefreshCw,
	RiDeleteBinLine as Trash2,
} from "@remixicon/react";
import type { OpencodeProviderActionResult, OpencodeProviderStatus } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, withIconClass } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useState } from "react";
import {
	SETTINGS_LIST_ROW,
	SETTINGS_ROW_FOCUS,
	SETTINGS_ROW_INSET,
	SettingsGroup,
	useSettingsRowStop,
} from "@/settingsKit";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import { SETTING } from "./settingsCatalog";

type BusyAction = "install" | "uninstall" | "refresh";

const SpinningRefresh = withIconClass(RefreshCw, "motion-safe:animate-spin");

export function OpencodeProviderSettings({
	status,
	onChanged,
	asRow = false,
}: {
	status: OpencodeProviderStatus;
	onChanged: () => void | Promise<void>;
	asRow?: boolean;
}) {
	const t = useT();
	const cardRow = useSettingsRowStop(SETTING.opencodeProvider.id);
	const [busyAction, setBusyAction] = useState<BusyAction | null>(null);
	const [errorNotice, setErrorNotice] = useState<string | null>(null);

	const runAction = useCallback(
		async (
			action: BusyAction,
			request: () => Promise<OpencodeProviderActionResult>,
			successKey:
				| "settings.opencode.installSuccess"
				| "settings.opencode.uninstallSuccess"
				| "settings.opencode.refreshSuccess",
		) => {
			if (busyAction !== null) return;
			setBusyAction(action);
			setErrorNotice(null);
			const run = async () => {
				const result = await request();
				if (!result.ok) {
					setErrorNotice(result.error ?? t("settings.opencode.actionFailed"));
				} else {
					toast.success(t(successKey));
				}
				await onChanged();
			};
			await run()
				.catch((error: unknown) => {
					const message = errorText(error);
					setErrorNotice(message);
					toast.error(message, t("settings.opencode.actionFailed"));
				})
				.finally(() => setBusyAction(null));
		},
		[busyAction, onChanged, t],
	);

	const handleInstall = () =>
		void runAction(
			"install",
			() => getTransport().request("provider.opencodeInstall", {}),
			"settings.opencode.installSuccess",
		);

	const handleUninstall = () =>
		void runAction(
			"uninstall",
			() => getTransport().request("provider.opencodeUninstall", {}),
			"settings.opencode.uninstallSuccess",
		);

	const handleRefresh = () =>
		void runAction(
			"refresh",
			() => getTransport().request("provider.opencodeRefresh", {}),
			"settings.opencode.refreshSuccess",
		);

	const busy = busyAction !== null;
	const connected = status.cliInstalled && status.providerLoaded;

	const metaParts: string[] = [];
	if (status.cliInstalled) {
		if (status.cliVersion) {
			metaParts.push(t("settings.opencode.metaCliVersion", { version: status.cliVersion }));
		}
		if (status.authEntryCount > 0) {
			metaParts.push(t("settings.opencode.metaAuthCount", { count: status.authEntryCount }));
		} else {
			metaParts.push(t("settings.opencode.metaFreeMode"));
		}
	}
	if (status.packageInstalled && status.packageVersion) {
		metaParts.push(t("settings.opencode.metaPackageVersion", { version: status.packageVersion }));
	}

	const installButtonLabel = !status.packageInstalled
		? t("settings.opencode.install")
		: !status.packageEnabled
			? t("settings.opencode.enable")
			: t("settings.opencode.reload");

	const actionButtons = (
		<div className="flex shrink-0 flex-wrap items-center gap-4">
			{!status.cliInstalled ? (
				<Button
					variant="ghost"
					size="m"
					iconLeft={busyAction === "refresh" ? SpinningRefresh : RefreshCw}
					tabIndex={0}
					disabled={busy}
					data-testid="opencode-recheck"
					onClick={handleRefresh}
				>
					{t("settings.opencode.recheck")}
				</Button>
			) : !status.providerLoaded ? (
				<Button
					variant="primary"
					size="m"
					iconLeft={busyAction === "install" ? Loader2 : Download}
					loading={busyAction === "install"}
					tabIndex={0}
					disabled={busy}
					data-testid="opencode-install"
					onClick={handleInstall}
				>
					{busyAction === "install" ? t("settings.opencode.installing") : installButtonLabel}
				</Button>
			) : (
				<>
					<Button
						variant="ghost"
						size="m"
						iconLeft={busyAction === "refresh" ? SpinningRefresh : RefreshCw}
						tabIndex={0}
						disabled={busy}
						data-testid="opencode-refresh"
						onClick={handleRefresh}
					>
						{t("settings.opencode.refreshModels")}
					</Button>
					{status.packageInstalled ? (
						<Button
							variant="ghost"
							size="m"
							iconLeft={busyAction === "uninstall" ? Loader2 : Trash2}
							loading={busyAction === "uninstall"}
							tabIndex={0}
							disabled={busy}
							data-testid="opencode-uninstall"
							onClick={handleUninstall}
						>
							{busyAction === "uninstall"
								? t("settings.opencode.uninstalling")
								: t("settings.opencode.uninstall")}
						</Button>
					) : null}
				</>
			)}
		</div>
	);

	if (asRow) {
		return (
			<li
				{...cardRow}
				data-setting-id={SETTING.opencodeProvider.id}
				data-testid="opencode-provider-card"
				data-provider="opencode-cli"
				data-configured={connected ? "true" : "false"}
				data-cli-installed={status.cliInstalled}
				data-package-installed={status.packageInstalled}
				data-provider-loaded={status.providerLoaded}
				className={cn(SETTINGS_LIST_ROW, "flex-wrap")}
			>
				<span className="flex min-w-160 flex-1 flex-col gap-2 px-4 py-8">
					<span className="tr-text-ui text-text-default">{t("settings.opencode.cardHeading")}</span>
					<OpencodeStatusLine status={status} connected={connected} />
					{metaParts.length > 0 ? (
						<span className="text-text-muted tr-text-metadata" data-testid="opencode-provider-meta">
							{metaParts.join(" · ")}
						</span>
					) : null}
					{errorNotice ? (
						<span className="text-feedback-error tr-text-metadata" data-testid="opencode-error">
							{errorNotice}
						</span>
					) : null}
				</span>
				{actionButtons}
			</li>
		);
	}

	return (
		<SettingsGroup
			title={t("settings.opencode.title")}
			description={t("settings.opencode.description")}
			testId="settings-opencode"
		>
			<div
				{...cardRow}
				data-setting-id={SETTING.opencodeProvider.id}
				data-testid="opencode-provider-card"
				data-cli-installed={status.cliInstalled}
				data-package-installed={status.packageInstalled}
				data-provider-loaded={status.providerLoaded}
				className={cn(
					"border-border-muted border-b py-settings-row-inset",
					SETTINGS_ROW_INSET,
					SETTINGS_ROW_FOCUS,
				)}
			>
				<div className="flex flex-col gap-8 rounded-sm bg-control-bg px-12 py-8">
					<div className="flex flex-wrap items-start justify-between gap-12">
						<div className="flex min-w-160 flex-1 flex-col gap-4">
							<span className="tr-text-emphasis text-text-default">
								{t("settings.opencode.cardHeading")}
							</span>
							<OpencodeStatusLine status={status} connected={connected} />
							{metaParts.length > 0 ? (
								<p
									className="text-text-muted tr-text-metadata"
									data-testid="opencode-provider-meta"
								>
									{metaParts.join(" · ")}
								</p>
							) : null}
						</div>

						{actionButtons}
					</div>

					{errorNotice ? (
						<p className="text-feedback-error tr-text-metadata" data-testid="opencode-error">
							{errorNotice}
						</p>
					) : null}
				</div>
			</div>
		</SettingsGroup>
	);
}

function OpencodeStatusLine({
	status,
	connected,
}: {
	status: OpencodeProviderStatus;
	connected: boolean;
}) {
	const t = useT();
	if (!status.cliInstalled) {
		return (
			<p
				className="flex items-start gap-4 text-feedback-warning tr-text-metadata"
				data-testid="opencode-status-cli-missing"
			>
				<AlertTriangle aria-hidden className="mt-2 size-14 shrink-0" />
				{t("settings.opencode.cliMissing")}
			</p>
		);
	}
	if (connected) {
		return (
			<p
				className="flex items-center gap-4 text-feedback-success tr-text-metadata"
				data-testid="opencode-status-connected"
			>
				<Check aria-hidden className="size-14 shrink-0" />
				{status.modelCount > 0
					? t("settings.opencode.connectedModels", { count: status.modelCount })
					: t("settings.opencode.connectedReady")}
			</p>
		);
	}
	if (status.packageInstalled && !status.packageEnabled) {
		return (
			<p
				className="flex items-start gap-4 text-feedback-warning tr-text-metadata"
				data-testid="opencode-status-disabled"
			>
				<AlertTriangle aria-hidden className="mt-2 size-14 shrink-0" />
				{t("settings.opencode.disabled")}
			</p>
		);
	}
	if (status.packageInstalled && !status.providerLoaded) {
		return (
			<p
				className="flex items-start gap-4 text-feedback-warning tr-text-metadata"
				data-testid="opencode-status-needs-reload"
			>
				<AlertTriangle aria-hidden className="mt-2 size-14 shrink-0" />
				{t("settings.opencode.needsReload")}
			</p>
		);
	}
	return (
		<p className="text-text-muted tr-text-metadata" data-testid="opencode-status-ready-to-install">
			{status.cliModelCount > 0
				? t("settings.opencode.readyToInstallModels", { count: status.cliModelCount })
				: t("settings.opencode.readyToInstall")}
		</p>
	);
}
