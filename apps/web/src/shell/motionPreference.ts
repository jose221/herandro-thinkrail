import { getStablePreferenceAdapter, type StablePreferenceAdapter } from "../clientPreferences";
import {
	CLIENT_PREFERENCE_DEFAULTS,
	clampMotionDurationMs,
	isMotionStyle,
	type MotionStyle,
	useAppStore,
} from "../store";
import { preferenceStorage, readPreference, writePreference } from "./preferenceStorage";

const ENABLED_KEY = "motionEnabled";
const STYLE_KEY = "motionStyle";
const DURATION_KEY = "motionDurationMs";

export const MOTION_EASING: Readonly<Record<MotionStyle, string>> = {
	smooth: "cubic-bezier(0.22, 1, 0.36, 1)",
	crisp: "cubic-bezier(0.2, 0, 0, 1)",
	spring: "cubic-bezier(0.34, 1.56, 0.64, 1)",
	linear: "linear",
	minimal: "ease-out",
};

export interface MotionPreference {
	readonly enabled: boolean;
	readonly style: MotionStyle;
	readonly durationMs: number;
}

export function parseMotionEnabled(raw: string | null): boolean {
	if (raw === "true") return true;
	if (raw === "false") return false;
	return CLIENT_PREFERENCE_DEFAULTS.motionEnabled;
}

export function parseMotionStyle(raw: string | null): MotionStyle {
	return isMotionStyle(raw) ? raw : CLIENT_PREFERENCE_DEFAULTS.motionStyle;
}

export function parseMotionDurationMs(raw: string | null): number {
	const value = raw === null || raw.trim() === "" ? Number.NaN : Number(raw);
	return clampMotionDurationMs(value);
}

type MotionRoot = {
	dataset: DOMStringMap;
	style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
};

export function applyMotionPreference(
	preference: MotionPreference,
	root: MotionRoot = document.documentElement,
): void {
	if (!preference.enabled) {
		root.dataset.motion = "off";
		root.style.setProperty("--motion-duration", "0ms");
		root.style.setProperty("--motion-duration-fast", "0ms");
		root.style.setProperty("--motion-ease", "linear");
		root.style.setProperty("--transition-fast", "0ms linear");
		root.style.setProperty("--transition-normal", "0ms linear");
		return;
	}
	const durationMs = clampMotionDurationMs(preference.durationMs);
	const fastMs = Math.max(50, Math.round(durationMs * 0.65));
	const ease = MOTION_EASING[preference.style];
	root.dataset.motion = preference.style;
	root.style.setProperty("--motion-duration", `${durationMs}ms`);
	root.style.setProperty("--motion-duration-fast", `${fastMs}ms`);
	root.style.setProperty("--motion-ease", ease);
	root.style.setProperty("--transition-fast", `${fastMs}ms ${ease}`);
	root.style.setProperty("--transition-normal", `${durationMs}ms ${ease}`);
}

const RIPPLE_TARGET_SELECTOR =
	'button, [role="tab"], [role="menuitem"], [role="option"], a, [data-testid="file-node"]';

function initClickRipple(root: HTMLElement = document.documentElement): () => void {
	if (typeof document === "undefined" || typeof window === "undefined") return () => {};
	const reduced = () =>
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const onPointerDown = (event: PointerEvent) => {
		if (event.button !== 0) return;
		const style = root.dataset.motion;
		if (style === "off" || style === "minimal" || reduced()) return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		if (!target.closest(RIPPLE_TARGET_SELECTOR)) return;

		const ripple = document.createElement("span");
		ripple.className = "ui-click-ripple";
		ripple.style.left = `${event.clientX}px`;
		ripple.style.top = `${event.clientY}px`;
		document.body.appendChild(ripple);
		const cleanup = () => ripple.remove();
		ripple.addEventListener("animationend", cleanup, { once: true });
		window.setTimeout(cleanup, 750);
	};
	document.addEventListener("pointerdown", onPointerDown, true);
	return () => document.removeEventListener("pointerdown", onPointerDown, true);
}

export function initMotionPersistence(
	stablePreferences: StablePreferenceAdapter | null = getStablePreferenceAdapter(),
	root: MotionRoot = document.documentElement,
): () => void {
	const storage = preferenceStorage(stablePreferences);
	const initial: MotionPreference = {
		enabled: parseMotionEnabled(readPreference(storage, ENABLED_KEY)),
		style: parseMotionStyle(readPreference(storage, STYLE_KEY)),
		durationMs: parseMotionDurationMs(readPreference(storage, DURATION_KEY)),
	};
	const store = useAppStore.getState();
	store.setMotionEnabled(initial.enabled);
	store.setMotionStyle(initial.style);
	store.setMotionDurationMs(initial.durationMs);
	applyMotionPreference(initial, root);
	const stopRipple = root instanceof HTMLElement ? initClickRipple(root) : () => {};

	const stopSub = useAppStore.subscribe((state, previous) => {
		if (
			state.motionEnabled === previous.motionEnabled &&
			state.motionStyle === previous.motionStyle &&
			state.motionDurationMs === previous.motionDurationMs
		) {
			return;
		}
		writePreference(storage, ENABLED_KEY, String(state.motionEnabled));
		writePreference(storage, STYLE_KEY, state.motionStyle);
		writePreference(storage, DURATION_KEY, String(state.motionDurationMs));
		applyMotionPreference(
			{
				enabled: state.motionEnabled,
				style: state.motionStyle,
				durationMs: state.motionDurationMs,
			},
			root,
		);
	});
	return () => {
		stopSub();
		stopRipple();
	};
}
