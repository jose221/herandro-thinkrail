import { useSyncExternalStore } from "react";
import { toast, useAppStore } from "@/store";
import { getTransport } from "@/transport";
import { hydrateTtsConfig, isTtsConfigHydrated, readTtsConfig } from "./config";
import { detectDominantLanguage, hasTablesOrCharts, splitIntoParagraphs } from "./text";

export interface TtsPlayerState {
	activeId: string | null;
	phase: "idle" | "preparing" | "playing" | "paused";
	playbackRate: number;
}

let state: TtsPlayerState = { activeId: null, phase: "idle", playbackRate: 1 };
let activeAudio: HTMLAudioElement | null = null;
let activeCtx: AudioContext | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let runToken = 0;

const listeners = new Set<() => void>();
const preparedTextCache = new Map<string, string>();
const audioCache = new Map<string, { audioBase64: string; mimeType: string }>();
const MAX_AUDIO_CACHE_ENTRIES = 80;
const PREFETCH_AHEAD = 3;

function rememberAudio(key: string, value: { audioBase64: string; mimeType: string }): void {
	if (audioCache.size >= MAX_AUDIO_CACHE_ENTRIES) {
		const oldest = audioCache.keys().next().value;
		if (oldest !== undefined) audioCache.delete(oldest);
	}
	audioCache.set(key, value);
}

function emit(next: TtsPlayerState): void {
	state = next;
	for (const fn of listeners) fn();
}

