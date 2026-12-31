import {
	type PresentationDeck,
	SLIDE_CANVAS_HEIGHT,
	SLIDE_CANVAS_WIDTH,
	type SlideData,
} from "@thinkrail/contracts";
import { getTransport } from "@/transport";
import { detectDominantLanguage, readTtsConfig } from "@/tts";

export interface VideoExportOptions {
	includeAudio: boolean;
	includeNotes: boolean;
	secondsPerSlide?: number;
	onProgress?: (current: number, total: number) => void;
}

function wrapText(
	ctx: CanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	maxWidth: number,
	lineHeight: number,
	maxLines = 10,
): void {
	const paragraphs = text.split("\n");
	let curY = y;
	let linesDrawn = 0;
	for (const para of paragraphs) {
		const words = para.split(/\s+/).filter(Boolean);
		let line = "";
		for (const word of words) {
			const test = line ? `${line} ${word}` : word;
			if (ctx.measureText(test).width > maxWidth && line) {
				ctx.fillText(line, x, curY);
				curY += lineHeight;
				linesDrawn += 1;
				line = word;
				if (linesDrawn >= maxLines) return;
			} else {
				line = test;
			}
		}
		if (line && linesDrawn < maxLines) {
			ctx.fillText(line, x, curY);
			curY += lineHeight;
			linesDrawn += 1;
		}
	}
}

function drawSlideToCanvas(
	ctx: CanvasRenderingContext2D,
	deck: PresentationDeck,
	slide: SlideData,
	includeNotes: boolean,
): void {
	ctx.fillStyle = slide.backgroundColor || deck.theme.background;
	ctx.fillRect(0, 0, SLIDE_CANVAS_WIDTH, SLIDE_CANVAS_HEIGHT);

	for (const el of slide.elements) {
		if (el.type === "shape") {
			ctx.fillStyle = el.fill || deck.theme.surface;
			ctx.fillRect(el.x, el.y, el.width, el.height);
		} else if (el.type === "text" && el.text) {
			ctx.fillStyle = el.color || deck.theme.text;
			const size = el.fontSize || (el.role === "title" ? 40 : 22);
			ctx.font = `${el.fontWeight === "bold" ? "700" : "400"} ${size}px -apple-system, BlinkMacSystemFont, sans-serif`;
			ctx.textAlign = el.align === "center" ? "center" : el.align === "right" ? "right" : "left";
			const drawX =
				el.align === "center" ? el.x + el.width / 2 : el.align === "right" ? el.x + el.width : el.x;
			const content = el.bullets
				? el.text
						.split("\n")
						.filter(Boolean)
						.map((l) => `• ${l}`)
						.join("\n")
				: el.text;
			wrapText(ctx, content, drawX, el.y + size, el.width, size * 1.35, 12);
		}
	}

	if (includeNotes && slide.notes?.trim()) {
		ctx.fillStyle = deck.theme.text;
		ctx.globalAlpha = 0.88;
		ctx.fillRect(48, SLIDE_CANVAS_HEIGHT - 108, SLIDE_CANVAS_WIDTH - 96, 84);
		ctx.globalAlpha = 1;
		ctx.fillStyle = deck.theme.background;
		ctx.textAlign = "left";
		ctx.font = "500 20px -apple-system, BlinkMacSystemFont, sans-serif";
		wrapText(
			ctx,
			slide.notes.trim(),
			72,
			SLIDE_CANVAS_HEIGHT - 70,
			SLIDE_CANVAS_WIDTH - 144,
			28,
			2,
		);
	}
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
	const bin = atob(base64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
	return bytes.buffer;
}

/** Records a presentation deck as a downloadable .webm video in memory (no temp files on disk). */
export async function exportPresentationToVideo(
	deck: PresentationDeck,
	options: VideoExportOptions,
): Promise<void> {
	const canvas = document.createElement("canvas");
	canvas.width = SLIDE_CANVAS_WIDTH;
	canvas.height = SLIDE_CANVAS_HEIGHT;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas 2D not available");

	const canvasStream = canvas.captureStream(30);
	const audioCtx =
		options.includeAudio && typeof AudioContext !== "undefined" ? new AudioContext() : null;
	const dest = audioCtx ? audioCtx.createMediaStreamDestination() : null;
	const tracks = [...canvasStream.getVideoTracks(), ...(dest ? dest.stream.getAudioTracks() : [])];
	const combined = new MediaStream(tracks);

	const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
		? "video/webm;codecs=vp9,opus"
		: "video/webm";
	const recorder = new MediaRecorder(combined, { mimeType });
	const chunks: BlobPart[] = [];
	recorder.ondataavailable = (ev) => {
		if (ev.data.size > 0) chunks.push(ev.data);
	};

	const stopped = new Promise<Blob>((resolve) => {
		recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
	});

	recorder.start();
	const cfg = readTtsConfig();
	const baseMs = (options.secondsPerSlide ?? 4) * 1000;

	try {
		for (let i = 0; i < deck.slides.length; i += 1) {
			const slide = deck.slides[i];
			if (!slide) continue;
			options.onProgress?.(i + 1, deck.slides.length);
			drawSlideToCanvas(ctx, deck, slide, options.includeNotes);

			let waitMs = baseMs;
			if (audioCtx && dest && cfg.enabled && slide.notes?.trim()) {
				try {
					const lang = detectDominantLanguage(slide.notes);
					const res =
						cfg.mode === "local"
							? await getTransport().request("tts.synthesizeLocal", {
									modelId: lang === "es" ? cfg.spanishModelId : cfg.englishModelId,
									voice: lang === "es" ? cfg.spanishVoice : cfg.englishVoice,
									language: lang,
									input: slide.notes.trim(),
								})
							: await getTransport().request("tts.synthesize", {
									baseUrl: cfg.openaiBaseUrl,
									apiKey: cfg.openaiApiKey || undefined,
									model: cfg.openaiModel,
									voice: cfg.openaiVoice,
									input: slide.notes.trim(),
								});
					const buffer = await audioCtx.decodeAudioData(base64ToArrayBuffer(res.audioBase64));
					const src = audioCtx.createBufferSource();
					src.buffer = buffer;
					src.connect(dest);
					src.start();
					waitMs = Math.max(2000, Math.ceil(buffer.duration * 1000) + 400);
				} catch {
					// Keep silent duration for this slide if TTS is unavailable.
				}
			}
			await new Promise((r) => setTimeout(r, waitMs));
		}
	} finally {
		recorder.stop();
		if (audioCtx) void audioCtx.close().catch(() => {});
	}

	const blob = await stopped;
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = `${(deck.title || "presentation").replace(/[^a-zA-Z0-9_-]+/g, "-")}.webm`;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
