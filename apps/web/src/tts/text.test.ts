import { expect, test } from "bun:test";
import { detectDominantLanguage, hasTablesOrCharts, splitIntoParagraphs } from "./text";

test("detectDominantLanguage identifies Spanish and English dominance", () => {
	expect(
		detectDominantLanguage("Ya quedó listo el cambio en el archivo principal, puedes probarlo."),
	).toBe("es");
	expect(
		detectDominantLanguage("The build is now complete and all tests are passing for your branch."),
	).toBe("en");
	expect(
		detectDominantLanguage("La API devuelve el JSON cuando haces el request a la base de datos."),
	).toBe("es");
});

test("hasTablesOrCharts detects markdown tables and mermaid blocks", () => {
	expect(hasTablesOrCharts("| col1 | col2 |\n| --- | --- |\n| a | b |")).toBe(true);
	expect(hasTablesOrCharts("```mermaid\ngraph TD\nA-->B\n```")).toBe(true);
	expect(hasTablesOrCharts("Just plain prose here.")).toBe(false);
});

test("splitIntoParagraphs strips code fences and splits cleanly for streaming", () => {
	const input =
		"# Summary\n\nFirst paragraph with **bold** and [link](https://x.com).\n\n```ts\nconst x = 1;\n```\n\nSecond paragraph.";
	expect(splitIntoParagraphs(input, false)).toEqual([
		"Summary",
		"First paragraph with bold and link.",
		"Second paragraph.",
	]);
});

test("splitIntoParagraphs keeps normal paragraphs intact and splits long ones at punctuation", () => {
	const shortParagraph =
		"Primero vamos a revisar la arquitectura actual del sistema, luego ajustaremos los endpoints del servidor para evitar demoras innecesarias, y finalmente probaremos todo en local.";
	expect(splitIntoParagraphs(shortParagraph, false)).toEqual([shortParagraph]);

	const partA = `${"palabra ".repeat(86)}final.`;
	const partB = `${"texto ".repeat(47)}cierre.`;
	const chunks = splitIntoParagraphs(`${partA} ${partB}`, false);
	expect(chunks.length).toBe(2);
	expect(chunks[0]?.split(/\s+/).length).toBe(87);
	expect(chunks[1]?.split(/\s+/).length).toBe(48);
});
