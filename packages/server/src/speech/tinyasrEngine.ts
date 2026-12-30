import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

interface TinyasrExports {
	memory: WebAssembly.Memory;
	tinyasr_alloc(bytes: number): number;
	tinyasr_dealloc(ptr: number, bytes: number): void;
	tinyasr_load(
		modelPtr: number,
		modelLen: number,
		vadPtr: number,
		vadLen: number,
		errPtr: number,
		errLen: number,
	): number;
	tinyasr_clock(): number;
	tinyasr_session_new(
		model: number,
		langPtr: number,
		clock: number,
		beam: number,
		flags: number,
		errPtr: number,
		errLen: number,
	): number;
	tinyasr_session_push(session: number, pcmPtr: number, samples: number): number;
	tinyasr_session_finish(session: number): number;
	tinyasr_session_free(session: number): void;
}

export interface TinyasrEventBatch {
	partials: string[];
	finals: string[];
}

export interface TinyasrSession {
	pushPcm16(pcm16Le: Uint8Array): TinyasrEventBatch;
	finish(): TinyasrEventBatch;
	close(): void;
}

interface LoadedTinyasr {
	key: string;
	exports: TinyasrExports;
	modelPtr: number;
}

const BEAM_GREEDY = 1;
const decoder = new TextDecoder();
const encoder = new TextEncoder();

let cached: LoadedTinyasr | null = null;

function readCString(memory: WebAssembly.Memory, ptr: number): string {
	if (!ptr) return "";
	const bytes = new Uint8Array(memory.buffer);
	let end = ptr;
	while (end < bytes.length && bytes[end] !== 0) end++;
	return decoder.decode(bytes.subarray(ptr, end));
}

function writeBytes(ex: TinyasrExports, data: Uint8Array): [number, number] {
	const ptr = ex.tinyasr_alloc(data.byteLength);
	new Uint8Array(ex.memory.buffer).set(data, ptr);
	return [ptr, data.byteLength];
}

function readGunzipped(path: string): Uint8Array {
	const raw = readFileSync(path);
	return path.endsWith(".gz") ? new Uint8Array(gunzipSync(raw)) : new Uint8Array(raw);
}

function wordText(item: unknown): string {
	if (typeof item === "string") return item;
	if (typeof item === "object" && item !== null) {
		const text = Reflect.get(item, "text") ?? Reflect.get(item, "word");
		if (typeof text === "string") return text;
	}
	return "";
}

function joinWords(items: unknown): string {
	if (!Array.isArray(items)) return "";
	return items
		.map(wordText)
		.filter((part) => part.length > 0)
		.join(" ")
		.replace(/\s+([.,!?;:])/g, "$1")
		.trim();
}

function parseEvents(raw: string): TinyasrEventBatch {
	const finals: string[] = [];
	const partials: string[] = [];
	if (!raw) return { partials, finals };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { partials, finals };
	}
	if (!Array.isArray(parsed)) return { partials, finals };
	for (const event of parsed) {
		if (typeof event !== "object" || event === null) continue;
		const type = Reflect.get(event, "type");
		if (type === "commit") {
			const text = joinWords(Reflect.get(event, "words"));
			if (text) finals.push(text);
		} else if (type === "partial") {
			const open = joinWords(Reflect.get(event, "open"));
			const tail = joinWords(Reflect.get(event, "tail"));
			const text = [open, tail].filter(Boolean).join(" ").trim();
			if (text) partials.push(text);
		}
	}
	return { partials, finals };
}

function pcm16ToFloat32(pcm16Le: Uint8Array): Float32Array {
	const sampleCount = Math.floor(pcm16Le.byteLength / 2);
	const out = new Float32Array(sampleCount);
	const view = new DataView(pcm16Le.buffer, pcm16Le.byteOffset, sampleCount * 2);
	for (let i = 0; i < sampleCount; i++) {
		out[i] = view.getInt16(i * 2, true) / 32768;
	}
	return out;
}

