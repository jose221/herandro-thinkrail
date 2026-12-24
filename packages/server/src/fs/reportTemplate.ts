export interface StyledReportOptions {
	title: string;
	path: string;
	bodyHtml: string;
	generatedAt?: Date;
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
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
	const last = dir.split("/").pop() ?? dir;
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
	const cleanBody = stripUnsafeHtml(bodyHtml);

	return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  @page {
    size: A4;
    margin: 18mm 14mm 18mm 14mm;
    @top-right {
      content: "${safeTitle.replace(/"/g, '\\"')}";
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif;
      font-size: 7.5pt;
      color: #71717a;
      letter-spacing: 0.02em;
    }
    @bottom-left {
      content: "${safePath.replace(/"/g, '\\"')}";
      font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace;
      font-size: 7pt;
      color: #a1a1aa;
    }
    @bottom-right {
      content: "Página " counter(page) " de " counter(pages);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif;
      font-size: 7.5pt;
      color: #71717a;
    }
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
    color: #18181b;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", "Helvetica Neue", system-ui, sans-serif;
    font-size: 10pt;
    line-height: 1.62;
    font-feature-settings: "cv02", "cv03", "cv04", "cv11";
  }

  .report-shell {
    max-width: 780px;
    margin: 0 auto;
    padding: 0;
  }

  .report-header {
    position: relative;
    padding: 20px 24px 18px;
    margin-bottom: 24px;
    border-radius: 12px;
    background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 55%, #ecfdf5 100%);
    border: 1px solid #e2e8f0;
    overflow: hidden;
    break-inside: avoid;
  }

  .report-header::before {
    content: "";
    position: absolute;
    inset: 0 0 auto 0;
    height: 4px;
    background: linear-gradient(90deg, #4f46e5 0%, #0ea5e9 52%, #10b981 100%);
  }

  .report-eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border-radius: 999px;
    background: #e0e7ff;
    color: #3730a3;
    font-size: 7.2pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    margin-bottom: 10px;
  }

  .report-title {
    margin: 0 0 10px;
    font-size: 19pt;
    font-weight: 750;
    line-height: 1.22;
    letter-spacing: -0.02em;
    color: #0f172a;
  }

  .report-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    font-size: 8pt;
    color: #475569;
  }

  .report-meta code {
    background: rgba(255, 255, 255, 0.78);
    border: 1px solid #cbd5e1;
    color: #334155;
    padding: 1px 6px;
    border-radius: 5px;
    font-size: 7.6pt;
  }

  .report-body > h1:first-child {
    display: none;
  }

  .report-body h1 {
    font-size: 16pt;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: #0f172a;
    margin: 24px 0 10px;
    padding-bottom: 6px;
    border-bottom: 2px solid #e2e8f0;
    break-after: avoid;
  }

  .report-body h2 {
    font-size: 12.6pt;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: #1e293b;
    margin: 22px 0 10px;
    padding: 0 0 5px 10px;
    border-left: 3px solid #4f46e5;
    border-bottom: 1px solid #e2e8f0;
    break-after: avoid;
  }

  .report-body h3 {
    font-size: 10.8pt;
    font-weight: 650;
    color: #334155;
    margin: 16px 0 6px;
    break-after: avoid;
  }

  .report-body h4, .report-body h5, .report-body h6 {
    font-size: 9.8pt;
    font-weight: 650;
    color: #475569;
    margin: 14px 0 4px;
    break-after: avoid;
  }

  .report-body p {
    margin: 0 0 10px;
    color: #27272a;
  }

  .report-body strong {
    color: #0f172a;
    font-weight: 650;
  }

  .report-body a {
    color: #4338ca;
    text-decoration: underline;
    text-decoration-color: #a5b4fc;
    text-underline-offset: 2px;
  }

  .report-body hr {
    border: 0;
    height: 1px;
    background: linear-gradient(90deg, #e2e8f0 0%, #cbd5e1 50%, #e2e8f0 100%);
    margin: 20px 0;
  }

  .report-body ul, .report-body ol {
    margin: 8px 0 12px;
    padding-left: 20px;
  }

  .report-body li {
    margin: 4px 0;
    color: #27272a;
  }

  .report-body li::marker {
    color: #4f46e5;
    font-weight: 600;
  }

  .report-body .task-list-item {
    list-style: none;
    margin-left: -18px;
  }

  .report-body input[type="checkbox"] {
    accent-color: #10b981;
    margin-right: 6px;
  }

  .report-body table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    margin: 14px 0 16px;
    font-size: 8.8pt;
    line-height: 1.45;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    overflow: hidden;
    break-inside: avoid;
    display: table !important;
  }

  .report-body thead th {
    background: #1e293b;
    color: #f8fafc;
    font-weight: 650;
    text-align: left;
    padding: 8px 11px;
    border-bottom: 1px solid #334155;
    letter-spacing: 0.01em;
    font-size: 8.2pt;
  }

  .report-body tbody td {
    padding: 7px 11px;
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
    font-size: 8.5pt;
    background: #eef2ff;
    color: #3730a3;
    padding: 1.5px 5px;
    border-radius: 4px;
    border: 1px solid #e0e7ff;
  }

  .report-body pre {
    margin: 12px 0 14px;
    padding: 12px 14px;
    border-radius: 8px;
    background: #0f172a;
    color: #e2e8f0;
    border: 1px solid #1e293b;
    overflow-x: auto;
    break-inside: avoid;
    font-size: 8.2pt;
    line-height: 1.55;
  }

  .report-body pre code {
    background: transparent;
    color: inherit;
    border: 0;
    padding: 0;
    font-size: inherit;
  }

  .report-body blockquote {
    margin: 12px 0 14px;
    padding: 10px 14px;
    border-left: 3.5px solid #4f46e5;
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
    margin-top: 28px;
    padding-top: 10px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    justify-content: space-between;
    font-size: 7.6pt;
    color: #94a3b8;
    break-inside: avoid;
  }

  .report-body [data-testid="review-add-icon"],
  .report-body .review-composer-flow,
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
