export type ConsoleHighlightColor = "error" | "warning" | "info" | "success" | "accent" | "neutral";

export type ConsoleHighlightScope = "line" | "match";
export type ConsoleHighlightStyle = "text" | "background" | "both";

export interface ConsoleHighlightRule {
	id: string;
	label: string;
	pattern: string;
	isRegex: boolean;
	caseSensitive: boolean;
	enabled: boolean;
	color: ConsoleHighlightColor;
	scope: ConsoleHighlightScope;
	style: ConsoleHighlightStyle;
}

export interface ConsoleHighlightPrefs {
	enabled: boolean;
	rules: ConsoleHighlightRule[];
}

export interface AnsiStyle {
	fg?: ConsoleHighlightColor | "magenta" | "cyan" | "subtle";
	bold?: boolean;
	dim?: boolean;
	italic?: boolean;
	underline?: boolean;
}

export interface StyledTextSegment {
	text: string;
	ansi: AnsiStyle;
	highlight?: ConsoleHighlightRule;
}

export interface HighlightedConsoleLine {
	lineRule: ConsoleHighlightRule | null;
	segments: StyledTextSegment[];
}

export const CONSOLE_HIGHLIGHT_COLORS: readonly ConsoleHighlightColor[] = [
	"error",
	"warning",
	"info",
	"success",
	"accent",
	"neutral",
];

export const CONSOLE_HIGHLIGHT_SCOPES: readonly ConsoleHighlightScope[] = ["match", "line"];
export const CONSOLE_HIGHLIGHT_STYLES: readonly ConsoleHighlightStyle[] = [
	"text",
	"background",
	"both",
];

export const CONSOLE_HIGHLIGHT_STORAGE_KEY = "thinkrail:debug:console-highlights";
export const ANDROID_LOGCAT_HIGHLIGHT_STORAGE_KEY = "thinkrail:android:logcat-highlights";
export const HTTP_RESPONSE_HIGHLIGHT_STORAGE_KEY = "thinkrail:requests:response-highlights";

export function defaultAndroidLogcatHighlightRules(): ConsoleHighlightRule[] {
	return [
		{
			id: "android-fatal",
			label: "Fatal / Crash / ANR",
			pattern: "(?:\\sF/|FATAL EXCEPTION|ANR in|SIGSEGV|SIGABRT)",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "error",
			scope: "line",
			style: "both",
		},
		{
			id: "android-error",
			label: "Error",
			pattern: "(?:\\sE/|\\bException\\b|\\bError\\b|\\bCaused by:)",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "error",
			scope: "match",
			style: "both",
		},
		{
			id: "android-warning",
			label: "Warning",
			pattern: "(?:\\sW/|\\bwarn(?:ing)?\\b|\\bdeprecated\\b)",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "warning",
			scope: "match",
			style: "both",
		},
		{
			id: "android-info",
			label: "Info",
			pattern: "\\sI/",
			isRegex: true,
			caseSensitive: true,
			enabled: true,
			color: "info",
			scope: "match",
			style: "text",
		},
		{
			id: "android-debug",
			label: "Debug",
			pattern: "\\sD/",
			isRegex: true,
			caseSensitive: true,
			enabled: true,
			color: "neutral",
			scope: "match",
			style: "text",
		},
	];
}

export function defaultHttpResponseHighlightRules(): ConsoleHighlightRule[] {
	return [
		{
			id: "http-error",
			label: "Error",
			pattern: "\\b(?:error|errors|exception|failed|unauthorized|forbidden|timeout)\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "error",
			scope: "match",
			style: "both",
		},
		{
			id: "http-warning",
			label: "Warning / Deprecated",
			pattern: "\\b(?:warn(?:ing)?|deprecated|rate[_-]?limit)\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "warning",
			scope: "match",
			style: "both",
		},
		{
			id: "http-success",
			label: "Success / OK",
			pattern: "\\b(?:success|ok|healthy|created|completed)\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "success",
			scope: "match",
			style: "text",
		},
		{
			id: "http-info",
			label: "IDs / Tokens",
			pattern: '"(?:id|uuid|traceId|requestId|token|accessToken)"',
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "info",
			scope: "match",
			style: "text",
		},
	];
}

