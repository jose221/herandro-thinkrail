const SOUND_KEY = "thinkrail:notifications:sound";
const NOTIFY_WHEN_FOCUSED_KEY = "thinkrail:notifications:notify-when-focused";

function readBoolean(key: string, fallback: boolean): boolean {
	try {
		const raw = globalThis.localStorage?.getItem(key);
		if (raw === "true") return true;
		if (raw === "false") return false;
		return fallback;
	} catch {
		return fallback;
	}
}

function writeBoolean(key: string, value: boolean): void {
	try {
		globalThis.localStorage?.setItem(key, value ? "true" : "false");
	} catch {
		// Private browsing or blocked storage — ignore.
	}
}

export function readNotificationSoundEnabled(): boolean {
	return readBoolean(SOUND_KEY, true);
}

export function writeNotificationSoundEnabled(enabled: boolean): void {
	writeBoolean(SOUND_KEY, enabled);
}

export function readNotifyWhenFocused(): boolean {
	return readBoolean(NOTIFY_WHEN_FOCUSED_KEY, false);
}

export function writeNotifyWhenFocused(enabled: boolean): void {
	writeBoolean(NOTIFY_WHEN_FOCUSED_KEY, enabled);
}
