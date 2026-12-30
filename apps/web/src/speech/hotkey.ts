import { isImeComposing } from "@thinkrail/ui/keyboard";
import {
	hasLayer,
	hasPlatformModifier,
	isTextEntryTarget,
	MODAL_LAYER_SELECTOR,
	platformFamily,
} from "@/lib";
import { dictationFieldOf, inExcludedRoot } from "./field";
import type { DictationPhase } from "./session";

export const HOLD_MS = 300;

export function isDictationChord(
	event: Pick<KeyboardEvent, "code" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">,
	platform?: string,
): boolean {
	return (
		event.code === "Space" &&
		event.shiftKey &&
		!event.altKey &&
		hasPlatformModifier(event, platform)
	);
}

export function dictationShortcutLabel(platform?: string): string {
	return platformFamily(platform) === "apple" ? "⌘⇧Space" : "Ctrl+Shift+Space";
}

/**
 * The field the chord dictates into: the focused text field, else, when nothing else owns the
 * keyboard (no modal, no other editor focused), the most recently focused chat composer.
 */
export function chordTarget(
	lastFallback: HTMLElement | null,
	dictating: HTMLElement | null,
): HTMLElement | null {
	if (dictating?.contains(document.activeElement)) return dictating;
	const focused = dictationFieldOf(document.activeElement);
	if (focused) return focused;
	const active = document.activeElement;
	if (
		hasLayer(document, MODAL_LAYER_SELECTOR) ||
		isTextEntryTarget(active) ||
		inExcludedRoot(active)
	) {
		return null;
	}
	if (lastFallback?.isConnected) return lastFallback;
	return document.querySelector<HTMLElement>("[data-dictation-fallback]");
}

export interface ChordHandlers {
	/** Starts or stops on `target`; returns whether this press started a dictation. */
	press: (target: HTMLElement) => boolean;
	release: () => void;
	lastFallback: () => HTMLElement | null;
	/** The field a dictation is running in: read-only meanwhile, so no longer "eligible". */
	dictating: () => HTMLElement | null;
}

export function stopsDictation(
	event: Pick<
		KeyboardEvent,
		| "key"
		| "altKey"
		| "ctrlKey"
		| "metaKey"
		| "shiftKey"
		| "isComposing"
		| "keyCode"
		| "defaultPrevented"
	>,
	dictating: { contains(node: Node | null): boolean } | null,
	target: Node | null,
	phase: DictationPhase,
): boolean {
	return (
		event.key === "Escape" &&
		!event.altKey &&
		!event.ctrlKey &&
		!event.metaKey &&
		!event.shiftKey &&
		!event.defaultPrevented &&
		!isImeComposing(event) &&
		(phase === "connecting" || phase === "listening") &&
		dictating?.contains(target) === true
	);
}

export function installDictationEscape(
	dictating: () => HTMLElement | null,
	phase: () => DictationPhase,
	stop: () => void,
): () => void {
	const onKeyDown = (event: KeyboardEvent) => {
		const target = event.composedPath()[0];
		const node = target instanceof Node ? target : null;
		if (!stopsDictation(event, dictating(), node, phase())) return;
		event.preventDefault();
		stop();
	};
	document.addEventListener("keydown", onKeyDown);
	return () => document.removeEventListener("keydown", onKeyDown);
}

export interface DictationSendShortcut {
	key: string;
	code: string;
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
}

export const DEFAULT_DICTATION_SEND_SHORTCUT: DictationSendShortcut = {
	key: "Enter",
	code: "Enter",
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	shiftKey: false,
};

const SEND_SHORTCUT_STORAGE_KEY = "thinkrail.voice.sendShortcut";

export function readDictationSendShortcut(): DictationSendShortcut {
	try {
		const raw = globalThis.localStorage?.getItem(SEND_SHORTCUT_STORAGE_KEY);
		if (!raw) return DEFAULT_DICTATION_SEND_SHORTCUT;
		const parsed = JSON.parse(raw) as Partial<DictationSendShortcut>;
		if (typeof parsed.key !== "string" || typeof parsed.code !== "string") {
			return DEFAULT_DICTATION_SEND_SHORTCUT;
		}
		return {
			key: parsed.key,
			code: parsed.code,
			altKey: Boolean(parsed.altKey),
			ctrlKey: Boolean(parsed.ctrlKey),
			metaKey: Boolean(parsed.metaKey),
			shiftKey: Boolean(parsed.shiftKey),
		};
	} catch {
		return DEFAULT_DICTATION_SEND_SHORTCUT;
	}
}

