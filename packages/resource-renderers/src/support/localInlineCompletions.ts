const SCAN_WINDOW_LINES = 120;
const MIN_EXACT_PREFIX_CHARS = 8;
const CHAIN_SEG_RE =
	/(\?\.|\.|->|\?->|::)([A-Za-z_]\w*)((?:\?\.|\.|->|\?->|::)[A-Za-z_]\w*\([^()]*\)\s*;?)$/;
const CURRENT_SEG_RE = /(\?\.|\.|->|\?->|::)([A-Za-z_]\w*)$/;

/**
 * Deterministic, zero-AI local inline ghost-text suggestion derived strictly
 * from nearby lines in the active file (same-file prefix or chain-tail reuse).
 */
export function computeLocalInlineCompletion(
	lines: readonly string[],
	lineIndex0: number,
	column0: number,
): string | null {
	const currentLine = lines[lineIndex0] ?? "";
	const before = currentLine.slice(0, Math.max(0, column0));
	const after = currentLine.slice(Math.max(0, column0));
	if (after.trim().length > 0) return null;

	const trimmedBefore = before.trimStart();
	if (trimmedBefore.length < 4) return null;

	const start = Math.max(0, lineIndex0 - SCAN_WINDOW_LINES);
	const end = Math.min(lines.length - 1, lineIndex0 + SCAN_WINDOW_LINES);

	// 1. Exact trimmed-line prefix continuation from a nearby line (closest first)
	if (trimmedBefore.length >= MIN_EXACT_PREFIX_CHARS) {
		let bestDist = Number.POSITIVE_INFINITY;
		let bestSuffix: string | null = null;
		for (let i = start; i <= end; i++) {
			if (i === lineIndex0) continue;
			const candidate = (lines[i] ?? "").trim();
			if (candidate.length <= trimmedBefore.length) continue;
			if (!candidate.startsWith(trimmedBefore)) continue;
			const dist = Math.abs(i - lineIndex0);
			if (dist < bestDist) {
				bestDist = dist;
				bestSuffix = candidate.slice(trimmedBefore.length);
			}
		}
		if (bestSuffix && bestSuffix.trim().length > 0) return bestSuffix;
	}

	// 2. Repeated member call-chain tail (e.g. `?.Rooms?.FirstOrDefault();` -> after `firstRoom?.Rates`, suggest `?.FirstOrDefault();`)
	const currentSeg = CURRENT_SEG_RE.exec(trimmedBefore);
	if (currentSeg?.[1] && currentSeg[2]) {
		const sep = currentSeg[1];
		let bestDist = Number.POSITIVE_INFINITY;
		let bestTail: string | null = null;
		for (let i = start; i <= end; i++) {
			if (i === lineIndex0) continue;
			const candidate = (lines[i] ?? "").trim();
			const match = CHAIN_SEG_RE.exec(candidate);
			if (!match?.[1] || !match[3]) continue;
			if (match[1] !== sep) continue;
			const dist = Math.abs(i - lineIndex0);
			if (dist < bestDist) {
				bestDist = dist;
				bestTail = match[3];
			}
		}
		if (bestTail && bestTail.trim().length > 0) return bestTail;
	}

	return null;
}
