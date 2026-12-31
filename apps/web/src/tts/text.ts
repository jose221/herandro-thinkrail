const ES_STOPWORDS = new Set([
	"el",
	"la",
	"los",
	"las",
	"de",
	"del",
	"que",
	"en",
	"por",
	"para",
	"con",
	"una",
	"un",
	"unos",
	"unas",
	"es",
	"son",
	"está",
	"están",
	"pero",
	"como",
	"más",
	"ya",
	"no",
	"sí",
	"se",
	"al",
	"su",
	"sus",
	"este",
	"esta",
	"esto",
	"puede",
	"puedes",
	"archivo",
	"datos",
	"solo",
	"todo",
]);

const EN_STOPWORDS = new Set([
	"the",
	"and",
	"for",
	"that",
	"this",
	"with",
	"from",
	"your",
	"have",
	"are",
	"was",
	"were",
	"been",
	"will",
	"would",
	"should",
	"could",
	"can",
	"not",
	"but",
	"into",
	"when",
	"where",
	"which",
	"there",
	"here",
	"now",
	"only",
	"all",
	"any",
	"each",
	"new",
	"use",
	"used",
	"using",
	"file",
	"code",
]);

export function detectDominantLanguage(text: string): "es" | "en" {
	const cleaned = text
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`[^`]*`/g, " ")
		.toLowerCase();
	let esScore = (cleaned.match(/[áéíóúñü¿¡]/g) ?? []).length * 2;
	let enScore = 0;
	for (const word of cleaned.match(/[a-záéíóúñü]+/g) ?? []) {
		if (ES_STOPWORDS.has(word)) esScore += 1;
		if (EN_STOPWORDS.has(word)) enScore += 1;
	}
	return esScore >= enScore ? "es" : "en";
}

export function hasTablesOrCharts(markdown: string): boolean {
	return (
		/^\|.+\|\s*$/m.test(markdown) ||
		/```mermaid\b/i.test(markdown) ||
		/https?:\/\/[^\s)]+/i.test(markdown) ||
		/\d+/.test(markdown)
	);
}

function simplifyUrlForSpeech(url: string): string {
	const stripped = url
		.replace(/^https?:\/\//i, "")
		.replace(/^www\./i, "")
		.replace(/[),.;:!?]+$/, "");
	const [host = "", ...rest] = stripped.split("/");
	const path = rest.filter(Boolean).slice(0, 2).join(" ");
	return path ? `${host} ${path}` : host;
}

function normalizeForSmallTts(text: string): string {
	return (
		text
			// Replace common arrows & dividers with natural pauses.
			.replace(/\s*(?:→|=>|->|›)\s*/g, ", ")
			.replace(/^[-=*_]{3,}\s*$/gm, " ")
			// Strip emojis & pictographs so small TTS models don't glitch or name them awkwardly.
			.replace(/(?:\p{Extended_Pictographic}|\uFE0F)/gu, "")
			// Strip HTML tags & decode common entities.
			.replace(/<[^>]+>/g, " ")
			.replace(/&amp;/g, " y ")
			.replace(/&lt;/g, " menor que ")
			.replace(/&gt;/g, " mayor que ")
			.replace(/&nbsp;/g, " ")
			// Strip Markdown checkboxes & bullet prefixes.
			.replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, "")
			.replace(/^\s*[-*+]\s+/gm, "")
			// Shorten deep file paths to their basename so paths don't sound like slash soup.
			.replace(/(?:\/[\w.-]+){2,}\/([\w.-]+)/g, "$1")
			.replace(/\b[\w.-]+\/(?:[\w.-]+\/)+([\w.-]+)/g, "$1")
			// Split snake_case and simple camelCase tokens so TTS reads words instead of spelling them.
			.replace(
				/\b([a-z0-9]+)_([a-z0-9_]+)\b/gi,
				(_, a: string, b: string) => `${a} ${b.replace(/_/g, " ")}`,
			)
			.replace(/([a-z])([A-Z])/g, "$1 $2")
			// Collapse excessive punctuation that confuses prosody.
			.replace(/([!?]){2,}/g, "$1")
			.replace(/\.{4,}/g, "...")
			// Remove leftover decorative bullets/checkmarks.
			.replace(/[✓✔✗✘•◦▪▸►]/g, " ")
	);
}

const TARGET_CHUNK_WORDS = 90;
const SPLIT_THRESHOLD_WORDS = 110;

function countWords(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

function findBestCutIndex(words: string[], target: number): number {
	// Search backwards from target down to 40% of target for a sentence ending first.
	const minIdx = Math.max(1, Math.floor(target * 0.4));
	for (let i = Math.min(target, words.length - 1); i >= minIdx; i -= 1) {
		const w = words[i - 1] ?? "";
		if (/[.!?…]["'»”)]*$/.test(w)) return i;
	}
	// Next prefer a comma, semicolon, or colon.
	for (let i = Math.min(target, words.length - 1); i >= minIdx; i -= 1) {
		const w = words[i - 1] ?? "";
		if (/[,;:]["'»”)]*$/.test(w)) return i;
	}
	return Math.min(target, words.length - 1);
}

function chunkParagraphForSpeech(paragraph: string): string[] {
	const cleaned = paragraph.replace(/\s+/g, " ").trim();
	if (!cleaned) return [];
	const words = cleaned.split(/\s+/);
	if (words.length <= SPLIT_THRESHOLD_WORDS) return [cleaned];

	const chunks: string[] = [];
	let start = 0;
	while (start < words.length) {
		const remaining = words.length - start;
		if (remaining <= SPLIT_THRESHOLD_WORDS) {
			chunks.push(words.slice(start).join(" "));
			break;
		}
		const relCut = findBestCutIndex(words.slice(start), TARGET_CHUNK_WORDS);
		chunks.push(words.slice(start, start + relCut).join(" "));
		start += relCut;
	}
	return chunks;
}

export function splitIntoParagraphs(markdown: string, keepTables: boolean): string[] {
	let text = markdown;
	if (!keepTables) {
		text = text.replace(/```mermaid[\s\S]*?```/gi, " ");
		text = text.replace(/^\|.*\|\s*$/gm, " ");
	}
	// Drop fenced code blocks so TTS reads prose naturally instead of punctuation soup.
	text = text.replace(/```[\s\S]*?```/g, (block) => {
		if (keepTables && /^```mermaid/i.test(block)) return block;
		return " ";
	});
	text = text
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/https?:\/\/[^\s)]+/gi, (match) => simplifyUrlForSpeech(match))
		.replace(/`([^`]+)`/g, "$1")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/[*_~]+/g, "")
		.replace(/^>\s?/gm, "");
	text = normalizeForSmallTts(text);

	const out: string[] = [];
	for (const block of text.split(/\n{2,}/)) {
		const normalized = block.replace(/\s+/g, " ").trim();
		if (normalized.length <= 1) continue;
		for (const chunk of chunkParagraphForSpeech(normalized)) {
			if (countWords(chunk) > 0 && chunk.length > 1) out.push(chunk);
		}
	}
	return out;
}
