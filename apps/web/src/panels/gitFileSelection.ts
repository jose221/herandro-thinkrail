/** Split `paths` into bounded batches so large bulk git operations respect server limits. */
export function chunkPaths(paths: readonly string[], limit: number): string[][] {
	const size = Math.max(1, limit);
	const chunks: string[][] = [];
	for (let i = 0; i < paths.length; i += size) {
		chunks.push(paths.slice(i, i + size));
	}
	return chunks;
}

/**
 * Toggle or Shift-range select a file row while preserving anchor index for subsequent Shift-clicks.
 */
export function toggleFileSelection(
	files: readonly { path: string }[],
	selected: readonly string[],
	index: number,
	anchorIndex: number | null,
	shiftKey: boolean,
): { next: string[]; anchor: number } {
	const target = files[index];
	if (!target) return { next: [...selected], anchor: index };
	if (shiftKey && anchorIndex !== null && anchorIndex >= 0 && anchorIndex < files.length) {
		const start = Math.min(anchorIndex, index);
		const end = Math.max(anchorIndex, index);
		const set = new Set(selected);
		for (let i = start; i <= end; i += 1) {
			const row = files[i];
			if (row) set.add(row.path);
		}
		return { next: [...set], anchor: anchorIndex };
	}
	const set = new Set(selected);
	if (set.has(target.path)) set.delete(target.path);
	else set.add(target.path);
	return { next: [...set], anchor: index };
}
