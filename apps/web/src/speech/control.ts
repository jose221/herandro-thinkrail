import { useSyncExternalStore } from "react";
import { useAppStore } from "@/store";
import { getTransport } from "@/transport";
import {
	dropLastSentence,
	matchVoiceCommand,
	needsSemanticCleanup,
	readVoiceSmartConfig,
} from "./commands";
import { dictation } from "./dictation";
import { announceDictation, fieldWriter } from "./field";

const owners = new WeakMap<HTMLElement, string>();
let nextOwner = 0;
let active: {
	owner: string;
	element: HTMLElement;
	release: () => void;
	writer: ReturnType<typeof fieldWriter>;
	lastSpoken: () => string;
} | null = null;
let pendingSubmit: {
	owner: string;
	element: HTMLElement;
	restartAfterSend: boolean;
	spoken: string;
	writer: ReturnType<typeof fieldWriter>;
} | null = null;

function ownerOf(element: HTMLElement): string {
	let owner = owners.get(element);
	if (!owner) {
		nextOwner += 1;
		owner = `field-${nextOwner}`;
		owners.set(element, owner);
	}
	return owner;
}

function dispatchEnter(element: HTMLElement): void {
	if (!element.isConnected) return;
	element.focus();
	const event = new KeyboardEvent("keydown", {
		key: "Enter",
		code: "Enter",
		bubbles: true,
		cancelable: true,
	});
	element.dispatchEvent(event);
}

async function finalizeAndSubmit(
	element: HTMLElement,
	spoken: string,
	writer: ReturnType<typeof fieldWriter>,
	restartAfterSend: boolean,
): Promise<void> {
	const config = readVoiceSmartConfig();
	let finalText = spoken.trim();
	if (finalText && needsSemanticCleanup(finalText, config)) {
		try {
			const workspaceId = useAppStore.getState().activeWorkspaceId ?? undefined;
			const response = await getTransport().request("speech.cleanTranscript", {
				text: finalText,
				workspaceId,
				model: config.model ?? undefined,
				thinking: config.thinking,
				acp: config.acp ?? undefined,
			});
			if (response.text?.trim()) {
				finalText = response.text.trim();
				writer.replace(finalText);
			}
		} catch {
			// Keep the raw transcript if cleanup fails.
		}
	}
	await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
	dispatchEnter(element);
	if (restartAfterSend && element.isConnected) {
		setTimeout(() => {
			if (element.isConnected && !active) startDictation(element);
		}, 250);
	}
}

dictation.subscribe(() => {
	const snapshot = dictation.snapshot();
	if (active && (snapshot.ownerId !== active.owner || snapshot.phase === "idle")) {
		const ended = active;
		const pending = pendingSubmit;
		const shouldSubmit =
			pending !== null && pending.owner === ended.owner && snapshot.error === null;
		const spoken = pending?.spoken || ended.lastSpoken();
		const restartAfterSend = shouldSubmit ? pending.restartAfterSend : false;
		if (pending?.owner === ended.owner) pendingSubmit = null;
		active = null;
		ended.release();
		if (shouldSubmit) {
			void finalizeAndSubmit(ended.element, spoken, ended.writer, restartAfterSend);
		}
	}
});

export function dictatingElement(): HTMLElement | null {
	return active?.element ?? null;
}

/** The field being dictated into, for render; it changes only together with the controller snapshot. */
export function useDictatingElement(): HTMLElement | null {
	return useSyncExternalStore(dictation.subscribe, dictatingElement);
}

/** Dictates into `element`: locks it, writes through its field writer, and stops on blur or removal. */
export function startDictation(element: HTMLElement): void {
	const owner = ownerOf(element);
	element.focus();
	const writer = fieldWriter(element);
	const unlock = writer.lock();
	const onBlur = () =>
		setTimeout(() => {
			if (!document.hasFocus() || !element.contains(document.activeElement)) dictation.stop(owner);
		});
	element.addEventListener("blur", onBlur);
	const removal = new MutationObserver(() => {
		if (!element.isConnected) dictation.stop(owner);
	});
	removal.observe(document.documentElement, { childList: true, subtree: true });
	const release = () => {
		unlock();
		removal.disconnect();
		element.removeEventListener("blur", onBlur);
		announceDictation(element, false);
	};
	let latestSpoken = "";
	dictation.start({
		ownerId: owner,
		replace: (spoken) => {
			latestSpoken = spoken;
			writer.replace(spoken);
		},
		onFinal: (chunk, finals) => {
			const config = readVoiceSmartConfig();
			if (!config.enabled) return undefined;
			const match = matchVoiceCommand(chunk, config);
			if (!match) return undefined;
			const nextFinals = match.rest ? [...finals, match.rest] : [...finals];
			if (match.kind === "clearAll") {
				return { finals: [] };
			}
			if (match.kind === "deleteLast") {
				const joined = nextFinals.join(" ").trim();
				const trimmed = dropLastSentence(joined);
				return { finals: trimmed ? [trimmed] : [] };
			}
			if (match.kind === "stop") {
				return { finals: nextFinals, action: "stop" };
			}
			if (match.kind === "send") {
				pendingSubmit = {
					owner,
					element,
					restartAfterSend: config.keepListeningAfterSend,
					spoken: nextFinals.join(" ").trim(),
					writer,
				};
				return { finals: nextFinals, action: "send" };
			}
			return undefined;
		},
	});
	active = { owner, element, release, writer, lastSpoken: () => latestSpoken };
	announceDictation(element, true);
}

export function stopDictation(): void {
	if (!active) return;
	if (pendingSubmit?.owner === active.owner) pendingSubmit = null;
	dictation.stop(active.owner);
}

/** Stops recording, waits for the final transcript commit, optionally cleans it, then presses Enter. */
export function stopAndSendDictation(): void {
	if (!active) return;
	pendingSubmit = {
		owner: active.owner,
		element: active.element,
		restartAfterSend: false,
		spoken: active.lastSpoken(),
		writer: active.writer,
	};
	dictation.stop(active.owner);
}
