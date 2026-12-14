import { expect, test } from "bun:test";
import { treeSitterDiagnostics } from "./treeSitterDiagnostics";

test("treeSitterDiagnostics detects real AST syntax errors across multiple languages", async () => {
	const cases: Array<[string, string]> = [
		["kotlin", "fun main() {\n  val x = \n}"],
		["java", "class App { void run( { } }"],
		["php", "<?php\nfunction test( {\n}"],
		["python", "def broken(\n  return 1"],
		["typescript", "const x: number = ;"],
		["go", "package main\nfunc main( {\n}"],
		["rust", "fn main() {\n  let x = ;\n}"],
	];

	for (const [lang, code] of cases) {
		const diags = await treeSitterDiagnostics(lang, code);
		expect(diags, `${lang} grammar should load`).not.toBeNull();
		expect(diags?.length ?? 0, `${lang} should report AST error`).toBeGreaterThan(0);
		expect(diags?.[0]?.source).toBe("tree-sitter");
	}
});

test("treeSitterDiagnostics returns empty array for valid code", async () => {
	const ktOk = await treeSitterDiagnostics("kotlin", 'fun main() {\n  println("ok")\n}');
	expect(ktOk).toEqual([]);

	const tsOk = await treeSitterDiagnostics(
		"typescript",
		"export const sum = (a: number, b: number) => a + b;",
	);
	expect(tsOk).toEqual([]);
});
