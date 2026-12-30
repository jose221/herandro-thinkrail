import type { AcpModelSelection, ThinkingLevel } from "@thinkrail/contracts";

export interface VoiceSmartConfig {
	enabled: boolean;
	keepListeningAfterSend: boolean;
	sendPhrases: string[];
	deleteLastPhrases: string[];
	clearAllPhrases: string[];
	stopPhrases: string[];
	semanticCleanupEnabled: boolean;
	correctionHints: string[];
	model: string | null;
	thinking: ThinkingLevel;
	acp: AcpModelSelection | null;
}

export const DEFAULT_VOICE_SMART_CONFIG: VoiceSmartConfig = {
	enabled: false,
	keepListeningAfterSend: true,
	sendPhrases: ["enviar ahora", "listo enviar", "mandalo", "send now"],
	deleteLastPhrases: ["borra ultima frase", "borra la ultima frase", "delete last sentence"],
	clearAllPhrases: ["limpia todo", "borra todo", "clear all"],
	stopPhrases: ["cierra voz", "cancelar voz", "detener voz", "close voice", "stop voice"],
	semanticCleanupEnabled: false,
	correctionHints: [
		"mejor dicho",
		"perdon",
		"en vez de",
		"borra la parte de",
		"corrige",
		"actually",
		"sorry",
		"instead of",
	],
	model: null,
	thinking: "low",
	acp: null,
};

const STORAGE_KEY = "thinkrail.voice.smartConfig";

export function parsePhraseList(raw: string): string[] {
	return raw
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
}

export function formatPhraseList(phrases: readonly string[]): string {
	return phrases.join(", ");
}

export function normalizeVoiceText(text: string): string {
	return text
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.replace(/[.,!?;:¿¡"'“”«»()[\]{}]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function readVoiceSmartConfig(): VoiceSmartConfig {
	try {
		const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
		if (!raw) return { ...DEFAULT_VOICE_SMART_CONFIG };
		const parsed = JSON.parse(raw) as Partial<VoiceSmartConfig>;
		const stringList = (value: unknown, fallback: string[]) =>
			Array.isArray(value)
				? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
				: fallback;
		return {
			enabled:
				typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_VOICE_SMART_CONFIG.enabled,
			keepListeningAfterSend:
				typeof parsed.keepListeningAfterSend === "boolean"
					? parsed.keepListeningAfterSend
					: DEFAULT_VOICE_SMART_CONFIG.keepListeningAfterSend,
			sendPhrases: stringList(parsed.sendPhrases, DEFAULT_VOICE_SMART_CONFIG.sendPhrases),
			deleteLastPhrases: stringList(
				parsed.deleteLastPhrases,
				DEFAULT_VOICE_SMART_CONFIG.deleteLastPhrases,
			),
			clearAllPhrases: stringList(
				parsed.clearAllPhrases,
				DEFAULT_VOICE_SMART_CONFIG.clearAllPhrases,
			),
			stopPhrases: stringList(parsed.stopPhrases, DEFAULT_VOICE_SMART_CONFIG.stopPhrases),
			semanticCleanupEnabled:
				typeof parsed.semanticCleanupEnabled === "boolean"
					? parsed.semanticCleanupEnabled
					: DEFAULT_VOICE_SMART_CONFIG.semanticCleanupEnabled,
			correctionHints: stringList(
				parsed.correctionHints,
				DEFAULT_VOICE_SMART_CONFIG.correctionHints,
			),
			model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : null,
			thinking:
				parsed.thinking === "off" ||
				parsed.thinking === "minimal" ||
				parsed.thinking === "low" ||
				parsed.thinking === "medium" ||
				parsed.thinking === "high" ||
				parsed.thinking === "xhigh"
					? parsed.thinking
					: DEFAULT_VOICE_SMART_CONFIG.thinking,
			acp: parsed.acp && typeof parsed.acp.clientId === "string" ? parsed.acp : null,
		};
	} catch {
		return { ...DEFAULT_VOICE_SMART_CONFIG };
	}
}

export function writeVoiceSmartConfig(config: VoiceSmartConfig): void {
	try {
		globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(config));
	} catch {}
}

export type VoiceCommandKind = "send" | "deleteLast" | "clearAll" | "stop";

export interface VoiceCommandMatch {
	kind: VoiceCommandKind;
	/** Text before the trailing command phrase (may be empty if only the command was spoken). */
	rest: string;
}

function stripTrailingPhrase(raw: string, phrase: string): string | null {
	const normPhrase = normalizeVoiceText(phrase);
	if (!normPhrase) return null;
	const escaped = normPhrase
		.split(" ")
		.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join("[\\s.,!?;:¿¡]*");
	const normRaw = raw.normalize("NFD").replace(/\p{Diacritic}/gu, "");
	const regex = new RegExp(`(?:^|[\\s,;:¿¡]+)(${escaped})[\\s.,!?;:¿¡]*$`, "i");
	const match = regex.exec(normRaw);
	if (!match) return null;
	const idx = match.index;
	return raw
		.slice(0, idx)
		.replace(/[\s,;:]+$/g, "")
		.trim();
}

export function matchVoiceCommand(
	text: string,
	config: VoiceSmartConfig,
): VoiceCommandMatch | null {
	if (!config.enabled) return null;
	const groups: Array<[VoiceCommandKind, readonly string[]]> = [
		["stop", config.stopPhrases],
		["clearAll", config.clearAllPhrases],
		["deleteLast", config.deleteLastPhrases],
		["send", config.sendPhrases],
	];
	for (const [kind, phrases] of groups) {
		for (const phrase of phrases) {
			const rest = stripTrailingPhrase(text, phrase);
			if (rest !== null) return { kind, rest };
		}
	}
	return null;
}

export function needsSemanticCleanup(text: string, config: VoiceSmartConfig): boolean {
	if (!config.semanticCleanupEnabled || !text.trim()) return false;
	const normalized = normalizeVoiceText(text);
	if (!normalized) return false;
	return config.correctionHints.some((hint) => {
		const normHint = normalizeVoiceText(hint);
		return normHint.length > 0 && normalized.includes(normHint);
	});
}

export function dropLastSentence(text: string): string {
	const trimmed = text.trim();
	if (!trimmed) return "";
	const match = /^([\s\S]*?[.!?])\s+[^.!?]+[.!?]*$/.exec(trimmed);
	return match?.[1] ? match[1].trim() : "";
}
