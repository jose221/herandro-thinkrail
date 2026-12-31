import type { AcpModelSelection, ThinkingLevel } from "@thinkrail/contracts";
import { getTransport } from "@/transport";

export type TtsMode = "openai" | "local";

export interface TtsConfig {
	enabled: boolean;
	mode: TtsMode;
	openaiBaseUrl: string;
	openaiApiKey: string;
	openaiModel: string;
	openaiVoice: string;
	localServerUrl: string;
	spanishModelId: string;
	spanishVoice: string;
	englishModelId: string;
	englishVoice: string;
	autoLanguage: boolean;
	readTablesAndCharts: boolean;
	tableModel: string | null;
	tableThinking: ThinkingLevel;
	tableAcp: AcpModelSelection | null;
}

export const DEFAULT_TTS_CONFIG: TtsConfig = {
	enabled: true,
	mode: "local",
	openaiBaseUrl: "https://api.openai.com/v1",
	openaiApiKey: "",
	openaiModel: "gpt-4o-mini-tts",
	openaiVoice: "alloy",
	localServerUrl: "http://127.0.0.1:8880/v1",
	spanishModelId: "phonon-40m-multi",
	spanishVoice: "Ximena",
	englishModelId: "phonon-40m-multi",
	englishVoice: "Zoey",
	autoLanguage: true,
	readTablesAndCharts: false,
	tableModel: null,
	tableThinking: "low",
	tableAcp: null,
};

const STORAGE_KEY = "thinkrail.tts.config";
let cachedConfig: TtsConfig | null = null;
let hydratedFromHost = false;

function readLocalFallback(): TtsConfig {
	try {
		const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
		if (!raw) return { ...DEFAULT_TTS_CONFIG };
		const parsed = JSON.parse(raw) as Partial<TtsConfig>;
		return {
			enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_TTS_CONFIG.enabled,
			mode: parsed.mode === "openai" ? "openai" : "local",
			openaiBaseUrl:
				typeof parsed.openaiBaseUrl === "string"
					? parsed.openaiBaseUrl
					: DEFAULT_TTS_CONFIG.openaiBaseUrl,
			openaiApiKey: typeof parsed.openaiApiKey === "string" ? parsed.openaiApiKey : "",
			openaiModel:
				typeof parsed.openaiModel === "string" && parsed.openaiModel.trim()
					? parsed.openaiModel
					: DEFAULT_TTS_CONFIG.openaiModel,
			openaiVoice:
				typeof parsed.openaiVoice === "string" && parsed.openaiVoice.trim()
					? parsed.openaiVoice
					: DEFAULT_TTS_CONFIG.openaiVoice,
			localServerUrl:
				typeof parsed.localServerUrl === "string" && parsed.localServerUrl.trim()
					? parsed.localServerUrl
					: DEFAULT_TTS_CONFIG.localServerUrl,
			spanishModelId:
				typeof parsed.spanishModelId === "string" && parsed.spanishModelId
					? parsed.spanishModelId
					: DEFAULT_TTS_CONFIG.spanishModelId,
			spanishVoice:
				typeof parsed.spanishVoice === "string" && parsed.spanishVoice
					? parsed.spanishVoice
					: DEFAULT_TTS_CONFIG.spanishVoice,
			englishModelId:
				typeof parsed.englishModelId === "string" && parsed.englishModelId
					? parsed.englishModelId
					: DEFAULT_TTS_CONFIG.englishModelId,
			englishVoice:
				typeof parsed.englishVoice === "string" && parsed.englishVoice
					? parsed.englishVoice
					: DEFAULT_TTS_CONFIG.englishVoice,
			autoLanguage:
				typeof parsed.autoLanguage === "boolean"
					? parsed.autoLanguage
					: DEFAULT_TTS_CONFIG.autoLanguage,
			readTablesAndCharts:
				typeof parsed.readTablesAndCharts === "boolean"
					? parsed.readTablesAndCharts
					: DEFAULT_TTS_CONFIG.readTablesAndCharts,
			tableModel:
				typeof parsed.tableModel === "string" && parsed.tableModel.trim()
					? parsed.tableModel.trim()
					: null,
			tableThinking:
				parsed.tableThinking === "off" ||
				parsed.tableThinking === "minimal" ||
				parsed.tableThinking === "low" ||
				parsed.tableThinking === "medium" ||
				parsed.tableThinking === "high" ||
				parsed.tableThinking === "xhigh"
					? parsed.tableThinking
					: DEFAULT_TTS_CONFIG.tableThinking,
			tableAcp:
				parsed.tableAcp && typeof parsed.tableAcp.clientId === "string" ? parsed.tableAcp : null,
		};
	} catch {
		return { ...DEFAULT_TTS_CONFIG };
	}
}

export function readTtsConfig(): TtsConfig {
	if (!cachedConfig) {
		cachedConfig = readLocalFallback();
	}
	return cachedConfig;
}

export function hydrateTtsConfig(remote: Partial<TtsConfig>): TtsConfig {
	const merged: TtsConfig = {
		...readTtsConfig(),
		...remote,
	};
	cachedConfig = merged;
	hydratedFromHost = true;
	try {
		globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(merged));
	} catch {}
	return merged;
}

export function isTtsConfigHydrated(): boolean {
	return hydratedFromHost;
}

export function writeTtsConfig(config: TtsConfig): void {
	cachedConfig = config;
	hydratedFromHost = true;
	try {
		globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(config));
	} catch {}
	try {
		const { localServerUrl: _unused, ...payload } = config;
		void getTransport()
			.request("tts.setConfig", payload)
			.catch(() => {});
	} catch {
		// Transport may not be initialized in unit tests.
	}
}