export function writeDictationSendShortcut(shortcut: DictationSendShortcut): void {
	try {
		globalThis.localStorage?.setItem(SEND_SHORTCUT_STORAGE_KEY, JSON.stringify(shortcut));
	} catch {}
}

export function resetDictationSendShortcut(): void {
	try {
		globalThis.localStorage?.removeItem(SEND_SHORTCUT_STORAGE_KEY);
	} catch {}
}

export function isDefaultDictationSendShortcut(shortcut: DictationSendShortcut): boolean {
	return (
		shortcut.code === DEFAULT_DICTATION_SEND_SHORTCUT.code &&
		shortcut.altKey === DEFAULT_DICTATION_SEND_SHORTCUT.altKey &&
		shortcut.ctrlKey === DEFAULT_DICTATION_SEND_SHORTCUT.ctrlKey &&
		shortcut.metaKey === DEFAULT_DICTATION_SEND_SHORTCUT.metaKey &&
		shortcut.shiftKey === DEFAULT_DICTATION_SEND_SHORTCUT.shiftKey
	);
}

export function formatDictationSendShortcut(
	shortcut: DictationSendShortcut,
	platform?: string,
): string {
	const apple = platformFamily(platform) === "apple";
	const parts: string[] = [];
	if (shortcut.ctrlKey) parts.push(apple ? "⌃" : "Ctrl");
	if (shortcut.altKey) parts.push(apple ? "⌥" : "Alt");
	if (shortcut.shiftKey) parts.push(apple ? "⇧" : "Shift");
	if (shortcut.metaKey) parts.push(apple ? "⌘" : "Meta");
	const keyLabel =
		shortcut.key === " "
			? "Space"
			: shortcut.key.length === 1
				? shortcut.key.toUpperCase()
				: shortcut.key;
	parts.push(keyLabel);
	return apple ? parts.join("") : parts.join("+");
}

export function submitsDictation(
	event: Pick<
		KeyboardEvent,
		| "key"
		| "code"
		| "altKey"
		| "ctrlKey"
		| "metaKey"
		| "shiftKey"
		| "isComposing"
		| "keyCode"
		| "defaultPrevented"
	>,
	dictating: { contains(node: Node | null): boolean } | null,
	target: Node | null,
	phase: DictationPhase,
	shortcut: DictationSendShortcut = DEFAULT_DICTATION_SEND_SHORTCUT,
): boolean {
	const keyMatches =
		shortcut.code && event.code ? event.code === shortcut.code : event.key === shortcut.key;
	return (
		keyMatches &&
		event.altKey === shortcut.altKey &&
		event.ctrlKey === shortcut.ctrlKey &&
		event.metaKey === shortcut.metaKey &&
		event.shiftKey === shortcut.shiftKey &&
		!event.defaultPrevented &&
		!isImeComposing(event) &&
		(phase === "connecting" || phase === "listening") &&
		dictating?.contains(target) === true
	);
}

export function installDictationEnter(
	dictating: () => HTMLElement | null,
	phase: () => DictationPhase,
	submit: () => void,
): () => void {
	const onKeyDown = (event: KeyboardEvent) => {
		const target = event.composedPath()[0];
		const node = target instanceof Node ? target : null;
		if (!submitsDictation(event, dictating(), node, phase(), readDictationSendShortcut())) return;
		event.preventDefault();
		event.stopPropagation();
		submit();
	};
	document.addEventListener("keydown", onKeyDown, true);
	return () => document.removeEventListener("keydown", onKeyDown, true);
}

/** ⌘⇧Space / Ctrl+Shift+Space: a tap toggles, holding past `HOLD_MS` is push-to-talk. */
export function installDictationChord(handlers: ChordHandlers): () => void {
	let held: number | null = null;
	const onKeyDown = (event: KeyboardEvent) => {
		if (!isDictationChord(event) || isImeComposing(event)) return;
		const target = chordTarget(handlers.lastFallback(), handlers.dictating());
		if (!target) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.repeat) return;
		target.focus();
		held = handlers.press(target) ? performance.now() : null;
	};
	const onKeyUp = (event: KeyboardEvent) => {
		if (held === null) return;
		if (
			![
				"Space",
				"ShiftLeft",
				"ShiftRight",
				"MetaLeft",
				"MetaRight",
				"ControlLeft",
				"ControlRight",
			].includes(event.code)
		)
			return;
		const at = held;
		held = null;
		if (performance.now() - at >= HOLD_MS) handlers.release();
	};
	window.addEventListener("keydown", onKeyDown, true);
	window.addEventListener("keyup", onKeyUp, true);
	return () => {
		window.removeEventListener("keydown", onKeyDown, true);
		window.removeEventListener("keyup", onKeyUp, true);
	};
}
