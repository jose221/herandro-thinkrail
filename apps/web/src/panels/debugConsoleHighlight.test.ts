import { describe, expect, test } from "bun:test";
import {
	defaultConsoleHighlightRules,
	highlightConsoleLine,
	parseAnsiSegments,
	sanitizeConsoleHighlightRule,
	validateHighlightPattern,
} from "./debugConsoleHighlight";

const ESC = "\u001b";

describe("parseAnsiSegments", () => {
	test("parses SGR colors and bold without leaking escape sequences", () => {
		const segments = parseAnsiSegments(
			`${ESC}[1m${ESC}[33m[@vue/compiler-sfc]${ESC}[0m${ESC}[22m ready`,
		);
		expect(segments.map((s) => s.text).join("")).toBe("[@vue/compiler-sfc] ready");
		expect(segments[0]).toEqual({
			text: "[@vue/compiler-sfc]",
			ansi: { bold: true, fg: "warning" },
		});
		expect(segments[1]).toEqual({
			text: " ready",
			ansi: {},
		});
	});

	test("strips non-SGR control sequences such as OSC titles", () => {
		const segments = parseAnsiSegments(`${ESC}]0;title\u0007hello ${ESC}[32mok${ESC}[0m`);
		expect(segments.map((s) => s.text).join("")).toBe("hello ok");
		expect(segments[1]?.ansi.fg).toBe("success");
	});
});

describe("highlightConsoleLine", () => {
	const rules = defaultConsoleHighlightRules();

	test("highlights fatal lines across the entire line", () => {
		const res = highlightConsoleLine("FATAL: connection refused", rules, true);
		expect(res.lineRule?.id).toBe("preset-fatal");
	});

	test("highlights warning and error keywords inline without clobbering ANSI", () => {
		const res = highlightConsoleLine(
			`${ESC}[1mBrowserslist${ESC}[0m: warning outdated`,
			rules,
			true,
		);
		expect(res.lineRule).toBeNull();
		const highlighted = res.segments.filter((s) => s.highlight !== undefined);
		expect(highlighted.map((s) => s.text)).toEqual(["warning", "outdated"]);
		expect(highlighted[0]?.highlight?.id).toBe("preset-warning");
		expect(res.segments[0]?.ansi.bold).toBe(true);
	});

	test("respects disabled flag", () => {
		const res = highlightConsoleLine("FATAL: error warning", rules, false);
		expect(res.lineRule).toBeNull();
		expect(res.segments.every((s) => s.highlight === undefined)).toBe(true);
	});

	test("handles custom literal and regex rules safely", () => {
		const custom = [
			{
				id: "api",
				label: "Internal API",
				pattern: "pricetravelinternal.com",
				isRegex: false,
				caseSensitive: false,
				enabled: true,
				color: "accent" as const,
				scope: "match" as const,
				style: "both" as const,
			},
			{
				id: "broken",
				label: "Broken",
				pattern: "[unclosed",
				isRegex: true,
				caseSensitive: false,
				enabled: true,
				color: "error" as const,
				scope: "line" as const,
				style: "background" as const,
			},
		];
		const res = highlightConsoleLine(
			"GET https://frontend.pricetravelinternal.com/x",
			custom,
			true,
		);
		expect(res.lineRule).toBeNull();
		expect(res.segments.some((s) => s.highlight?.id === "api")).toBe(true);
		expect(validateHighlightPattern("[unclosed", true)).toBe(false);
		expect(validateHighlightPattern("[unclosed", false)).toBe(true);
	});

	test("avoids infinite loops on zero-length regex matches", () => {
		const zero = [
			{
				id: "zero",
				label: "Zero",
				pattern: "(?=a)",
				isRegex: true,
				caseSensitive: false,
				enabled: true,
				color: "info" as const,
				scope: "match" as const,
				style: "text" as const,
			},
		];
		const res = highlightConsoleLine("aaa", zero, true);
		expect(res.segments.map((s) => s.text).join("")).toBe("aaa");
	});
});

describe("sanitizeConsoleHighlightRule", () => {
	test("rejects empty patterns and fills safe defaults", () => {
		expect(sanitizeConsoleHighlightRule({ id: "x", pattern: "   " })).toBeNull();
		expect(sanitizeConsoleHighlightRule({ id: "custom", pattern: "TODO" })).toEqual({
			id: "custom",
			label: "TODO",
			pattern: "TODO",
			isRegex: false,
			caseSensitive: false,
			enabled: true,
			color: "warning",
			scope: "match",
			style: "both",
		});
	});
});