export function subscribeTtsPlayer(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function getTtsPlayerState(): TtsPlayerState {
	return state;
}

export function useTtsPlayerState(): TtsPlayerState {
	return useSyncExternalStore(subscribeTtsPlayer, getTtsPlayerState);
}

export function stopSpeaking(): void {
	const wasActive = state.activeId !== null;
	runToken += 1;
	if (activeSource) {
		try {
			activeSource.onended = null;
			activeSource.stop();
			activeSource.disconnect();
		} catch {
			// Already stopped.
		}
		activeSource = null;
	}
	if (activeCtx) {
		void activeCtx.close().catch(() => {});
		activeCtx = null;
	}
	if (activeAudio) {
		activeAudio.pause();
		activeAudio.src = "";
		activeAudio = null;
	}
	if (wasActive) {
		void getTransport()
			.request("tts.cancelSynthesis", {})
			.catch(() => {});
	}
	emit({ activeId: null, phase: "idle", playbackRate: state.playbackRate });
}

export function setTtsPlaybackRate(rate: number): void {
	const clamped = Math.max(0.5, Math.min(2.5, rate));
	if (activeSource) {
		activeSource.playbackRate.value = clamped;
	}
	if (activeAudio) {
		activeAudio.playbackRate = clamped;
	}
	emit({ ...state, playbackRate: clamped });
}

export async function togglePauseSpeaking(): Promise<void> {
	if (state.activeId === null) return;
	if (state.phase === "playing") {
		if (activeCtx && activeCtx.state === "running") {
			await activeCtx.suspend().catch(() => {});
		}
		if (activeAudio) activeAudio.pause();
		emit({ ...state, phase: "paused" });
	} else if (state.phase === "paused") {
		if (activeCtx && activeCtx.state === "suspended") {
			await activeCtx.resume().catch(() => {});
		}
		if (activeAudio) void activeAudio.play().catch(() => {});
		emit({ ...state, phase: "playing" });
	}
}

export interface SpeakMessageOverride {
	modelId: string;
	voice: string;
	language: "auto" | "es" | "en";
}

async function fetchParagraphAudio(
	paragraph: string,
	lang: "es" | "en",
	override?: SpeakMessageOverride,
): Promise<{ audioBase64: string; mimeType: string }> {
	const cfg = readTtsConfig();
	if (override || cfg.mode === "local") {
		const modelId = override?.modelId ?? (lang === "es" ? cfg.spanishModelId : cfg.englishModelId);
		const voice = override?.voice ?? (lang === "es" ? cfg.spanishVoice : cfg.englishVoice);
		const supportsAutoLang = modelId.startsWith("qwen3-tts-");
		const language: "auto" | "es" | "en" =
			override?.language ?? (cfg.autoLanguage && supportsAutoLang ? "auto" : lang);
		const cacheKey = `local|${modelId}|${voice}|${language}|${paragraph}`;
		const cached = audioCache.get(cacheKey);
		if (cached) return cached;
		const res = await getTransport().request("tts.synthesizeLocal", {
			modelId,
			voice,
			language,
			input: paragraph,
		});
		rememberAudio(cacheKey, res);
		return res;
	}

	const baseUrl = cfg.openaiBaseUrl;
	const apiKey = cfg.openaiApiKey || undefined;
	const model = cfg.openaiModel;
	const voice = cfg.openaiVoice;

	const cacheKey = `${baseUrl}|${model}|${voice}|${paragraph}`;
	const cached = audioCache.get(cacheKey);
	if (cached) return cached;

	const res = await getTransport().request("tts.synthesize", {
		baseUrl,
		apiKey,
		model,
		voice,
		input: paragraph,
	});
	rememberAudio(cacheKey, res);
	return res;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
	const bin = atob(base64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 1) {
		bytes[i] = bin.charCodeAt(i);
	}
	return bytes.buffer;
}

function playDataUrl(dataUrl: string, token: number): Promise<void> {
	return new Promise((resolve) => {
		if (token !== runToken) {
			resolve();
			return;
		}
		const audio = new Audio(dataUrl);
		audio.playbackRate = state.playbackRate;
		activeAudio = audio;
		audio.onended = () => resolve();
		audio.onerror = () => resolve();
		void audio.play().catch(() => resolve());
	});
}

function playDecodedBuffer(ctx: AudioContext, buffer: AudioBuffer, token: number): Promise<void> {
	return new Promise((resolve) => {
		if (token !== runToken) {
			resolve();
			return;
		}
		const source = ctx.createBufferSource();
		source.buffer = buffer;
		source.playbackRate.value = state.playbackRate;
		source.connect(ctx.destination);
		activeSource = source;
		source.onended = () => {
			if (activeSource === source) activeSource = null;
			resolve();
		};
		source.start();
	});
}

export interface SpeakMessageOptions {
	playbackRate?: number;
	restart?: boolean;
	onComplete?: () => void;
}

export async function speakMessage(
	messageId: string,
	markdown: string,
	override?: SpeakMessageOverride,
	options?: SpeakMessageOptions,
): Promise<void> {
	if (!options?.restart && state.activeId === messageId) {
		stopSpeaking();
		return;
	}
	stopSpeaking();
	if (options?.playbackRate !== undefined) {
		emit({ activeId: null, phase: "idle", playbackRate: options.playbackRate });
	}
	const token = ++runToken;
	let completedNormally = false;
	if (!isTtsConfigHydrated()) {
		try {
			const status = await getTransport().request("tts.status", {});
			hydrateTtsConfig(status.config);
		} catch {
			// Fall back to local/default config if host does not expose tts.status.
		}
	}
	if (token !== runToken) return;
	const cfg = readTtsConfig();
	if (!cfg.enabled) return;

	emit({ activeId: messageId, phase: "preparing", playbackRate: state.playbackRate });
	let text = markdown;

	try {
		if (cfg.readTablesAndCharts && hasTablesOrCharts(text)) {
			const tableCacheKey = `${messageId}|${cfg.tableModel ?? "auto"}|${cfg.tableAcp?.clientId ?? "pi"}|${text.length}`;
			const cached = preparedTextCache.get(tableCacheKey);
			if (cached) {
				text = cached;
			} else {
				const workspaceId = useAppStore.getState().activeWorkspaceId ?? undefined;
				const prepared = await getTransport().request("tts.prepareTables", {
					text,
					workspaceId,
					model: cfg.tableModel ?? undefined,
					thinking: cfg.tableThinking,
					acp: cfg.tableAcp ?? undefined,
				});
				if (prepared.text?.trim()) {
					text = prepared.text.trim();
					preparedTextCache.set(tableCacheKey, text);
				}
			}
		}

		if (token !== runToken) return;
		const detectedLang = detectDominantLanguage(text);
		const lang: "es" | "en" =
			override?.language === "es" || override?.language === "en" ? override.language : detectedLang;
		const chunks = splitIntoParagraphs(text, cfg.readTablesAndCharts);
		if (chunks.length === 0) {
			emit({ activeId: null, phase: "idle", playbackRate: state.playbackRate });
			return;
		}

		const ctx = typeof AudioContext !== "undefined" ? new AudioContext() : null;
		activeCtx = ctx;
		if (ctx && ctx.state === "suspended") {
			void ctx.resume().catch(() => {});
		}

		const decode = async (chunk: { audioBase64: string; mimeType: string }) => {
			if (!ctx) return null;
			try {
				return await ctx.decodeAudioData(base64ToArrayBuffer(chunk.audioBase64));
			} catch {
				return null;
			}
		};

		// Keep up to 3 chunks prefetched and decoded ahead in memory (no temp files written to disk).
		const queue = new Map<
			number,
			Promise<{
				raw: { audioBase64: string; mimeType: string };
				buffer: AudioBuffer | null;
			}>
		>();
		const enqueue = (idx: number) => {
			if (idx >= chunks.length || queue.has(idx) || token !== runToken) return;
			const promise = fetchParagraphAudio(chunks[idx] ?? "", lang, override).then(async (raw) => ({
				raw,
				buffer: await decode(raw),
			}));
			queue.set(idx, promise);
		};

		for (let i = 0; i < chunks.length; i += 1) {
			if (token !== runToken) break;
			for (let ahead = 0; ahead < PREFETCH_AHEAD; ahead += 1) {
				enqueue(i + ahead);
			}
			const currentPromise = queue.get(i);
			if (!currentPromise) break;
			const current = await currentPromise;
			queue.delete(i);
			if (token !== runToken) break;
			enqueue(i + PREFETCH_AHEAD);
			emit({ activeId: messageId, phase: "playing", playbackRate: state.playbackRate });
			if (ctx && current.buffer) {
				await playDecodedBuffer(ctx, current.buffer, token);
			} else {
				await playDataUrl(`data:${current.raw.mimeType};base64,${current.raw.audioBase64}`, token);
			}
		}
		if (token === runToken) completedNormally = true;
	} catch (err) {
		if (token === runToken) {
			toast.error(err instanceof Error ? err.message : "TTS failed");
		}
	} finally {
		if (token === runToken) {
			if (activeCtx) {
				void activeCtx.close().catch(() => {});
				activeCtx = null;
			}
			activeSource = null;
			activeAudio = null;
			emit({ activeId: null, phase: "idle", playbackRate: state.playbackRate });
			if (completedNormally) {
				options?.onComplete?.();
			}
		}
	}
}
