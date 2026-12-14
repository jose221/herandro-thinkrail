import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completeEditorCode, diagnoseEditorCode, stopAllLspServers } from "./index";
import { sanitizeLspDiagnostics } from "./manager";

test("diagnoseEditorCode reports JSON, HTML, Python, and Kotlin syntax errors", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tr-lsp-diag-"));
	try {
		const jsonDiags = await diagnoseEditorCode({
			workspaceRoot: dir,
			path: "bad.json",
			text: '{\n  "a": 1,\n}',
		});
		expect(jsonDiags.length).toBeGreaterThan(0);
		expect(jsonDiags[0]?.severity).toBe("error");

		const htmlDiags = await diagnoseEditorCode({
			workspaceRoot: dir,
			path: "bad.html",
			text: "<div>\n  <span>hello\n</div>",
		});
		expect(htmlDiags.some((d) => d.message.includes("Unclosed tag <span>"))).toBe(true);

		const pyDiags = await diagnoseEditorCode({
			workspaceRoot: dir,
			path: "app.py",
			text: "def hello()\n    return 1",
		});
		expect(pyDiags.length).toBeGreaterThan(0);
		expect(pyDiags[0]?.severity).toBe("error");

		const ktDiags = await diagnoseEditorCode({
			workspaceRoot: dir,
			path: "Main.kt",
			text: 'fun main() {\n  println("hi")\n',
		});
		expect(ktDiags.length).toBeGreaterThan(0);
		expect(ktDiags[0]?.severity).toBe("error");

		const ktImportComma = await diagnoseEditorCode({
			workspaceRoot: dir,
			path: "MediaCompressor.kt",
			text: "package mx.test\n\nimport java.io.File,\nimport java.io.FileOutputStream\n\nclass MediaCompressor\n",
		});
		expect(ktImportComma.some((d) => d.severity === "error" && d.startLine === 3)).toBe(true);

		const cleanHtml = await diagnoseEditorCode({
			workspaceRoot: dir,
			path: "ok.html",
			text: "<div><img src='a.png'><p>ok</p></div>",
		});
		expect(cleanHtml).toEqual([]);
	} finally {
		stopAllLspServers();
		rmSync(dir, { recursive: true, force: true });
	}
});

test("completeEditorCode returns framework & manifest completions for Kotlin, Laravel PHP, and Python", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tr-lsp-comp-"));
	try {
		writeFileSync(
			join(dir, "composer.json"),
			JSON.stringify({ require: { "laravel/framework": "^11.0" } }),
		);
		writeFileSync(
			join(dir, "build.gradle.kts"),
			'implementation("org.springframework.boot:spring-boot-starter-web")',
		);

		const phpItems = await completeEditorCode({
			workspaceRoot: dir,
			path: "routes/web.php",
			text: "<?php\nRoute::",
			line: 1,
			character: 7,
		});
		expect(phpItems.some((i) => i.label.includes("Route::get"))).toBe(true);

		const ktItems = await completeEditorCode({
			workspaceRoot: dir,
			path: "Controller.kt",
			text: "@Rest",
			line: 0,
			character: 5,
		});
		expect(ktItems.some((i) => i.label === "@RestController")).toBe(true);

		const pyItems = await completeEditorCode({
			workspaceRoot: dir,
			path: "main.py",
			text: "Fast",
			line: 0,
			character: 4,
		});
		expect(pyItems.some((i) => i.label === "FastAPI")).toBe(true);
	} finally {
		stopAllLspServers();
		rmSync(dir, { recursive: true, force: true });
	}
}, 15_000);

test("sanitizeLspDiagnostics strips broken-classpath floods while preserving syntax and isolated errors", () => {
	const brokenClasspath = [
		{
			startLine: 2,
			startColumn: 8,
			endLine: 2,
			endColumn: 15,
			message: "Unresolved reference: android",
			severity: "error" as const,
			source: "kotlin",
			code: "UNRESOLVED_REFERENCE",
		},
		{
			startLine: 5,
			startColumn: 8,
			endLine: 5,
			endColumn: 14,
			message: "Unresolved reference: inject",
			severity: "error" as const,
			source: "kotlin",
			code: "UNRESOLVED_REFERENCE",
		},
		{
			startLine: 16,
			startColumn: 1,
			endLine: 16,
			endColumn: 10,
			message: "Unresolved reference: Singleton",
			severity: "error" as const,
			source: "kotlin",
			code: "UNRESOLVED_REFERENCE",
		},
		{
			startLine: 45,
			startColumn: 1,
			endLine: 45,
			endColumn: 20,
			message: "Unreachable code",
			severity: "warning" as const,
			source: "kotlin",
			code: "UNREACHABLE_CODE",
		},
		{
			startLine: 53,
			startColumn: 15,
			endLine: 53,
			endColumn: 25,
			message: "[Error type: Error property type]",
			severity: "error" as const,
			source: "kotlin",
		},
		{
			startLine: 60,
			startColumn: 5,
			endLine: 60,
			endColumn: 6,
			message: "Expecting '}'",
			severity: "error" as const,
			source: "kotlin",
			code: "SYNTAX",
		},
	];
	const sanitized = sanitizeLspDiagnostics(brokenClasspath);
	expect(sanitized).toHaveLength(1);
	expect(sanitized[0]?.code).toBe("SYNTAX");

	const isolated = [
		{
			startLine: 10,
			startColumn: 5,
			endLine: 10,
			endColumn: 12,
			message: "Unresolved reference: missingVar",
			severity: "error" as const,
			source: "kotlin",
			code: "UNRESOLVED_REFERENCE",
		},
	];
	expect(sanitizeLspDiagnostics(isolated)).toEqual(isolated);
});
