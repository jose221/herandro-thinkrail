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

export function triggerFileDownload(fileName: string, content: string, mimeType: string): void {
	const blob = new Blob([content], { type: mimeType });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = fileName;
	anchor.rel = "noopener";
	document.body.append(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyRichMarkdownHtml(
	articleEl: HTMLElement | null,
	plainText: string,
): Promise<boolean> {
	if (typeof navigator === "undefined" || !navigator.clipboard) return false;
	if (articleEl && typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
		try {
			const html = stripUnsafeHtml(articleEl.innerHTML);
			await navigator.clipboard.write([
				new ClipboardItem({
					"text/html": new Blob([html], { type: "text/html" }),
					"text/plain": new Blob([plainText], { type: "text/plain" }),
				}),
			]);
			return true;
		} catch {}
	}
	try {
		await navigator.clipboard.writeText(plainText);
		return true;
	} catch {
		return false;
	}
}
