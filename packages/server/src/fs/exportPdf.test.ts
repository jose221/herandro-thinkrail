import { describe, expect, test } from "bun:test";
import { resolvePdfOutputPath } from "./exportPdf";

describe("resolvePdfOutputPath", () => {
	test("places exported PDF next to source markdown inside worktree", () => {
		const out = resolvePdfOutputPath("/repo/app", ".thinkrail/context/report.md");
		expect(out).toEqual({
			abs: "/repo/app/.thinkrail/context/report.pdf",
			rel: ".thinkrail/context/report.pdf",
		});
	});

	test("rejects paths escaping worktree or inside .git", () => {
		expect(resolvePdfOutputPath("/repo/app", "../outside.md")).toBeNull();
		expect(resolvePdfOutputPath("/repo/app", ".git/config.md")).toBeNull();
	});
});
