import { describe, expect, test } from "bun:test";
import { buildStyledReportHtml, extractReportTitle, stripUnsafeHtml } from "./reportTemplate";

describe("reportTemplate", () => {
	test("extracts title from first H1 heading stripping inline markdown", () => {
		expect(
			extractReportTitle(
				"# Validación: fix de `difference` en **stage**\n\nDetalle",
				".thinkrail/context/validacion.md",
			),
		).toBe("Validación: fix de difference en stage");
	});

	test("falls back to file stem when no H1 heading exists", () => {
		expect(extractReportTitle("Solo texto", "docs/reporte-final.md")).toBe("reporte-final");
	});

	test("strips script tags, iframes, inline event handlers, and javascript URLs", () => {
		const clean = stripUnsafeHtml(
			`<p onclick="evil()">Ok</p><script>alert(1)</script><iframe src="x"></iframe><a href="javascript:alert(2)">link</a>`,
		);
		expect(clean).not.toContain("<script");
		expect(clean).not.toContain("<iframe");
		expect(clean).not.toContain("onclick");
		expect(clean).not.toContain("javascript:");
		expect(clean).toContain(">Ok</p>");
	});

	test("builds standalone printable editorial HTML report", () => {
		const html = buildStyledReportHtml({
			title: "Validación en stage",
			path: ".thinkrail/context/validacion-stage.md",
			bodyHtml:
				"<h1>Validación en stage</h1><table><thead><tr><th>Ruta</th></tr></thead><tbody><tr><td>OK</td></tr></tbody></table>",
			generatedAt: new Date("2026-12-24T15:30:00Z"),
		});
		expect(html).toContain("<!doctype html>");
		expect(html).toContain("@page");
		expect(html).toContain("print-color-adjust: exact");
		expect(html).toContain("Validación en stage");
		expect(html).toContain(".thinkrail/context/validacion-stage.md");
		expect(html).toContain("<table>");
	});
});
