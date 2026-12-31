import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AcpModelSelection, ThinkingLevel } from "@thinkrail/contracts";
import { dataDir } from "../persistence";

export interface TtsHostConfig {
	enabled: boolean;
	mode: "openai" | "local";
	openaiBaseUrl: string;
	openaiApiKey: string;
	openaiModel: string;
	openaiVoice: string;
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

export const DEFAULT_TTS_HOST_CONFIG: TtsHostConfig = {
	enabled: true,
	mode: "local",
	openaiBaseUrl: "https://api.openai.com/v1",
	openaiApiKey: "",
	openaiModel: "gpt-4o-mini-tts",
	openaiVoice: "alloy",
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

function configPath(): string {
	return join(dataDir(), "tts", "config.json");
}

function normalizeThinking(value: unknown): ThinkingLevel {
	if (
		value === "off" ||
		value === "minimal" ||
		value === "low" ||
		value === "medium" ||
		value === "high" ||
		value === "xhigh"
	) {
		return value;
	}
	return DEFAULT_TTS_HOST_CONFIG.tableThinking;
}

function mergeConfig(base: TtsHostConfig, patch: Partial<TtsHostConfig>): TtsHostConfig {
	return {
		enabled: typeof patch.enabled === "boolean" ? patch.enabled : base.enabled,
		mode: patch.mode === "openai" ? "openai" : patch.mode === "local" ? "local" : base.mode,
		openaiBaseUrl:
			typeof patch.openaiBaseUrl === "string" ? patch.openaiBaseUrl : base.openaiBaseUrl,
		openaiApiKey: typeof patch.openaiApiKey === "string" ? patch.openaiApiKey : base.openaiApiKey,
		openaiModel:
			typeof patch.openaiModel === "string" && patch.openaiModel.trim()
				? patch.openaiModel
				: base.openaiModel,
		openaiVoice:
			typeof patch.openaiVoice === "string" && patch.openaiVoice.trim()
				? patch.openaiVoice
				: base.openaiVoice,
		spanishModelId:
			typeof patch.spanishModelId === "string" && patch.spanishModelId
				? patch.spanishModelId
				: base.spanishModelId,
		spanishVoice:
			typeof patch.spanishVoice === "string" && patch.spanishVoice
				? patch.spanishVoice
				: base.spanishVoice,
		englishModelId:
			typeof patch.englishModelId === "string" && patch.englishModelId
				? patch.englishModelId
				: base.englishModelId,
		englishVoice:
			typeof patch.englishVoice === "string" && patch.englishVoice
				? patch.englishVoice
				: base.englishVoice,
		autoLanguage: typeof patch.autoLanguage === "boolean" ? patch.autoLanguage : base.autoLanguage,
		readTablesAndCharts:
			typeof patch.readTablesAndCharts === "boolean"
				? patch.readTablesAndCharts
				: base.readTablesAndCharts,
		tableModel:
			patch.tableModel === null
				? null
				: typeof patch.tableModel === "string" && patch.tableModel.trim()
					? patch.tableModel.trim()
					: base.tableModel,
		tableThinking:
			patch.tableThinking !== undefined
				? normalizeThinking(patch.tableThinking)
				: base.tableThinking,
		tableAcp:
			patch.tableAcp === null
				? null
				: patch.tableAcp && typeof patch.tableAcp.clientId === "string"
					? patch.tableAcp
					: base.tableAcp,
	};
}

export function readTtsHostConfig(): TtsHostConfig {
	try {
		const path = configPath();
		if (!existsSync(path)) return { ...DEFAULT_TTS_HOST_CONFIG };
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<TtsHostConfig>;
		return mergeConfig(DEFAULT_TTS_HOST_CONFIG, parsed);
	} catch {
		return { ...DEFAULT_TTS_HOST_CONFIG };
	}
}

export function writeTtsHostConfig(patch: Partial<TtsHostConfig>): TtsHostConfig {
	const current = readTtsHostConfig();
	const next = mergeConfig(current, patch);
	const path = configPath();
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify(next, null, 2), { mode: 0o600 });
	chmodSync(path, 0o600);
	return next;
}
