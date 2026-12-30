import { describe, expect, test } from "bun:test";
import {
	buildStyledReportHtml,
	extractReportTitle,
	normalizeReportBodyHtml,
	stripUnsafeHtml,
} from "./reportTemplate";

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

	test("normalizes wrapped duplicate H1, empty table headers, and percentage wrapping", () => {
		const input = `
			<div class="prose">
				<h1>Alcance del descuadre entre <code>/v2/search</code> y <code>/v2/rate</code></h1>
				<p>Resumen ejecutivo</p>
				<table><thead><tr><th></th><th> </th></tr></thead><tbody><tr><td>API</td><td>45.069 (38 %)</td></tr></tbody></table>
			</div>
		`;
		const normalized = normalizeReportBodyHtml(
			input,
			"Alcance del descuadre entre /v2/search y /v2/rate",
		);
		expect(normalized).not.toContain("<h1");
		expect(normalized).not.toContain("<thead");
		expect(normalized).toContain("45.069 (38&nbsp;%)");
	});

	test("builds standalone printable editorial HTML report with light Mermaid and code palettes", () => {
		const html = buildStyledReportHtml({
			title: "Validación en stage",
			path: ".thinkrail/context/validacion-stage.md",
			bodyHtml:
				'<div><h1>Validación en stage</h1><table><thead><tr><th>Ruta</th></tr></thead><tbody><tr><td>OK</td></tr></tbody></table><pre><div data-testid="mermaid-svg"><svg class="mermaid mermaid-pie"></svg></div></pre></div>',
			generatedAt: new Date("2026-12-24T15:30:00Z"),
		});
		expect(html).toContain("<!doctype html>");
		expect(html).toContain("@page");
		expect(html).toContain("@page :first");
		expect(html).toContain("print-color-adjust: exact");
		expect(html).toContain("Validación en stage");
		expect(html).toContain(".thinkrail/context/validacion-stage.md");
		expect(html).toContain('<div class="report-eyebrow">REPORTE</div>');
		expect(html).toContain("--mermaid-background: #ffffff;");
		expect(html).toContain("--mermaid-pie1: #2563eb;");
		expect(html).toContain("--mermaid-xyChartBackgroundColor: #ffffff;");
		expect(html).toContain("pre:has(svg.mermaid)");
		expect(html).toContain("--code-keyword:");
		expect(html).toContain("<table>");
		expect(html).not.toContain("<h1>Validación en stage</h1>");
	});
});