function ensureLoaded(wasmPath: string, vadPath: string, modelPath: string): LoadedTinyasr {
	const key = `${wasmPath}|${vadPath}|${modelPath}`;
	if (cached?.key === key) return cached;
	const wasmBytes = readFileSync(wasmPath);
	const instance = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
		env: { now: () => performance.now() },
	});
	const exports = instance.exports as unknown as TinyasrExports;
	const modelBytes = readGunzipped(modelPath);
	const vadBytes = readGunzipped(vadPath);
	const [modelBufPtr, modelBufLen] = writeBytes(exports, modelBytes);
	const [vadBufPtr, vadBufLen] = writeBytes(exports, vadBytes);
	const errPtr = exports.tinyasr_alloc(256);
	let modelPtr = 0;
	try {
		new Uint8Array(exports.memory.buffer)[errPtr] = 0;
		modelPtr = exports.tinyasr_load(modelBufPtr, modelBufLen, vadBufPtr, vadBufLen, errPtr, 256);
		if (!modelPtr) {
			const message = readCString(exports.memory, errPtr);
			throw new Error(message || "failed to load TinyASR model");
		}
	} finally {
		exports.tinyasr_dealloc(modelBufPtr, modelBufLen);
		exports.tinyasr_dealloc(vadBufPtr, vadBufLen);
		exports.tinyasr_dealloc(errPtr, 256);
	}
	cached = { key, exports, modelPtr };
	return cached;
}

export function createTinyasrSession(
	wasmPath: string,
	vadPath: string,
	modelPath: string,
	language: string,
): TinyasrSession {
	const loaded = ensureLoaded(wasmPath, vadPath, modelPath);
	const ex = loaded.exports;
	const langBytes = encoder.encode(`${language}\0`);
	const [langPtr, langLen] = writeBytes(ex, langBytes);
	const errPtr = ex.tinyasr_alloc(512);
	let sessionPtr = 0;
	try {
		new Uint8Array(ex.memory.buffer)[errPtr] = 0;
		sessionPtr = ex.tinyasr_session_new(
			loaded.modelPtr,
			langPtr,
			ex.tinyasr_clock(),
			BEAM_GREEDY,
			0,
			errPtr,
			512,
		);
		if (!sessionPtr) {
			const message = readCString(ex.memory, errPtr);
			throw new Error(message || `failed to start TinyASR session (${language})`);
		}
	} finally {
		ex.tinyasr_dealloc(langPtr, langLen);
		ex.tinyasr_dealloc(errPtr, 512);
	}

	let closed = false;

	return {
		pushPcm16(pcm16Le: Uint8Array): TinyasrEventBatch {
			if (closed || pcm16Le.byteLength < 2) return { partials: [], finals: [] };
			const samples = pcm16ToFloat32(pcm16Le);
			const pcmPtr = ex.tinyasr_alloc(samples.byteLength);
			try {
				new Float32Array(ex.memory.buffer, pcmPtr, samples.length).set(samples);
				const jsonPtr = ex.tinyasr_session_push(sessionPtr, pcmPtr, samples.length);
				return parseEvents(readCString(ex.memory, jsonPtr));
			} finally {
				ex.tinyasr_dealloc(pcmPtr, samples.byteLength);
			}
		},
		finish(): TinyasrEventBatch {
			if (closed) return { partials: [], finals: [] };
			const jsonPtr = ex.tinyasr_session_finish(sessionPtr);
			const batch = parseEvents(readCString(ex.memory, jsonPtr));
			ex.tinyasr_session_free(sessionPtr);
			sessionPtr = 0;
			closed = true;
			return batch;
		},
		close(): void {
			if (closed) return;
			ex.tinyasr_session_free(sessionPtr);
			sessionPtr = 0;
			closed = true;
		},
	};
}

export function stopTinyasrEngine(): void {
	cached = null;
}
