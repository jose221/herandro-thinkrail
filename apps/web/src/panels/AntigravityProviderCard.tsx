import {
	RiAlertLine as AlertTriangle,
	RiCheckLine as Check,
	RiDownloadLine as Download,
	RiLoader4Line as Loader2,
	RiLoginBoxLine as LogIn,
	RiLogoutBoxLine as LogOut,
	RiRefreshLine as RefreshCw,
	RiDeleteBinLine as Trash2,
} from "@remixicon/react";
import type {
	AntigravityProviderActionResult,
	AntigravityProviderStatus,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, withIconClass } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useState } from "react";
import {
	SETTINGS_ROW_FOCUS,
	SETTINGS_ROW_INSET,
	SettingsGroup,
	useSettingsRowStop,
} from "@/settingsKit";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import { SETTING } from "./settingsCatalog";

type BusyAction = "install" | "uninstall" | "refresh" | "login" | "logout";

const SpinningRefresh = withIconClass(RefreshCw, "motion-safe:animate-spin");

export function AntigravityProviderSettings({
	status,
	onChanged,
	onOAuthSignIn,
	loginBusy,
	asRow = false,
}: {
	status: AntigravityProviderStatus;
	onChanged: () => void | Promise<void>;
	onOAuthSignIn: () => void | Promise<void>;
	loginBusy: boolean;
	asRow?: boolean;
}) {
	const t = useT();
	const cardRow = useSettingsRowStop(SETTING.antigravityProvider.id);
	const [busyAction, setBusyAction] = useState<BusyAction | null>(null);
	const [errorNotice, setErrorNotice] = useState<string | null>(null);

	const runAction = useCallback(
		async (
			action: BusyAction,
			request: () => Promise<AntigravityProviderActionResult>,
			successKey:
				| "settings.antigravity.installSuccess"
				| "settings.antigravity.uninstallSuccess"
				| "settings.antigravity.refreshSuccess"
				| "settings.antigravity.loginSuccess"
				| "settings.antigravity.logoutSuccess",
		) => {
			if (busyAction !== null) return;
			setBusyAction(action);
			setErrorNotice(null);
			const run = async () => {
				const result = await request();
				if (!result.ok) {
					setErrorNotice(result.error ?? t("settings.antigravity.actionFailed"));
				} else {
					toast.success(t(successKey));
				}
				await onChanged();
			};
			await run()
				.catch((error: unknown) => {
					const message = errorText(error);
					setErrorNotice(message);
					toast.error(message, t("settings.antigravity.actionFailed"));
				})
				.finally(() => setBusyAction(null));
		},
		[busyAction, onChanged, t],
	);

	const handleInstall = () =>
		void runAction(
			"install",
			() => getTransport().request("provider.antigravityInstall", {}),
			"settings.antigravity.installSuccess",
		);

	const handleUninstall = () =>
		void runAction(
			"uninstall",
			() => getTransport().request("provider.antigravityUninstall", {}),
			"settings.antigravity.uninstallSuccess",
		);

	const handleRefresh = () =>
		void runAction(
			"refresh",
			() => getTransport().request("provider.antigravityRefresh", {}),
			"settings.antigravity.refreshSuccess",
		);

	const handleLogout = () =>
		void runAction(
			"logout",
			() => getTransport().request("provider.antigravityLogout", {}),
			"settings.antigravity.logoutSuccess",
		);

	const handleSignIn = () => {
		setErrorNotice(null);
		if (status.providerLoaded && status.canOAuth) {
			void onOAuthSignIn();
			return;
		}
		void runAction(
			"login",
			() => getTransport().request("provider.antigravityLogin", {}),
			"settings.antigravity.loginSuccess",
		);
	};

	const busy = busyAction !== null || loginBusy;
	const connected = status.cliInstalled && status.providerLoaded && status.authenticated;

	const metaParts: string[] = [];
	if (status.cliInstalled) {
		if (status.cliVersion) {
			metaParts.push(t("settings.antigravity.metaCliVersion", { version: status.cliVersion }));
		}
		if (status.authenticated && status.accountEmail) {
			metaParts.push(
				status.accountPlan
					? t("settings.antigravity.metaAccountPlan", {
							email: status.accountEmail,
							plan: status.accountPlan,
						})
					: t("settings.antigravity.metaAccount", { email: status.accountEmail }),
			);
		} else {
			metaParts.push(t("settings.antigravity.metaNotSignedIn"));
		}
	}
	if (status.packageInstalled && status.packageVersion) {
		metaParts.push(
			t("settings.antigravity.metaPackageVersion", { version: status.packageVersion }),
		);
	}

	const installButtonLabel = !status.packageInstalled
		? t("settings.antigravity.install")
		: !status.packageEnabled
			? t("settings.antigravity.enable")
			: t("settings.antigravity.reload");

	const actionButtons = (
		<div className="flex flex-wrap items-center justify-between gap-8 border-border-muted border-t pt-8">
			<div className="flex flex-wrap items-center gap-6">
				{!status.cliInstalled ? (
					<Button
						variant="outline"
						size="m"
						iconLeft={busyAction === "refresh" ? SpinningRefresh : RefreshCw}
						tabIndex={0}
						disabled={busy}
						data-testid="antigravity-recheck"
						onClick={handleRefresh}
					>
						{t("settings.antigravity.recheck")}
					</Button>
				) : !status.providerLoaded ? (
					<>
						<Button
							variant="primary"
							size="m"
							iconLeft={busyAction === "install" ? Loader2 : Download}
							loading={busyAction === "install"}
							tabIndex={0}
							disabled={busy}
							data-testid="antigravity-install"
							onClick={handleInstall}
						>
							{busyAction === "install" ? t("settings.antigravity.installing") : installButtonLabel}
						</Button>
						{!status.authenticated ? (
							<Button
								variant="outline"
								size="m"
								iconLeft={busyAction === "login" ? Loader2 : LogIn}
								loading={busyAction === "login"}
								tabIndex={0}
								disabled={busy}
								data-testid="antigravity-signin"
								onClick={handleSignIn}
							>
								{busyAction === "login"
									? t("settings.antigravity.signingIn")
									: t("settings.antigravity.signIn")}
							</Button>
						) : null}
					</>
				) : !status.authenticated ? (
					<Button
						variant="primary"
						size="m"
						iconLeft={busyAction === "login" || loginBusy ? Loader2 : LogIn}
						loading={busyAction === "login" || loginBusy}
						tabIndex={0}
						disabled={busy}
						data-testid="antigravity-signin"
						onClick={handleSignIn}
					>
						{busyAction === "login" || loginBusy
							? t("settings.antigravity.signingIn")
							: t("settings.antigravity.signIn")}
					</Button>
				) : (
					<>
						<Button
							variant="outline"
							size="m"
							iconLeft={busyAction === "refresh" ? SpinningRefresh : RefreshCw}
							tabIndex={0}
							disabled={busy}
							data-testid="antigravity-refresh"
							onClick={handleRefresh}
						>
							{t("settings.antigravity.refreshModels")}
						</Button>
						<Button
							variant="outline"
							size="m"
							iconLeft={busyAction === "login" || loginBusy ? Loader2 : LogIn}
							loading={busyAction === "login" || loginBusy}
							tabIndex={0}
							disabled={busy}
							data-testid="antigravity-reauth"
							onClick={handleSignIn}
						>
							{t("settings.antigravity.switchAccount")}
						</Button>
					</>
				)}
			</div>
			<div className="flex flex-wrap items-center gap-6">
				{status.providerLoaded && status.authenticated ? (
					<Button
						variant="outline"
						size="m"
						iconLeft={busyAction === "logout" ? Loader2 : LogOut}
						loading={busyAction === "logout"}
						tabIndex={0}
						disabled={busy}
						data-testid="antigravity-signout"
						onClick={handleLogout}
					>
						{busyAction === "logout"
							? t("settings.antigravity.signingOut")
							: t("settings.antigravity.signOut")}
					</Button>
				) : null}
				{status.packageInstalled ? (
					<Button
						variant="ghost"
						size="m"
						tone="danger"
						iconLeft={busyAction === "uninstall" ? Loader2 : Trash2}
						loading={busyAction === "uninstall"}
						tabIndex={0}
						disabled={busy}
						data-testid="antigravity-uninstall"
						onClick={handleUninstall}
					>
						{busyAction === "uninstall"
							? t("settings.antigravity.uninstalling")
							: t("settings.antigravity.uninstall")}
					</Button>
				) : null}
			</div>
		</div>
	);

	if (asRow) {
		return (
			<li
				{...cardRow}
				data-setting-id={SETTING.antigravityProvider.id}
				data-testid="antigravity-provider-card"
				data-provider="antigravity"
				data-configured={connected ? "true" : "false"}
				data-cli-installed={status.cliInstalled}
				data-package-installed={status.packageInstalled}
				data-provider-loaded={status.providerLoaded}
				data-authenticated={status.authenticated}
				className={cn(SETTINGS_ROW_INSET, SETTINGS_ROW_FOCUS, "py-6")}
			>
				<div className="flex w-full flex-col gap-8 rounded-sm border border-border-muted bg-control-bg px-12 py-8">
					<div className="flex min-w-0 flex-col gap-2">
						<span className="tr-text-emphasis text-text-default">
							{t("settings.antigravity.cardHeading")}
						</span>
						<AntigravityStatusLine status={status} connected={connected} />
						{metaParts.length > 0 ? (
							<span
								className="text-text-muted tr-text-metadata"
								data-testid="antigravity-provider-meta"
							>
								{metaParts.join(" · ")}
							</span>
						) : null}
						{errorNotice ? (
							<span
								className="text-feedback-error tr-text-metadata"
								data-testid="antigravity-error"
							>
								{errorNotice}
							</span>
						) : null}
					</div>
					{actionButtons}
				</div>
			</li>
		);
	}

	return (
		<SettingsGroup
			title={t("settings.antigravity.title")}
			description={t("settings.antigravity.description")}
			testId="settings-antigravity"
		>
			<div
				{...cardRow}
				data-setting-id={SETTING.antigravityProvider.id}
				data-testid="antigravity-provider-card"
				data-cli-installed={status.cliInstalled}
				data-package-installed={status.packageInstalled}
				data-provider-loaded={status.providerLoaded}
				data-authenticated={status.authenticated}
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
								{t("settings.antigravity.cardHeading")}
							</span>
							<AntigravityStatusLine status={status} connected={connected} />
							{metaParts.length > 0 ? (
								<p
									className="text-text-muted tr-text-metadata"
									data-testid="antigravity-provider-meta"
								>
									{metaParts.join(" · ")}
								</p>
							) : null}
						</div>

						{actionButtons}
					</div>

					{errorNotice ? (
						<p className="text-feedback-error tr-text-metadata" data-testid="antigravity-error">
							{errorNotice}
						</p>
					) : null}
				</div>
			</div>
		</SettingsGroup>
	);
}

