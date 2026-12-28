import { DEFAULT_CONFIG } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import { Switch } from "@thinkrail/ui/switch";
import { useState } from "react";
import {
	type NotificationChannel,
	type NotificationPermissionState,
	readNotificationSoundEnabled,
	readNotifyWhenFocused,
	selectNotificationChannel,
	sendTestNotification,
	type TestNotificationResult,
	writeNotificationSoundEnabled,
	writeNotifyWhenFocused,
} from "@/notifications";
import { SETTINGS_ROWS, SettingsNotice, SettingsPage, SettingsRow } from "@/settingsKit";
import { toast, useAppStore } from "@/store";
import { saveSettings } from "./saveSettings";
import { isConfigDefault } from "./settingDefaults";
import { SETTING, settingProps } from "./settingsCatalog";

export function NotificationPermissionNotice({
	permission,
	onAllow,
}: {
	permission: NotificationPermissionState;
	onAllow: () => void;
}) {
	const t = useT();
	if (permission === "default") {
		return (
			<div className="py-settings-row-inset">
				<SettingsNotice
					variant="info"
					rowId="notifications-permission"
					testId="notifications-permission-prompt"
					action={
						<Button
							variant="outline"
							size="m"
							tabIndex={0}
							data-testid="notifications-allow"
							onClick={onAllow}
						>
							{t("settings.notifications.allowInBrowser")}
						</Button>
					}
				>
					{t("settings.notifications.notGranted")}
				</SettingsNotice>
			</div>
		);
	}
	if (permission === "unsupported") {
		return (
			<div className="py-settings-row-inset">
				<SettingsNotice variant="warning" testId="notifications-permission-warning">
					{t("settings.notifications.unsupported")}
				</SettingsNotice>
			</div>
		);
	}
	if (permission === "denied") {
		return (
			<div className="py-settings-row-inset">
				<SettingsNotice variant="warning" testId="notifications-permission-warning">
					<p>{t("settings.notifications.blocked")}</p>
					<div data-testid="notifications-how-to-enable" className="mt-8 flex flex-col gap-4">
						<p className="text-text-default tr-text-metadata">
							{t("settings.notifications.howToEnable")}
						</p>
						<ol className="ml-24 list-decimal space-y-4 text-text-muted tr-text-metadata">
							<li>{t("settings.notifications.step.lock")}</li>
							<li>{t("settings.notifications.step.find")}</li>
							<li>{t("settings.notifications.step.allow")}</li>
							<li>{t("settings.notifications.step.refresh")}</li>
						</ol>
					</div>
				</SettingsNotice>
			</div>
		);
	}
	return null;
}

export function NotificationsSettings() {
	const t = useT();
	const enabled = useAppStore((s) => s.notificationsEnabled);
	const [channelKind] = useState<NotificationChannel["kind"]>(
		() => selectNotificationChannel().kind,
	);
	const [permission, setPermission] = useState<NotificationPermissionState>(() =>
		selectNotificationChannel().permission(),
	);
	const [soundEnabled, setSoundEnabledState] = useState<boolean>(() =>
		readNotificationSoundEnabled(),
	);
	const [notifyWhenFocused, setNotifyWhenFocusedState] = useState<boolean>(() =>
		readNotifyWhenFocused(),
	);
	const [testResult, setTestResult] = useState<TestNotificationResult | null>(null);
	const [testing, setTesting] = useState(false);

	const setSoundEnabled = (next: boolean) => {
		writeNotificationSoundEnabled(next);
		setSoundEnabledState(next);
	};

	const setNotifyWhenFocused = (next: boolean) => {
		writeNotifyWhenFocused(next);
		setNotifyWhenFocusedState(next);
	};

	const runTest = () => {
		setTesting(true);
		void sendTestNotification()
			.then((result) => {
				setTestResult(result);
				if (!result.ok) {
					toast.error(t("settings.notifications.testFailed", { error: result.error ?? "unknown" }));
				}
			})
			.finally(() => setTesting(false));
	};

	const requestPermission = () => {
		void selectNotificationChannel()
			.requestPermission()
			.then((result) => {
				setPermission(result);
				if (result === "denied") {
					toast.error(
						t("settings.notifications.blockedToast"),
						t("settings.notifications.blockedToastTitle"),
					);
				}
			});
	};

	const setEnabled = (notificationsEnabled: boolean) => {
		void saveSettings({ notificationsEnabled }, t("settings.notifications.changeFailed"));
		if (notificationsEnabled && permission === "default") {
			requestPermission();
		}
	};

	const browserPermission = enabled && channelKind === "browser" ? permission : "granted";

	return (
		<SettingsPage
			title={t("settings.nav.notifications")}
			description={t("settings.notifications.browserDescription")}
			testId="settings-notifications"
		>
			<div className={SETTINGS_ROWS}>
				<SettingsRow
					{...settingProps(t, SETTING.notifications)}
					description={
						channelKind === "os"
							? t("settings.notifications.osDescription")
							: t("settings.notifications.browserDelivery")
					}
					reset={{
						changed: !isConfigDefault("notificationsEnabled", enabled),
						onReset: () => setEnabled(DEFAULT_CONFIG.notificationsEnabled),
					}}
					control={
						<Switch
							checked={enabled}
							label={t(SETTING.notifications.label)}
							testId="notifications-toggle"
							tabIndex={0}
							onCheckedChange={setEnabled}
						/>
					}
				/>
				<NotificationPermissionNotice permission={browserPermission} onAllow={requestPermission} />
				<SettingsRow
					label={t("settings.notifications.sound")}
					description={t("settings.notifications.soundDescription")}
					rowId="notifications-sound"
					control={
						<Switch
							checked={soundEnabled}
							label={t("settings.notifications.sound")}
							testId="notifications-sound-toggle"
							tabIndex={0}
							onCheckedChange={setSoundEnabled}
						/>
					}
				/>
				<SettingsRow
					label={t("settings.notifications.notifyWhenFocused")}
					description={t("settings.notifications.notifyWhenFocusedDescription")}
					rowId="notifications-when-focused"
					control={
						<Switch
							checked={notifyWhenFocused}
							label={t("settings.notifications.notifyWhenFocused")}
							testId="notifications-when-focused-toggle"
							tabIndex={0}
							onCheckedChange={setNotifyWhenFocused}
						/>
					}
				/>
				<SettingsRow
					label={t("settings.notifications.testLabel")}
					description={t("settings.notifications.testDescription")}
					rowId="notifications-test"
					control={
						<Button
							variant="outline"
							size="m"
							tabIndex={0}
							disabled={testing}
							data-testid="notifications-test-button"
							onClick={runTest}
						>
							{t("settings.notifications.test")}
						</Button>
					}
				/>
				{testResult && (
					<div className="py-settings-row-inset">
						<SettingsNotice
							variant={testResult.ok ? "info" : "warning"}
							testId="notifications-test-result"
						>
							{testResult.ok
								? testResult.channel === "os"
									? t("settings.notifications.testSentOs")
									: t("settings.notifications.testSentBrowser")
								: t("settings.notifications.testFailed", {
										error: testResult.error ?? "unknown",
									})}
						</SettingsNotice>
					</div>
				)}
			</div>
		</SettingsPage>
	);
}
