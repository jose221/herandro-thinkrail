export {
	DEFAULT_TTS_CONFIG,
	hydrateTtsConfig,
	isTtsConfigHydrated,
	readTtsConfig,
	type TtsConfig,
	type TtsMode,
	writeTtsConfig,
} from "./config";
export {
	setTtsPlaybackRate,
	speakMessage,
	stopSpeaking,
	togglePauseSpeaking,
	useTtsPlayerState,
} from "./player";
export { ReadAloudButton } from "./ReadAloudButton";
export { detectDominantLanguage, hasTablesOrCharts, splitIntoParagraphs } from "./text";