export function defaultConsoleHighlightRules(): ConsoleHighlightRule[] {
	return [
		{
			id: "preset-fatal",
			label: "Fatal / Panic",
			pattern: "\\b(?:fatal|panic|uncaught|crash(?:ed)?)\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "error",
			scope: "line",
			style: "both",
		},
		{
			id: "preset-error",
			label: "Error",
			pattern: "\\b(?:errors?|err!?|failed|exceptions?|traceback)\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "error",
			scope: "match",
			style: "both",
		},
		{
			id: "preset-warning",
			label: "Warning",
			pattern: "\\b(?:warn(?:ing)?s?|deprecated|outdated)\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "warning",
			scope: "match",
			style: "both",
		},
		{
			id: "preset-success",
			label: "Success",
			pattern: "\\b(?:done|ready|compiled successfully|passed|listening on|succeeded)\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "success",
			scope: "match",
			style: "text",
		},
		{
			id: "preset-info",
			label: "Info",
			pattern: "\\binfo\\b",
			isRegex: true,
			caseSensitive: false,
			enabled: true,
			color: "info",
			scope: "match",
			style: "text",
		},
	];
}

export function defaultConsoleHighlightPrefs(
	defaultRules: () => ConsoleHighlightRule[] = defaultConsoleHighlightRules,
): ConsoleHighlightPrefs {
	return { enabled: true, rules: defaultRules() };
}

function isColor(value: unknown): value is ConsoleHighlightColor {
	return (
		value === "error" ||
		value === "warning" ||
		value === "info" ||
		value === "success" ||
		value === "accent" ||
		value === "neutral"
	);
}

function isScope(value: unknown): value is ConsoleHighlightScope {
	return value === "line" || value === "match";
}

function isStyle(value: unknown): value is ConsoleHighlightStyle {
	return value === "text" || value === "background" || value === "both";
}

export function sanitizeConsoleHighlightRule(raw: unknown): ConsoleHighlightRule | null {
	if (!raw || typeof raw !== "object") return null;
	const rec = raw as Record<string, unknown>;
	const id = typeof rec.id === "string" ? rec.id.trim() : "";
	const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 64) : "";
	const pattern = typeof rec.pattern === "string" ? rec.pattern : "";
	if (!id || !pattern.trim() || pattern.length > 240) return null;
	return {
		id,
		label: label || pattern.trim().slice(0, 40),
		pattern,
		isRegex: typeof rec.isRegex === "boolean" ? rec.isRegex : false,
		caseSensitive: typeof rec.caseSensitive === "boolean" ? rec.caseSensitive : false,
		enabled: typeof rec.enabled === "boolean" ? rec.enabled : true,
		color: isColor(rec.color) ? rec.color : "warning",
		scope: isScope(rec.scope) ? rec.scope : "match",
		style: isStyle(rec.style) ? rec.style : "both",
	};
}

export function loadConsoleHighlightPrefs(
	storageKey: string = CONSOLE_HIGHLIGHT_STORAGE_KEY,
	defaultRules: () => ConsoleHighlightRule[] = defaultConsoleHighlightRules,
): ConsoleHighlightPrefs {
	try {
		if (typeof localStorage === "undefined") return defaultConsoleHighlightPrefs(defaultRules);
		const raw = localStorage.getItem(storageKey);
		if (!raw) return defaultConsoleHighlightPrefs(defaultRules);
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object") return defaultConsoleHighlightPrefs(defaultRules);
		const rec = parsed as Record<string, unknown>;
		const enabled = typeof rec.enabled === "boolean" ? rec.enabled : true;
		if (!Array.isArray(rec.rules)) return { enabled, rules: defaultRules() };
		const rules = rec.rules
			.map(sanitizeConsoleHighlightRule)
			.filter((rule): rule is ConsoleHighlightRule => rule !== null)
			.slice(0, 64);
		return { enabled, rules };
	} catch {
		return defaultConsoleHighlightPrefs(defaultRules);
	}
}

export function saveConsoleHighlightPrefs(
	prefs: ConsoleHighlightPrefs,
	storageKey: string = CONSOLE_HIGHLIGHT_STORAGE_KEY,
): void {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(storageKey, JSON.stringify(prefs));
	} catch {}
}

