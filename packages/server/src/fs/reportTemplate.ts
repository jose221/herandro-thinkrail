export interface StyledReportOptions {
	title: string;
	path: string;
	bodyHtml: string;
	generatedAt?: Date;
}

const INTERNAL_FOLDER_LABELS = new Set(["context", ".thinkrail", "_work", "scratch", "tmp"]);

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function decodeBasicEntities(value: string): string {
	return value
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'");
}

function normalizeComparableText(html: string): string {
	return decodeBasicEntities(html.replace(/<[^>]+>/g, " "))
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
}

export function extractReportTitle(markdown: string, filePath: string): string {
	const heading = /^\s*#\s+(.+?)\s*#*$/m.exec(markdown);
	if (heading?.[1]) {
		return heading[1]
			.replace(/`([^`]+)`/g, "$1")
			.replace(/\*\*([^*]+)\*\*/g, "$1")
			.replace(/\*([^*]+)\*/g, "$1")
			.trim();
	}
	const base = filePath.split("/").pop() ?? filePath;
	return base.replace(/\.(md|mdx)$/i, "");
}

export function stripUnsafeHtml(html: string): string {
	return html
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
		.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
		.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
		.replace(/href\s*=\s*(["'])\s*javascript:[^"']*\1/gi, 'href="#"');
}

export function normalizeReportBodyHtml(bodyHtml: string, title: string): string {
	let html = stripUnsafeHtml(bodyHtml);

	const expectedTitle = title.replace(/\s+/g, " ").trim().toLowerCase();
	const firstH1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
	if (firstH1 && firstH1.index !== undefined) {
		const beforeH1 = html
			.slice(0, firstH1.index)
			.replace(/<[^>]+>/g, "")
			.trim();
		const headingText = normalizeComparableText(firstH1[1] ?? "");
		if (beforeH1.length === 0 && (headingText === expectedTitle || headingText.length > 0)) {
			html = `${html.slice(0, firstH1.index)}${html.slice(firstH1.index + firstH1[0].length)}`;
		}
	}

	html = html.replace(/<thead\b[^>]*>([\s\S]*?)<\/thead>/gi, (match, inner: string) => {
		const text = decodeBasicEntities(inner.replace(/<[^>]+>/g, "")).trim();
		return text.length === 0 ? "" : match;
	});

	html = html.replace(/<td\b[^>]*>[\s\S]*?<\/td>/gi, (cell) =>
		cell.replace(/(\d)\s+%/g, "$1&nbsp;%"),
	);

	return html;
}

function formatDateLabel(date: Date): string {
	return date.toLocaleString("es-MX", {
		year: "numeric",
		month: "short",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function folderLabel(path: string): string {
	const idx = path.lastIndexOf("/");
	if (idx <= 0) return "REPORTE";
	const dir = path.slice(0, idx);
	const last = (dir.split("/").pop() ?? dir).trim();
	if (!last || INTERNAL_FOLDER_LABELS.has(last.toLowerCase())) return "REPORTE";
	return last.toUpperCase();
}

export function buildStyledReportHtml({
	title,
	path,
	bodyHtml,
	generatedAt = new Date(),
}: StyledReportOptions): string {
	const safeTitle = escapeHtml(title);
	const safePath = escapeHtml(path);
	const safeDate = escapeHtml(formatDateLabel(generatedAt));
	const safeEyebrow = escapeHtml(folderLabel(path));
	const cleanBody = normalizeReportBodyHtml(bodyHtml, title);
	const cssTitle = safeTitle.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
	const cssPath = safePath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

	return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  @page {
    size: A4;
    margin: 16mm 15mm 16mm 15mm;
    @top-right {
      content: "${cssTitle}";
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 7.4pt;
      color: #64748b;
      letter-spacing: 0.01em;
    }
    @bottom-left {
      content: "${cssPath}";
      font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace;
      font-size: 6.9pt;
      color: #94a3b8;
    }
    @bottom-right {
      content: "Página " counter(page) " de " counter(pages);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif;
      font-size: 7.4pt;
      color: #64748b;
    }
  }

  @page :first {
    @top-right {
      content: none;
    }
  }

  :root {
    /* Light editorial syntax palette for code blocks exported from dark/light UI */
    --code-foreground: #1e293b;
    --code-comment: #64748b;
    --code-comment-doc: #475569;
    --code-keyword: #7c3aed;
    --code-string: #047857;
    --code-number: #b45309;
    --code-regexp: #be123c;
    --code-annotation: #6d28d9;
    --code-tag: #0369a1;
    --code-attribute-name: #0f766e;
    --code-attribute-value: #047857;
    --code-property: #1d4ed8;
    --code-function: #2563eb;
    --code-type: #0f766e;
    --code-variable: #1e293b;
    --code-constant: #b45309;
    --code-operator: #475569;
    --code-punctuation: #64748b;
    --code-inserted: #15803d;
    --code-deleted: #b91c1c;
    --code-changed: #b45309;

    /* Light print-first Mermaid 13 CSS custom property palette */
    --mermaid-background: #ffffff;
    --mermaid-canvasBkg: #ffffff;
    --mermaid-canvasTextColor: #0f172a;
    --mermaid-fontFamily: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif;
    --mermaid-fontSize: 13.5px;
    --mermaid-mainBkg: #f8fafc;
    --mermaid-primaryColor: #eff6ff;
    --mermaid-primaryTextColor: #0f172a;
    --mermaid-primaryBorderColor: #93c5fd;
    --mermaid-secondaryColor: #f1f5f9;
    --mermaid-secondaryTextColor: #1e293b;
    --mermaid-secondaryBorderColor: #cbd5e1;
    --mermaid-tertiaryColor: #f8fafc;
    --mermaid-tertiaryTextColor: #334155;
    --mermaid-tertiaryBorderColor: #cbd5e1;
    --mermaid-textColor: #1e293b;
    --mermaid-titleColor: #0f172a;
    --mermaid-nodeBorder: #94a3b8;
    --mermaid-nodeTextColor: #0f172a;
    --mermaid-clusterBkg: #f8fafc;
    --mermaid-clusterBorder: #cbd5e1;
    --mermaid-clusterStrokeWidth: 1.25px;
    --mermaid-lineColor: #475569;
    --mermaid-arrowheadColor: #475569;
    --mermaid-edgeLabelBackground: #ffffff;
    --mermaid-strokeWidth: 1.5px;
    --mermaid-dropShadow: none;

    /* Sequence, State, Class, ER */
    --mermaid-actorBkg: #f8fafc;
    --mermaid-actorBorder: #64748b;
    --mermaid-actorTextColor: #0f172a;
    --mermaid-actorLineColor: #94a3b8;
    --mermaid-signalColor: #334155;
    --mermaid-signalTextColor: #0f172a;
    --mermaid-noteBkgColor: #fefce8;
    --mermaid-noteBorderColor: #eab308;
    --mermaid-noteTextColor: #713f12;
    --mermaid-labelBoxBkgColor: #f1f5f9;
    --mermaid-labelBoxBorderColor: #cbd5e1;
    --mermaid-labelTextColor: #0f172a;
    --mermaid-activationBkgColor: #dbeafe;
    --mermaid-activationBorderColor: #3b82f6;
    --mermaid-stateBkg: #f8fafc;
    --mermaid-stateLabelColor: #0f172a;
    --mermaid-transitionColor: #475569;
    --mermaid-classText: #0f172a;
    --mermaid-erMarkerFill: #ffffff;
    --mermaid-erEdgeLabelBackground: #ffffff;
    --mermaid-erEdgeLabelColor: #334155;

    /* Pie categorical palette (distinct, accessible on white paper) */
    --mermaid-pie1: #2563eb;
    --mermaid-pie2: #f59e0b;
    --mermaid-pie3: #0d9488;
    --mermaid-pie4: #e11d48;
    --mermaid-pie5: #7c3aed;
    --mermaid-pie6: #0284c7;
    --mermaid-pie7: #16a34a;
    --mermaid-pie8: #ea580c;
    --mermaid-pie9: #4f46e5;
    --mermaid-pie10: #db2777;
    --mermaid-pie11: #64748b;
    --mermaid-pie12: #0891b2;
    --mermaid-pieStrokeColor: #ffffff;
    --mermaid-pieOuterStrokeColor: #e2e8f0;
    --mermaid-pieTitleTextColor: #0f172a;
    --mermaid-pieSectionTextColor: #ffffff;
    --mermaid-pieLegendTextColor: #1e293b;
    --mermaid-pieLegendStrokeWidth: 0px;

    /* XYChart palette */
    --mermaid-xyChartBackgroundColor: #ffffff;
    --mermaid-xyChartTitleColor: #0f172a;
    --mermaid-xyChartXAxisLabelColor: #334155;
    --mermaid-xyChartXAxisTickColor: #94a3b8;
    --mermaid-xyChartXAxisLineColor: #cbd5e1;
    --mermaid-xyChartYAxisTitleColor: #475569;
    --mermaid-xyChartYAxisLabelColor: #475569;
    --mermaid-xyChartYAxisTickColor: #94a3b8;
    --mermaid-xyChartYAxisLineColor: #cbd5e1;
    --mermaid-xyChartBarStrokeColor: transparent;
  }

  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #1e293b;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", "Helvetica Neue", system-ui, sans-serif;
    font-size: 9.75pt;
    line-height: 1.6;
    font-feature-settings: "cv02", "cv03", "cv04", "cv11";
  }

  .report-shell {
    max-width: 780px;
    margin: 0 auto;
    padding: 0;
  }

  .report-header {
    position: relative;
    padding: 18px 22px 16px;
    margin-bottom: 20px;
    border-radius: 10px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-left: 4px solid #2563eb;
    break-inside: avoid;
  }

  .report-eyebrow {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    background: #dbeafe;
    color: #1e40af;
    font-size: 7pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    margin-bottom: 8px;
  }

  .report-title {
    margin: 0 0 10px;
    font-size: 18pt;
    font-weight: 750;
    line-height: 1.22;
    letter-spacing: -0.02em;
    color: #0f172a;
  }

  .report-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 16px;
    font-size: 7.9pt;
    color: #475569;
  }

  .report-meta code {
    background: #ffffff;
    border: 1px solid #cbd5e1;
    color: #334155;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 7.5pt;
    font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace;
  }

  .report-body h1 {
    font-size: 14.5pt;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: #0f172a;
    margin: 22px 0 10px;
    padding-bottom: 5px;
    border-bottom: 1.5px solid #e2e8f0;
    break-after: avoid;
  }

  .report-body h2 {
    font-size: 12pt;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: #0f172a;
    margin: 20px 0 9px;
    padding: 1px 0 5px 10px;
    border-left: 3px solid #2563eb;
    border-bottom: 1px solid #e2e8f0;
    break-after: avoid;
  }

  .report-body h3 {
    font-size: 10.4pt;
    font-weight: 650;
    color: #1e293b;
    margin: 15px 0 6px;
    break-after: avoid;
  }

  .report-body h4, .report-body h5, .report-body h6 {
    font-size: 9.6pt;
    font-weight: 650;
    color: #475569;
    margin: 12px 0 4px;
    break-after: avoid;
  }

  .report-body p {
    margin: 0 0 9px;
    color: #334155;
    orphans: 3;
    widows: 3;
  }

  .report-body strong {
    color: #0f172a;
    font-weight: 650;
  }

  .report-body a {
    color: #1d4ed8;
    text-decoration: underline;
    text-decoration-color: #93c5fd;
    text-underline-offset: 2px;
  }

  .report-body hr {
    border: 0;
    height: 1px;
    background: #e2e8f0;
    margin: 16px 0;
  }

  .report-body ul, .report-body ol {
    margin: 6px 0 11px;
    padding-left: 20px;
  }

  .report-body li {
    margin: 3.5px 0;
    color: #334155;
    orphans: 2;
    widows: 2;
  }

  .report-body li::marker {
    color: #2563eb;
    font-weight: 600;
  }

  .report-body .task-list-item {
    list-style: none;
    margin-left: -18px;
  }

  .report-body input[type="checkbox"] {
    accent-color: #059669;
    margin-right: 6px;
  }

  /* Tables: crisp light editorial headers, tabular numerals, clean pagination */
  .report-body table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    margin: 12px 0 16px;
    font-size: 8.6pt;
    line-height: 1.44;
    font-variant-numeric: tabular-nums;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    overflow: hidden;
    display: table !important;
  }

  .report-body thead {
    display: table-header-group;
  }

  .report-body thead:not(:has(th:not(:empty))) {
    display: none;
  }

  .report-body tr {
    break-inside: avoid;
  }

  .report-body thead th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 700;
    text-align: left;
    padding: 8px 10px;
    border-bottom: 1.5px solid #cbd5e1;
    letter-spacing: 0.005em;
    font-size: 8.1pt;
    vertical-align: bottom;
  }

  .report-body thead th code {
    background: #ffffff;
    color: #1e40af;
    border-color: #cbd5e1;
    font-weight: 600;
  }

  .report-body tbody td {
    padding: 7px 10px;
    border-top: 1px solid #e2e8f0;
    vertical-align: top;
    color: #1e293b;
  }

  .report-body tbody tr:nth-child(even) td {
    background: #f8fafc;
  }

  .report-body tbody tr:first-child td {
    border-top: 0;
  }

  .report-body code {
    font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
    font-size: 8.3pt;
    background: #f1f5f9;
    color: #1e40af;
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid #e2e8f0;
  }

  /* Real code blocks: light editorial surface matching white paper */
  .report-body pre {
    margin: 12px 0 14px;
    padding: 11px 14px;
    border-radius: 8px;
    background: #f8fafc;
    color: #1e293b;
    border: 1px solid #e2e8f0;
    border-left: 3px solid #94a3b8;
    overflow-x: auto;
    break-inside: avoid;
    font-size: 8.1pt;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .report-body pre code {
    background: transparent;
    color: inherit;
    border: 0;
    padding: 0;
    font-size: inherit;
  }

  /* Mermaid diagrams & charts: remove code-block chrome and apply clean light card */
  .report-body pre:has(svg.mermaid),
  .report-body pre:has([data-testid="mermaid-svg"]),
  .report-body [data-testid="mermaid-svg"]:not(pre [data-testid="mermaid-svg"]) {
    background: #ffffff !important;
    border: 1px solid #e2e8f0 !important;
    border-left: 1px solid #e2e8f0 !important;
    border-radius: 10px !important;
    padding: 14px 16px !important;
    margin: 12px 0 16px !important;
    color: #0f172a !important;
    white-space: normal !important;
    overflow: visible !important;
    break-inside: avoid;
  }

  .report-body [data-testid="mermaid-svg"] {
    max-height: none !important;
    overflow: visible !important;
    mask-image: none !important;
    -webkit-mask-image: none !important;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .report-body [data-testid="mermaid-svg"] > svg,
  .report-body svg.mermaid {
    transform: none !important;
    max-width: 100% !important;
    width: auto !important;
    max-height: 135mm;
    height: auto !important;
    margin: 0 auto;
    display: block;
    background: transparent !important;
  }

  .report-body svg.mermaid-flowchart .node rect,
  .report-body svg.mermaid-flowchart .node polygon {
    rx: 6;
    ry: 6;
  }

  .report-body svg.mermaid-flowchart .cluster rect {
    rx: 8;
    ry: 8;
  }

  .report-body svg.mermaid-pie .pieCircle {
    opacity: 1 !important;
    stroke: #ffffff !important;
    stroke-width: 2.5px !important;
  }

  .report-body svg.mermaid-pie text.slice {
    fill: #ffffff !important;
    font-weight: 700 !important;
  }

  .report-body svg.mermaid-pie g.legend rect {
    rx: 4;
    ry: 4;
    stroke: none !important;
  }

  .report-body svg.mermaid-pie g.legend text {
    fill: #1e293b !important;
    font-weight: 500;
  }

  .report-body svg.mermaid-pie text.pieTitleText {
    fill: #0f172a !important;
    font-weight: 700 !important;
  }

  .report-body svg.mermaid-xychart rect.background {
    fill: #ffffff !important;
  }

  .report-body svg.mermaid-xychart .chart-title text {
    fill: #0f172a !important;
    font-weight: 700 !important;
  }

  .report-body svg.mermaid-xychart .bottom-axis text,
  .report-body svg.mermaid-xychart .left-axis text,
  .report-body svg.mermaid-xychart .right-axis text {
    fill: #334155 !important;
  }

  .report-body svg.mermaid-xychart .bar-plot-0 rect {
    fill: #2563eb !important;
    stroke: none !important;
    rx: 4;
    ry: 4;
  }

  .report-body svg.mermaid-xychart .bar-plot-1 rect {
    fill: #0d9488 !important;
    stroke: none !important;
    rx: 4;
    ry: 4;
  }

  .report-body svg.mermaid-xychart .bar-plot-2 rect {
    fill: #f59e0b !important;
    stroke: none !important;
    rx: 4;
    ry: 4;
  }

  .report-body svg.mermaid-xychart .bar-plot-3 rect {
    fill: #e11d48 !important;
    stroke: none !important;
    rx: 4;
    ry: 4;
  }

  .report-body svg.mermaid-xychart .line-plot-0 path {
    stroke: #2563eb !important;
    stroke-width: 2.5px !important;
  }

  .report-body svg.mermaid-xychart .line-plot-1 path {
    stroke: #0d9488 !important;
    stroke-width: 2.5px !important;
  }

  .report-body blockquote {
    margin: 12px 0 14px;
    padding: 10px 14px;
    border-left: 3.5px solid #2563eb;
    border-radius: 0 8px 8px 0;
    background: #f8fafc;
    color: #334155;
    break-inside: avoid;
  }

  .report-body blockquote p:last-child {
    margin-bottom: 0;
  }

  .report-body .markdown-alert {
    margin: 12px 0 14px;
    padding: 10px 14px;
    border-radius: 8px;
    border: 1px solid #e2e8f0;
    border-left-width: 4px;
    background: #f8fafc;
    break-inside: avoid;
  }

  .report-body .markdown-alert-note {
    border-left-color: #2563eb;
    background: #eff6ff;
  }

  .report-body .markdown-alert-tip {
    border-left-color: #059669;
    background: #ecfdf5;
  }

  .report-body .markdown-alert-important {
    border-left-color: #7c3aed;
    background: #f5f3ff;
  }

  .report-body .markdown-alert-warning {
    border-left-color: #d97706;
    background: #fffbeb;
  }

  .report-body .markdown-alert-caution {
    border-left-color: #dc2626;
    background: #fef2f2;
  }

  .report-body img, .report-body svg {
    max-width: 100%;
    height: auto;
    border-radius: 6px;
    break-inside: avoid;
  }

  .report-footer {
    margin-top: 24px;
    padding-top: 10px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    justify-content: space-between;
    font-size: 7.5pt;
    color: #94a3b8;
    break-inside: avoid;
  }

  .report-body [data-testid="review-add-icon"],
  .report-body .review-composer-flow,
  .report-body [data-testid="mermaid-fullscreen"],
  .report-body fieldset[aria-label],
  .report-body button[aria-label] {
    display: none !important;
  }

  @media screen {
    body {
      background: #f1f5f9;
      padding: 28px 18px;
    }
    .report-shell {
      background: #ffffff;
      padding: 36px 40px;
      border-radius: 14px;
      box-shadow: 0 8px 32px rgba(15, 23, 42, 0.08);
    }
  }
</style>
</head>
<body>
  <main class="report-shell">
    <header class="report-header">
      <div class="report-eyebrow">${safeEyebrow}</div>
      <h1 class="report-title">${safeTitle}</h1>
      <div class="report-meta">
        <span><strong>Archivo:</strong> <code>${safePath}</code></span>
        <span><strong>Generado:</strong> ${safeDate}</span>
      </div>
    </header>
    <article class="report-body">
      ${cleanBody}
    </article>
    <footer class="report-footer">
      <span>Generado con ThinkRail</span>
      <span>${safeDate}</span>
    </footer>
  </main>
</body>
</html>`;
}
