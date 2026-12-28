import type { NativeNotificationResult } from "@thinkrail/contracts";
import { t } from "@thinkrail/locales/react";
import {
	createDesktopNotificationChannel,
	readNativeNotificationBridge,
} from "./desktopNotifications";
import type { NotificationSpec } from "./formatNotification";
import { readNotificationSoundEnabled } from "./notificationPreferences";
import { playNotificationSound } from "./notificationSound";
import { createWebNotificationChannel, type NotificationPermissionState } from "./webNotifications";

/**
 * A notification sink. The browser and desktop channels implement the same surface; the manager picks
 * one by capability, and suppression/format/settings stay channel-agnostic above it.
 */
export interface NotificationChannel {
	/** How permission is owned, so UI can show channel-appropriate copy: the browser prompt vs the OS. */
	kind: "browser" | "os";
	permission: () => NotificationPermissionState;
	requestPermission: () => Promise<NotificationPermissionState>;
	show: (spec: NotificationSpec, onClick: () => void) => void;
	/** Optional result-reporting path for diagnostics and test notifications. */
	showWithResult?: (
		spec: NotificationSpec,
		onClick: () => void,
	) => Promise<NativeNotificationResult>;
	/**
	 * Whether the user is looking at ThinkRail right now. Desktop uses OS-level window focus (true
	 * even when DevTools has renderer focus); browser falls back to `document.hasFocus()`.
	 */
	isWindowFocused: () => boolean;
}

/** The native OS channel when the desktop bridge is present, the browser channel otherwise. */
export function selectNotificationChannel(): NotificationChannel {
	const bridge = readNativeNotificationBridge();
	return bridge ? createDesktopNotificationChannel(bridge) : createWebNotificationChannel();
}

export interface TestNotificationResult extends NativeNotificationResult {
	channel: NotificationChannel["kind"];
}

export async function sendTestNotification(): Promise<TestNotificationResult> {
	const channel = selectNotificationChannel();
	if (readNotificationSoundEnabled()) {
		playNotificationSound("test");
	}
	const spec: NotificationSpec = {
		title: "ThinkRail",
		subtitle: t("settings.notifications.testSubtitle"),
		body: t("settings.notifications.testBody"),
		tag: "thinkrail-notification-test",
		target: { kind: "search" },
		showWhenFocused: true,
	};
	if (channel.showWithResult) {
		const result = await channel.showWithResult(spec, () => {});
		return { ...result, channel: channel.kind };
	}
	channel.show(spec, () => {});
	return { ok: true, channel: channel.kind };
}