function escapeRegexLiteral(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validateHighlightPattern(pattern: string, isRegex: boolean): boolean {
	if (!pattern.trim()) return false;
	if (!isRegex) return true;
	try {
		new RegExp(pattern, "g");
		return true;
	} catch {
		return false;
	}
}

function compileRuleRegex(rule: ConsoleHighlightRule): RegExp | null {
	if (!rule.enabled || !rule.pattern.trim()) return null;
	const flags = rule.caseSensitive ? "g" : "gi";
	try {
		return new RegExp(rule.isRegex ? rule.pattern : escapeRegexLiteral(rule.pattern), flags);
	} catch {
		return null;
	}
}

const ESC_CODE = 0x1b;
const BEL_CODE = 0x07;
const CSI_CODE = 0x9b;

function applySgrCodes(current: AnsiStyle, rawCodes: string): AnsiStyle {
	const codes =
		rawCodes.trim() === ""
			? [0]
			: rawCodes.split(";").map((part) => (part === "" ? 0 : Number.parseInt(part, 10)));
	let next: AnsiStyle = { ...current };
	for (let i = 0; i < codes.length; i += 1) {
		const code = codes[i] ?? 0;
		if (code === 0) {
			next = {};
		} else if (code === 1) {
			next.bold = true;
		} else if (code === 2) {
			next.dim = true;
		} else if (code === 3) {
			next.italic = true;
		} else if (code === 4) {
			next.underline = true;
		} else if (code === 22) {
			delete next.bold;
			delete next.dim;
		} else if (code === 23) {
			delete next.italic;
		} else if (code === 24) {
			delete next.underline;
		} else if (code === 39) {
			delete next.fg;
		} else if (code === 30 || code === 90) {
			next.fg = "subtle";
		} else if (code === 31 || code === 91) {
			next.fg = "error";
		} else if (code === 32 || code === 92) {
			next.fg = "success";
		} else if (code === 33 || code === 93) {
			next.fg = "warning";
		} else if (code === 34 || code === 94) {
			next.fg = "info";
		} else if (code === 35 || code === 95) {
			next.fg = "magenta";
		} else if (code === 36 || code === 96) {
			next.fg = "cyan";
		} else if (code === 37 || code === 97) {
			delete next.fg;
		} else if (code === 38 || code === 48) {
			const mode = codes[i + 1];
			if (mode === 5) i += 2;
			else if (mode === 2) i += 4;
		}
	}
	return next;
}

export function parseAnsiSegments(input: string): Array<{ text: string; ansi: AnsiStyle }> {
	const segments: Array<{ text: string; ansi: AnsiStyle }> = [];
	let style: AnsiStyle = {};
	let textStart = 0;
	let i = 0;

	const flush = (end: number) => {
		if (end > textStart) {
			segments.push({ text: input.slice(textStart, end), ansi: { ...style } });
		}
	};

	while (i < input.length) {
		const code = input.charCodeAt(i);
		const isEscCsi = code === ESC_CODE && input[i + 1] === "[";
		const isCsi = isEscCsi || code === CSI_CODE;
		if (isCsi) {
			let j = isEscCsi ? i + 2 : i + 1;
			while (j < input.length) {
				const ch = input.charCodeAt(j);
				if (ch >= 0x40 && ch <= 0x7e) break;
				j += 1;
			}
			if (j < input.length) {
				flush(i);
				const finalChar = input[j];
				if (finalChar === "m") {
					const paramsStart = isEscCsi ? i + 2 : i + 1;
					style = applySgrCodes(style, input.slice(paramsStart, j));
				}
				i = j + 1;
				textStart = i;
				continue;
			}
		} else if (code === ESC_CODE && input[i + 1] === "]") {
			let j = i + 2;
			let end = input.length;
			while (j < input.length) {
				const ch = input.charCodeAt(j);
				if (ch === BEL_CODE) {
					end = j + 1;
					break;
				}
				if (ch === ESC_CODE && input[j + 1] === "\\") {
					end = j + 2;
					break;
				}
				j += 1;
			}
			flush(i);
			i = end;
			textStart = i;
			continue;
		}
		i += 1;
	}
	flush(input.length);
	if (segments.length === 0) return [{ text: "", ansi: {} }];
	return segments;
}

export function highlightConsoleLine(
	rawLine: string,
	rules: readonly ConsoleHighlightRule[],
	enabled: boolean,
): HighlightedConsoleLine {
	const ansiSegments = parseAnsiSegments(rawLine);
	if (!enabled || rules.length === 0) {
		return { lineRule: null, segments: ansiSegments };
	}
	const plainText = ansiSegments.map((seg) => seg.text).join("");
	if (!plainText) {
		return { lineRule: null, segments: ansiSegments };
	}

	let lineRule: ConsoleHighlightRule | null = null;
	for (const rule of rules) {
		if (rule.scope !== "line") continue;
		const regex = compileRuleRegex(rule);
		if (regex?.test(plainText)) {
			lineRule = rule;
			break;
		}
	}

	const matchRules: Array<{ rule: ConsoleHighlightRule; regex: RegExp }> = [];
	for (const rule of rules) {
		if (rule.scope !== "match") continue;
		const regex = compileRuleRegex(rule);
		if (regex) matchRules.push({ rule, regex });
	}
	if (matchRules.length === 0) {
		return { lineRule, segments: ansiSegments };
	}

	const charHighlight: Array<ConsoleHighlightRule | undefined> = new Array(plainText.length);
	for (const { rule, regex } of matchRules) {
		regex.lastIndex = 0;
		let match = regex.exec(plainText);
		let guard = 0;
		while (match !== null && guard < 200) {
			guard += 1;
			const start = match.index;
			const end = start + match[0].length;
			if (end > start) {
				for (let idx = start; idx < end && idx < plainText.length; idx += 1) {
					if (charHighlight[idx] === undefined) {
						charHighlight[idx] = rule;
					}
				}
			} else {
				regex.lastIndex += 1;
			}
			match = regex.exec(plainText);
		}
	}

	const result: StyledTextSegment[] = [];
	let offset = 0;
	for (const seg of ansiSegments) {
		if (!seg.text) continue;
		let runStart = 0;
		let runRule = charHighlight[offset];
		for (let i = 1; i < seg.text.length; i += 1) {
			const nextRule = charHighlight[offset + i];
			if (nextRule !== runRule) {
				result.push({
					text: seg.text.slice(runStart, i),
					ansi: seg.ansi,
					...(runRule ? { highlight: runRule } : {}),
				});
				runStart = i;
				runRule = nextRule;
			}
		}
		result.push({
			text: seg.text.slice(runStart),
			ansi: seg.ansi,
			...(runRule ? { highlight: runRule } : {}),
		});
		offset += seg.text.length;
	}
	return { lineRule, segments: result };
}

export function highlightLineClasses(rule: ConsoleHighlightRule): string {
	const bg =
		rule.color === "error"
			? "bg-feedback-error-subtle"
			: rule.color === "warning"
				? "bg-feedback-warning-subtle"
				: rule.color === "info"
					? "bg-feedback-info-subtle"
					: rule.color === "success"
						? "bg-feedback-success-subtle"
						: rule.color === "accent"
							? "bg-primary-subtle"
							: "bg-control-bg";
	const text =
		rule.color === "error"
			? "text-feedback-error"
			: rule.color === "warning"
				? "text-feedback-warning"
				: rule.color === "info"
					? "text-feedback-info"
					: rule.color === "success"
						? "text-feedback-success"
						: rule.color === "accent"
							? "text-primary"
							: "text-text-default";
	const border =
		rule.color === "error"
			? "border-l-2 border-feedback-error"
			: rule.color === "warning"
				? "border-l-2 border-feedback-warning"
				: rule.color === "info"
					? "border-l-2 border-feedback-info"
					: rule.color === "success"
						? "border-l-2 border-feedback-success"
						: rule.color === "accent"
							? "border-l-2 border-primary"
							: "border-l-2 border-border-default";
	if (rule.style === "text") return text;
	if (rule.style === "background") return `${bg} ${border} rounded-xs px-4`;
	return `${bg} ${text} ${border} rounded-xs px-4`;
}

export function highlightMatchClasses(rule: ConsoleHighlightRule): string {
	const bg =
		rule.color === "error"
			? "bg-feedback-error-subtle"
			: rule.color === "warning"
				? "bg-feedback-warning-subtle"
				: rule.color === "info"
					? "bg-feedback-info-subtle"
					: rule.color === "success"
						? "bg-feedback-success-subtle"
						: rule.color === "accent"
							? "bg-primary-subtle"
							: "bg-control-bg";
	const text =
		rule.color === "error"
			? "text-feedback-error"
			: rule.color === "warning"
				? "text-feedback-warning"
				: rule.color === "info"
					? "text-feedback-info"
					: rule.color === "success"
						? "text-feedback-success"
						: rule.color === "accent"
							? "text-primary"
							: "text-text-default";
	if (rule.style === "text") return text;
	if (rule.style === "background") return `${bg} rounded-xs px-2`;
	return `${bg} ${text} rounded-xs px-2`;
}

export function ansiStyleClasses(ansi: AnsiStyle): string {
	const parts: string[] = [];
	if (ansi.fg === "error") parts.push("text-feedback-error");
	else if (ansi.fg === "warning") parts.push("text-feedback-warning");
	else if (ansi.fg === "info") parts.push("text-feedback-info");
	else if (ansi.fg === "success") parts.push("text-feedback-success");
	else if (ansi.fg === "magenta") parts.push("text-series-6");
	else if (ansi.fg === "cyan") parts.push("text-series-5");
	else if (ansi.fg === "subtle") parts.push("text-text-subtle");
	if (ansi.dim) parts.push("text-text-subtle");
	if (ansi.italic) parts.push("italic");
	if (ansi.underline) parts.push("underline");
	return parts.join(" ");
}

export function highlightSwatchClass(color: ConsoleHighlightColor): string {
	switch (color) {
		case "error":
			return "bg-feedback-error";
		case "warning":
			return "bg-feedback-warning";
		case "info":
			return "bg-feedback-info";
		case "success":
			return "bg-feedback-success";
		case "accent":
			return "bg-primary";
		case "neutral":
			return "bg-text-subtle";
	}
}
