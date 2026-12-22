import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editorHover, findEditorDefinition, findEditorReferences } from "./index";

const dirs: string[] = [];

function makeWorkspace(): string {
	const dir = mkdtempSync(join(tmpdir(), "thinkrail-ide-nav-"));
	dirs.push(dir);
	return dir;
}

function write(root: string, path: string, content: string): void {
	const abs = join(root, path);
	mkdirSync(join(abs, ".."), { recursive: true });
	writeFileSync(abs, content);
}

afterEach(() => {
	while (dirs.length > 0) {
		const dir = dirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("ide navigation index fallback", () => {
	test("resolves a Kotlin class across files", async () => {
		const ws = makeWorkspace();
		write(ws, "app/src/Widget.kt", "package app\n\nclass Widget {\n    fun render() {}\n}\n");
		const usage = "package app\n\nfun main() {\n    val widget = Widget()\n}\n";
		write(ws, "app/src/Main.kt", usage);
		const result = await findEditorDefinition({
			workspaceRoot: ws,
			path: "app/src/Main.kt",
			text: usage,
			line: 4,
			column: 19,
		});
		expect(["index", "lsp"]).toContain(result.source);
		expect(result.locations[0]?.path).toBe("app/src/Widget.kt");
		expect(result.locations[0]?.line).toBe(3);
	});

	test("lists references and definitions with previews", async () => {
		const ws = makeWorkspace();
		const widget = "package app\n\nclass Widget {\n}\n";
		const main = "package app\n\nval w = Widget()\nval v: Widget? = null\n";
		write(ws, "app/src/Widget.kt", widget);
		write(ws, "app/src/Main.kt", main);
		const result = await findEditorReferences({
			workspaceRoot: ws,
			path: "app/src/Widget.kt",
			text: widget,
			line: 3,
			column: 7,
		});
		expect(result.locations.map((item) => item.path)).toContain("app/src/Main.kt");
		if (result.source === "index") {
			expect(result.locations.some((item) => item.preview?.includes("Widget()"))).toBe(true);
		}
	});

	test("hovers a symbol with its declaration signature", async () => {
		const ws = makeWorkspace();
		const widget = "package app\n\nclass Widget {\n    fun render() {}\n}\n";
		const main = "package app\n\nval w = Widget()\n";
		write(ws, "app/src/Widget.kt", widget);
		write(ws, "app/src/Main.kt", main);
		const hover = await editorHover({
			workspaceRoot: ws,
			path: "app/src/Main.kt",
			text: main,
			line: 3,
			column: 11,
		});
		expect(hover).not.toBeNull();
		expect(["index", "lsp"]).toContain(hover?.source ?? "");
		expect(hover?.markdown).toContain("Widget");
		if (hover?.source === "index") {
			expect(hover.markdown).toContain("class Widget");
			expect(hover.markdown).toContain("app/src/Widget.kt:3");
		}
	});

	test("resolves an imported TypeScript symbol into node_modules", async () => {
		const ws = makeWorkspace();
		write(
			ws,
			"node_modules/@angular/router/package.json",
			JSON.stringify({ name: "@angular/router", types: "index.d.ts" }),
		);
		write(
			ws,
			"node_modules/@angular/router/index.d.ts",
			"export declare class RouterLink {\n    href: string;\n}\n",
		);
		const source =
			'import { RouterLink } from "@angular/router";\n\nexport const links = [RouterLink];\n';
		write(ws, "src/app/sidebar.component.ts", source);
		const result = await findEditorDefinition({
			workspaceRoot: ws,
			path: "src/app/sidebar.component.ts",
			text: source,
			line: 3,
			column: 24,
		});
		expect(result.locations[0]?.path).toBe("node_modules/@angular/router/index.d.ts");
		expect(result.locations[0]?.line).toBe(1);
	});

	test("resolves a stylesheet selector from markup", async () => {
		const ws = makeWorkspace();
		write(ws, "src/app/sidebar.component.scss", ".sidebar-shell {\n  display: flex;\n}\n");
		const markup = '<aside class="sidebar-shell">\n  text\n</aside>\n';
		write(ws, "src/app/sidebar.component.html", markup);
		const result = await findEditorDefinition({
			workspaceRoot: ws,
			path: "src/app/sidebar.component.html",
			text: markup,
			line: 1,
			column: 16,
		});
		expect(result.locations[0]?.path).toBe("src/app/sidebar.component.scss");
		expect(result.locations[0]?.line).toBe(1);
	});
});
