import { describe, expect, test } from "bun:test";
import type { LayoutToolId } from "@thinkrail/contracts";
import { applyToolReveal, type ToolRevealDeps } from "./toolReveal";

interface Calls {
	reveals: Array<[string, string]>;
	files: Array<[string, string, { line: number; column?: number }]>;
}

function deps(activeWorkspaceId: string | null = "w-active"): {
	deps: ToolRevealDeps;
	calls: Calls;
} {
	const calls: Calls = { reveals: [], files: [] };
	return {
		calls,
		deps: {
			activeWorkspaceId,
			revealTool: (workspaceId, tool) => calls.reveals.push([workspaceId, tool]),
			openFileAt: (workspaceId, path, at) => calls.files.push([workspaceId, path, at]),
		},
	};
}

describe("applyToolReveal", () => {
	test("reveals the requested panel on its workspace", () => {
		const { deps: d, calls } = deps();
		expect(applyToolReveal({ tool: "git", workspaceId: "w1" }, d)).toBe(true);
		expect(calls.reveals).toEqual([["w1", "git"]]);
		expect(calls.files).toEqual([]);
	});

	test("falls back to the active workspace", () => {
		const { deps: d, calls } = deps("w-active");
		applyToolReveal({ tool: "debug" }, d);
		expect(calls.reveals).toEqual([["w-active", "debug"]]);
	});

	test("opens the file at its line before revealing the panel", () => {
		const { deps: d, calls } = deps();
		applyToolReveal(
			{ tool: "files", workspaceId: "w1", file: { path: "src/app.ts", line: 42, column: 7 } },
			d,
		);
		expect(calls.files).toEqual([["w1", "src/app.ts", { line: 42, column: 7 }]]);
		expect(calls.reveals).toEqual([["w1", "files"]]);
	});

	test("defaults a file without a line to the top", () => {
		const { deps: d, calls } = deps();
		applyToolReveal({ tool: "files", file: { path: "README.md" } }, d);
		expect(calls.files).toEqual([["w-active", "README.md", { line: 1 }]]);
	});

	test("ignores unknown tools and a missing workspace", () => {
		const { deps: d, calls } = deps("w-active");
		expect(applyToolReveal(undefined, d)).toBe(false);
		expect(applyToolReveal({ tool: "not-a-tool" as LayoutToolId }, d)).toBe(false);
		expect(calls.reveals).toEqual([]);
		const withNoWorkspace = deps(null);
		expect(applyToolReveal({ tool: "git" }, withNoWorkspace.deps)).toBe(false);
	});
});
