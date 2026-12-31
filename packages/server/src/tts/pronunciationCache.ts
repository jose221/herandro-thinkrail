import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dataDir } from "../persistence";

const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGES = 120;
const MAX_DICT_ENTRIES = 1000;

export type TtsDictName = "esToEn" | "enToEs" | "fixes";

export interface PronunciationPatch {
	esToEn?: Record<string, string>;
	enToEs?: Record<string, string>;
	fixes?: Record<string, string>;
}

interface SpeechCacheFile {
	messages: Record<string, { text: string; expiresAt: number }>;
	esToEn: Record<string, string>;
	enToEs: Record<string, string>;
	fixes: Record<string, string>;
}

export const BASELINE_ES_TO_EN: Record<string, string> = {
	localhost: "localjost",
	deploy: "diplói",
	build: "bild",
	endpoint: "éndpoint",
	endpoints: "éndpoints",
	commit: "cómit",
	commits: "cómits",
	branch: "branch",
	merge: "merch",
	pull: "pul",
	push: "push",
	timeout: "táimaut",
	token: "tóken",
	tokens: "tókens",
	stream: "strim",
	streaming: "stríming",
	backend: "báckend",
	frontend: "fróntend",
	cache: "caché",
	debug: "dibág",
	request: "ricüést",
	response: "rispóns",
	payload: "péilod",
	chunk: "chonq",
	chunks: "chonqs",
};

export const BASELINE_FIXES: Record<string, string> = {
	JSON: "yeison",
	SQL: "ese cu ele",
	API: "a pi ai",
	APIs: "a pi ais",
	URL: "u erre ele",
	URLs: "u erre eles",
	CLI: "ce ele i",
	SDK: "ese de ka",
	UI: "u i",
	UX: "u equis",
	RAM: "ram",
	CPU: "ce pe u",
	GPU: "ge pe u",
	TTS: "te te ese",
	WASM: "uásam",
};

function cachePath(): string {
	return join(dataDir(), "tts", "speech-cache.json");
}

function emptyCache(): SpeechCacheFile {
	return { messages: {}, esToEn: {}, enToEs: {}, fixes: {} };
}

function normalizeDictMap(raw: unknown): Record<string, string> {
	if (!raw || typeof raw !== "object") return {};
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		const key = k.trim();
		const value =
			typeof v === "string"
				? v.trim()
				: v && typeof v === "object" && typeof (v as { value?: unknown }).value === "string"
					? (v as { value: string }).value.trim()
					: "";
		if (!key || !value || key.length > 60 || value.length > 120) continue;
		out[key] = value;
	}
	return Object.fromEntries(Object.entries(out).slice(-MAX_DICT_ENTRIES));
}

function pruneMessages(
	map: Record<string, { text: string; expiresAt: number }>,
	now: number,
): Record<string, { text: string; expiresAt: number }> {
	const alive = Object.entries(map).filter(([, v]) => v && v.expiresAt > now);
	alive.sort((a, b) => b[1].expiresAt - a[1].expiresAt);
	return Object.fromEntries(alive.slice(0, MAX_MESSAGES));
}

function readCache(): SpeechCacheFile {
	const now = Date.now();
	try {
		const path = cachePath();
		if (!existsSync(path)) return emptyCache();
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<SpeechCacheFile>;
		return {
			messages: pruneMessages(parsed.messages ?? {}, now),
			esToEn: normalizeDictMap(parsed.esToEn),
			enToEs: normalizeDictMap(parsed.enToEs),
			fixes: normalizeDictMap(parsed.fixes),
		};
	} catch {
		return emptyCache();
	}
}

function writeCache(cache: SpeechCacheFile): void {
	try {
		const path = cachePath();
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, JSON.stringify(cache, null, 2), "utf8");
	} catch {
		// Non-fatal cache write error.
	}
}

function messageKey(text: string): string {
	return createHash("sha256").update(text.trim()).digest("hex").slice(0, 24);
}

export function getCachedPreparedMessage(rawText: string): string | null {
	const cache = readCache();
	const entry = cache.messages[messageKey(rawText)];
	return entry ? entry.text : null;
}

