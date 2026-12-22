import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readWorkspaceChangelists, writeWorkspaceChangelists } from "./changelists";

const savedDataDir = process.env.THINKRAIL_DATA_DIR;
const tempDirs: string[] = [];

function useTempDataDir(): void {
	const dir = mkdtempSync(join(tmpdir(), "tr-changelists-test-"));
	tempDirs.push(dir);
	process.env.THINKRAIL_DATA_DIR = dir;
}

afterEach(() => {
	process.env.THINKRAIL_DATA_DIR = savedDataDir;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("workspace git changelists persistence", () => {
	test("persists changelists and file membership on disk per workspace", () => {
		useTempDataDir();
		writeWorkspaceChangelists("ws-1", [
			{ id: "c1", name: "NO UPLOAD TEST", paths: ["test-results/a.trx", "test-results/b.trx"] },
		]);
		writeWorkspaceChangelists("ws-2", [{ id: "c2", name: "WIP", paths: ["src/index.ts"] }]);

		expect(readWorkspaceChangelists("ws-1")).toEqual([
			{ id: "c1", name: "NO UPLOAD TEST", paths: ["test-results/a.trx", "test-results/b.trx"] },
		]);
		expect(readWorkspaceChangelists("ws-2")).toEqual([
			{ id: "c2", name: "WIP", paths: ["src/index.ts"] },
		]);

		writeWorkspaceChangelists("ws-1", []);
		expect(readWorkspaceChangelists("ws-1")).toEqual([]);
		expect(readWorkspaceChangelists("ws-2")).toEqual([
			{ id: "c2", name: "WIP", paths: ["src/index.ts"] },
		]);
	});
});
