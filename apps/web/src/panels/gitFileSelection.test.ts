import { expect, test } from "bun:test";
import { chunkPaths, toggleFileSelection } from "./gitFileSelection";

const FILES = [{ path: "a.ts" }, { path: "b.ts" }, { path: "c.ts" }, { path: "d.ts" }];

test("chunkPaths splits paths into bounded batches", () => {
	expect(chunkPaths([], 2)).toEqual([]);
	expect(chunkPaths(["a", "b", "c", "d", "e"], 2)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
});

test("toggleFileSelection toggles individual files and extends contiguous ranges with Shift", () => {
	const first = toggleFileSelection(FILES, [], 1, null, false);
	expect(first).toEqual({ next: ["b.ts"], anchor: 1 });

	const range = toggleFileSelection(FILES, first.next, 3, first.anchor, true);
	expect(range).toEqual({ next: ["b.ts", "c.ts", "d.ts"], anchor: 1 });

	const uncheck = toggleFileSelection(FILES, range.next, 2, range.anchor, false);
	expect(uncheck).toEqual({ next: ["b.ts", "d.ts"], anchor: 2 });
});
