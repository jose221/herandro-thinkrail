import type { EditorDiagnostic } from "@thinkrail/contracts";

const MAX_DIAGNOSTICS = 50;

const HTML_VOID_TAGS = new Set([
	"area",
	"base",
	"br",
	"col",
	"embed",
	"hr",
	"img",
	"input",
	"link",
	"meta",
	"param",
	"source",
	"track",
	"wbr",
]);

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
	const clamped = Math.max(0, Math.min(offset, text.length));
	let line = 1;
	let lastNl = -1;
	for (let i = 0; i < clamped; i++) {
		if (text.charCodeAt(i) === 10) {
			line++;
			lastNl = i;
		}
	}
	return { line, column: clamped - lastNl };
}

function diagnoseJson(text: string): EditorDiagnostic[] {
	if (!text.trim()) return [];
	try {
		JSON.parse(text);
		return [];
	} catch (error) {
		const msg = error instanceof Error ? error.message : "Invalid JSON";
		const posMatch = /position\s+(\d+)/i.exec(msg);
		const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg);
		if (lineColMatch) {
			const line = Math.max(1, Number(lineColMatch[1]));
			const column = Math.max(1, Number(lineColMatch[2]));
			return [
				{
					startLine: line,
					startColumn: column,
					endLine: line,
					endColumn: column + 1,
					message: msg,
					severity: "error",
					source: "syntax",
				},
			];
		}
		const offset = posMatch ? Number(posMatch[1]) : 0;
		const { line, column } = offsetToLineCol(text, offset);
		return [
			{
				startLine: line,
				startColumn: column,
				endLine: line,
				endColumn: column + 1,
				message: msg,
				severity: "error",
				source: "syntax",
			},
		];
	}
}

function diagnoseMarkup(text: string, isXml: boolean): EditorDiagnostic[] {
	const diagnostics: EditorDiagnostic[] = [];
	const stack: { tag: string; line: number; column: number }[] = [];
	const cleaned = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
	const tagRegex = /<\/?([A-Za-z][A-Za-z0-9:._-]*)(?:\s[^<>]*?)?(\/?)>/g;

	for (const match of cleaned.matchAll(tagRegex)) {
		if (diagnostics.length >= MAX_DIAGNOSTICS) break;
		const full = match[0];
		const rawName = match[1];
		if (!rawName) continue;
		const tag = isXml ? rawName : rawName.toLowerCase();
		const isClosing = full.startsWith("</");
		const isSelfClosing = match[2] === "/" || (!isXml && HTML_VOID_TAGS.has(tag));
		const offset = match.index ?? 0;
		const { line, column } = offsetToLineCol(cleaned, offset);

		if (isSelfClosing) continue;
		if (!isClosing) {
			stack.push({ tag, line, column });
			continue;
		}
		if (stack.length === 0) {
			diagnostics.push({
				startLine: line,
				startColumn: column,
				endLine: line,
				endColumn: column + full.length,
				message: `Unexpected closing tag </${rawName}>`,
				severity: "error",
				source: "syntax",
			});
			continue;
		}
		const top = stack[stack.length - 1];
		if (top && top.tag === tag) {
			stack.pop();
		} else {
			const idx = stack.findLastIndex((entry) => entry.tag === tag);
			if (idx >= 0) {
				while (stack.length - 1 > idx) {
					const unclosed = stack.pop();
					if (unclosed) {
						diagnostics.push({
							startLine: unclosed.line,
							startColumn: unclosed.column,
							endLine: unclosed.line,
							endColumn: unclosed.column + unclosed.tag.length + 2,
							message: `Unclosed tag <${unclosed.tag}>`,
							severity: "error",
							source: "syntax",
						});
					}
				}
				stack.pop();
			} else {
				diagnostics.push({
					startLine: line,
					startColumn: column,
					endLine: line,
					endColumn: column + full.length,
					message: `Mismatched closing tag </${rawName}>`,
					severity: "error",
					source: "syntax",
				});
			}
		}
	}

	for (const unclosed of stack) {
		if (diagnostics.length >= MAX_DIAGNOSTICS) break;
		diagnostics.push({
			startLine: unclosed.line,
			startColumn: unclosed.column,
			endLine: unclosed.line,
			endColumn: unclosed.column + unclosed.tag.length + 2,
			message: `Unclosed tag <${unclosed.tag}>`,
			severity: "error",
			source: "syntax",
		});
	}
	return diagnostics;
}

const MATCHING_OPEN: Record<string, string> = { ")": "(", "}": "{", "]": "[" };
const MATCHING_CLOSE: Record<string, string> = { "(": ")", "{": "}", "[": "]" };