function escapeRegExp(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectSpanishBias(text: string): boolean {
	return /[áéíóúñü¿¡]/i.test(text) || /\b(el|la|los|las|que|para|con|una|está|pero)\b/i.test(text);
}

export function applyPronunciationDictionaries(text: string): string {
	const cache = readCache();
	const isSpanish = detectSpanishBias(text);
	let out = text;

	const fixes: Record<string, string> = {
		...(isSpanish ? BASELINE_FIXES : {}),
		...cache.fixes,
	};
	for (const [term, replacement] of Object.entries(fixes)) {
		if (!term || !replacement) continue;
		out = out.replace(new RegExp(`\\b${escapeRegExp(term)}\\b`, "g"), replacement);
	}

	const crossDict: Record<string, string> = isSpanish
		? { ...BASELINE_ES_TO_EN, ...cache.esToEn }
		: cache.enToEs;

	for (const [term, replacement] of Object.entries(crossDict)) {
		if (!term || !replacement) continue;
		out = out.replace(new RegExp(`\\b${escapeRegExp(term)}\\b`, "gi"), replacement);
	}

	return out;
}

function mergeDictEntries(
	target: Record<string, string>,
	incoming: Record<string, string> | undefined,
): void {
	if (!incoming || typeof incoming !== "object") return;
	for (const [k, v] of Object.entries(incoming)) {
		const key = k.trim();
		const value = typeof v === "string" ? v.trim() : "";
		if (!key || !value || key.length > 60 || value.length > 120) continue;
		target[key] = value;
	}
}

export function savePreparedMessageAndDict(
	rawText: string,
	preparedText: string,
	patch?: PronunciationPatch,
): void {
	const now = Date.now();
	const cache = readCache();
	cache.messages[messageKey(rawText)] = { text: preparedText, expiresAt: now + MESSAGE_TTL_MS };
	if (patch) {
		mergeDictEntries(cache.esToEn, patch.esToEn);
		mergeDictEntries(cache.enToEs, patch.enToEs);
		mergeDictEntries(cache.fixes, patch.fixes);
	}
	cache.messages = pruneMessages(cache.messages, now);
	cache.esToEn = normalizeDictMap(cache.esToEn);
	cache.enToEs = normalizeDictMap(cache.enToEs);
	cache.fixes = normalizeDictMap(cache.fixes);
	writeCache(cache);
}

export interface PronunciationDictSnapshot {
	fileBytes: number;
	messageCount: number;
	esToEn: Record<string, string>;
	enToEs: Record<string, string>;
	fixes: Record<string, string>;
}

export function getPronunciationDictSnapshot(): PronunciationDictSnapshot {
	const path = cachePath();
	let fileBytes = 0;
	try {
		if (existsSync(path)) fileBytes = statSync(path).size;
	} catch {
		fileBytes = 0;
	}
	const cache = readCache();
	return {
		fileBytes,
		messageCount: Object.keys(cache.messages).length,
		esToEn: cache.esToEn,
		enToEs: cache.enToEs,
		fixes: cache.fixes,
	};
}

export function upsertPronunciationEntry(
	dict: TtsDictName,
	term: string,
	spoken: string,
): PronunciationDictSnapshot {
	const key = term.trim();
	const value = spoken.trim();
	if (!key || !value) throw new Error("Both term and spoken pronunciation are required.");
	const cache = readCache();
	cache[dict][key] = value;
	writeCache(cache);
	return getPronunciationDictSnapshot();
}

export function deletePronunciationEntry(
	dict: TtsDictName,
	term: string,
): PronunciationDictSnapshot {
	const cache = readCache();
	delete cache[dict][term];
	writeCache(cache);
	return getPronunciationDictSnapshot();
}

export function clearPronunciationCache(
	scope: "all" | "messages" | TtsDictName,
): PronunciationDictSnapshot {
	const cache = readCache();
	if (scope === "all") {
		writeCache(emptyCache());
	} else if (scope === "messages") {
		cache.messages = {};
		writeCache(cache);
	} else {
		cache[scope] = {};
		writeCache(cache);
	}
	return getPronunciationDictSnapshot();
}