function AntigravityStatusLine({
	status,
	connected,
}: {
	status: AntigravityProviderStatus;
	connected: boolean;
}) {
	const t = useT();
	if (!status.cliInstalled) {
		return (
			<p
				className="flex items-start gap-4 text-feedback-warning tr-text-metadata"
				data-testid="antigravity-status-cli-missing"
			>
				<AlertTriangle aria-hidden className="mt-2 size-14 shrink-0" />
				{t("settings.antigravity.cliMissing")}
			</p>
		);
	}
	if (connected) {
		return (
			<p
				className="flex items-center gap-4 text-feedback-success tr-text-metadata"
				data-testid="antigravity-status-connected"
			>
				<Check aria-hidden className="size-14 shrink-0" />
				{status.modelCount > 0
					? t("settings.antigravity.connectedModels", { count: status.modelCount })
					: t("settings.antigravity.connectedReady")}
			</p>
		);
	}
	if (status.providerLoaded && !status.authenticated) {
		return (
			<p
				className="flex items-start gap-4 text-feedback-warning tr-text-metadata"
				data-testid="antigravity-status-needs-oauth"
			>
				<AlertTriangle aria-hidden className="mt-2 size-14 shrink-0" />
				{t("settings.antigravity.needsOAuth")}
			</p>
		);
	}
	if (status.packageInstalled && !status.packageEnabled) {
		return (
			<p
				className="flex items-start gap-4 text-feedback-warning tr-text-metadata"
				data-testid="antigravity-status-disabled"
			>
				<AlertTriangle aria-hidden className="mt-2 size-14 shrink-0" />
				{t("settings.antigravity.disabled")}
			</p>
		);
	}
	if (status.packageInstalled && !status.providerLoaded) {
		return (
			<p
				className="flex items-start gap-4 text-feedback-warning tr-text-metadata"
				data-testid="antigravity-status-needs-reload"
			>
				<AlertTriangle aria-hidden className="mt-2 size-14 shrink-0" />
				{t("settings.antigravity.needsReload")}
			</p>
		);
	}
	return (
		<p
			className="text-text-muted tr-text-metadata"
			data-testid="antigravity-status-ready-to-install"
		>
			{status.authenticated
				? t("settings.antigravity.readyToInstallSignedIn")
				: t("settings.antigravity.readyToInstallSignedOut")}
		</p>
	);
}