function diagnoseBalancedDelimiters(text: string, hashComments: boolean): EditorDiagnostic[] {
	const diagnostics: EditorDiagnostic[] = [];
	const stack: { ch: string; line: number; column: number }[] = [];
	let line = 1;
	let column = 1;
	let inSingle = false;
	let inDouble = false;
	let inBacktick = false;
	let inLineComment = false;
	let inBlockComment = false;
	let quoteStart = { line: 1, column: 1 };

	for (let i = 0; i < text.length; i++) {
		const ch = text[i] ?? "";
		const next = text[i + 1] ?? "";

		if (ch === "\n") {
			if ((inSingle || inDouble) && text[i - 1] !== "\\") {
				diagnostics.push({
					startLine: quoteStart.line,
					startColumn: quoteStart.column,
					endLine: line,
					endColumn: column,
					message: "Unterminated string literal",
					severity: "error",
					source: "syntax",
				});
				inSingle = false;
				inDouble = false;
			}
			inLineComment = false;
			line++;
			column = 1;
			continue;
		}

		if (inLineComment) {
			column++;
			continue;
		}
		if (inBlockComment) {
			if (ch === "*" && next === "/") {
				inBlockComment = false;
				i++;
				column += 2;
			} else {
				column++;
			}
			continue;
		}
		if (inSingle) {
			if (ch === "\\") {
				i++;
				column += 2;
				continue;
			}
			if (ch === "'") inSingle = false;
			column++;
			continue;
		}
		if (inDouble) {
			if (ch === "\\") {
				i++;
				column += 2;
				continue;
			}
			if (ch === '"') inDouble = false;
			column++;
			continue;
		}
		if (inBacktick) {
			if (ch === "\\") {
				i++;
				column += 2;
				continue;
			}
			if (ch === "`") inBacktick = false;
			column++;
			continue;
		}

		if (ch === "/" && next === "/") {
			inLineComment = true;
			i++;
			column += 2;
			continue;
		}
		if (ch === "/" && next === "*") {
			inBlockComment = true;
			i++;
			column += 2;
			continue;
		}
		if (hashComments && ch === "#") {
			inLineComment = true;
			column++;
			continue;
		}
		if (ch === "'") {
			inSingle = true;
			quoteStart = { line, column };
			column++;
			continue;
		}
		if (ch === '"') {
			inDouble = true;
			quoteStart = { line, column };
			column++;
			continue;
		}
		if (ch === "`") {
			inBacktick = true;
			quoteStart = { line, column };
			column++;
			continue;
		}

		if (ch === "(" || ch === "{" || ch === "[") {
			stack.push({ ch, line, column });
		} else if (ch === ")" || ch === "}" || ch === "]") {
			const expected = MATCHING_OPEN[ch];
			const top = stack[stack.length - 1];
			if (!top || top.ch !== expected) {
				diagnostics.push({
					startLine: line,
					startColumn: column,
					endLine: line,
					endColumn: column + 1,
					message: `Unexpected '${ch}'`,
					severity: "error",
					source: "syntax",
				});
			} else {
				stack.pop();
			}
		}
		column++;
		if (diagnostics.length >= MAX_DIAGNOSTICS) break;
	}

	if (inBlockComment) {
		diagnostics.push({
			startLine: line,
			startColumn: Math.max(1, column - 1),
			endLine: line,
			endColumn: column,
			message: "Unterminated block comment",
			severity: "error",
			source: "syntax",
		});
	}
	for (const unclosed of stack) {
		if (diagnostics.length >= MAX_DIAGNOSTICS) break;
		diagnostics.push({
			startLine: unclosed.line,
			startColumn: unclosed.column,
			endLine: unclosed.line,
			endColumn: unclosed.column + 1,
			message: `Unclosed '${unclosed.ch}' (expected '${MATCHING_CLOSE[unclosed.ch] ?? ""}')`,
			severity: "error",
			source: "syntax",
		});
	}
	return diagnostics;
}

function diagnosePython(text: string): EditorDiagnostic[] {
	const diagnostics = diagnoseBalancedDelimiters(text, true);
	const lines = text.split(/\r?\n/);
	let parenDepth = 0;
	for (let idx = 0; idx < lines.length; idx++) {
		if (diagnostics.length >= MAX_DIAGNOSTICS) break;
		const line = lines[idx] ?? "";
		const trimmed = line.replace(/#.*$/, "").trim();
		if (!trimmed) continue;
		for (const ch of trimmed) {
			if (ch === "(" || ch === "[" || ch === "{") parenDepth++;
			else if (ch === ")" || ch === "]" || ch === "}") parenDepth = Math.max(0, parenDepth - 1);
		}
		if (
			parenDepth === 0 &&
			/^(?:async\s+)?(?:def|class|if|elif|else|for|while|try|except|finally|with)\b/.test(
				trimmed,
			) &&
			!trimmed.endsWith(":") &&
			!trimmed.endsWith("\\")
		) {
			const endCol = line.length + 1;
			diagnostics.push({
				startLine: idx + 1,
				startColumn: Math.max(1, endCol - 1),
				endLine: idx + 1,
				endColumn: endCol,
				message: "Expected ':' at end of block header",
				severity: "error",
				source: "syntax",
			});
		}
	}
	return diagnostics;
}

export function fallbackDiagnostics(languageId: string, text: string): EditorDiagnostic[] {
	if (languageId === "json") return diagnoseJson(text);
	if (
		languageId === "html" ||
		languageId === "blade" ||
		languageId === "vue" ||
		languageId === "svelte"
	) {
		return diagnoseMarkup(text, false);
	}
	if (languageId === "xml") return diagnoseMarkup(text, true);
	if (languageId === "python") return diagnosePython(text);
	if (
		languageId === "typescript" ||
		languageId === "typescriptreact" ||
		languageId === "javascript" ||
		languageId === "javascriptreact" ||
		languageId === "kotlin" ||
		languageId === "java" ||
		languageId === "php" ||
		languageId === "go" ||
		languageId === "rust" ||
		languageId === "c" ||
		languageId === "cpp" ||
		languageId === "csharp" ||
		languageId === "css" ||
		languageId === "scss" ||
		languageId === "less" ||
		languageId === "swift" ||
		languageId === "ruby"
	) {
		return diagnoseBalancedDelimiters(text, languageId === "php" || languageId === "ruby");
	}
	return [];
}
