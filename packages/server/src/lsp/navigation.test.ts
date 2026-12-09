import { describe, expect, test } from "bun:test";
import { hoverToMarkdown, toHoverRange, toIdeLocations, wordAtPosition } from "./navigation";

describe("lsp navigation conversion", () => {
	test("reads the word at a 0-based position", () => {
		const text = "const value = routerLink;";
		expect(wordAtPosition(text, 0, 16)).toBe("routerLink");
		expect(wordAtPosition(text, 0, 0)).toBe("const");
	});

	test("keeps dashes for markup and stylesheet words", () => {
		const text = '<aside class="sidebar-shell">';
		expect(wordAtPosition(text, 0, 15, ".html")).toBe("sidebar-shell");
		expect(wordAtPosition(text, 0, 15, ".ts")).toBe("sidebar");
	});

	test("converts lsp locations to one-based workspace paths", () => {
		const locations = toIdeLocations("/repo", [
			{
				uri: "file:///repo/src/sidebar.component.ts",
				range: { start: { line: 9, character: 4 }, end: { line: 9, character: 13 } },
			},
			{
				targetUri: "file:///repo/node_modules/@angular/router/index.d.ts",
				targetSelectionRange: {
					start: { line: 0, character: 6 },
					end: { line: 0, character: 16 },
				},
			},
		]);
		expect(locations).toEqual([
			{
				path: "src/sidebar.component.ts",
				line: 10,
				column: 5,
				endLine: 10,
				endColumn: 14,
			},
			{
				path: "node_modules/@angular/router/index.d.ts",
				line: 1,
				column: 7,
				endLine: 1,
				endColumn: 17,
			},
		]);
	});

	test("keeps absolute paths outside the workspace and de-duplicates", () => {
		const raw = [
			{
				uri: "file:///sdk/src/Button.ts",
				range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
			},
			{
				uri: "file:///sdk/src/Button.ts",
				range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
			},
		];
		expect(toIdeLocations("/repo", raw)).toHaveLength(1);
		expect(toIdeLocations("/repo", raw)[0]?.path).toBe("/sdk/src/Button.ts");
	});

	test("renders hover markup as markdown", () => {
		expect(hoverToMarkdown({ kind: "markdown", value: "**RouterLink**" })).toBe("**RouterLink**");
		expect(hoverToMarkdown([{ language: "ts", value: "class A {}" }, "docs"])).toContain(
			"```ts\nclass A {}\n```",
		);
		expect(
			toHoverRange({ start: { line: 1, character: 2 }, end: { line: 1, character: 8 } }),
		).toEqual({ startLine: 2, startColumn: 3, endLine: 2, endColumn: 9 });
	});
});
