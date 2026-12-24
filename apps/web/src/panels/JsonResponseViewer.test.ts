import { describe, expect, test } from "bun:test";
import {
	extractTableData,
	findObjectArrayPaths,
	formatJsonCellPreview,
	tokenizeJsonLine,
	tryParseJson,
} from "./JsonResponseViewer";

describe("JsonResponseViewer helpers", () => {
	test("tryParseJson detects JSON regardless of content-type header", () => {
		const parsed = tryParseJson('{"ok":true,"count":3}');
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.formatted).toBe('{\n  "ok": true,\n  "count": 3\n}');
		}
		expect(tryParseJson("<html>hi</html>").ok).toBe(false);
		expect(tryParseJson("").ok).toBe(false);
	});

	test("tokenizeJsonLine classifies keys, strings, numbers, booleans, null, and punctuation", () => {
		const tokens = tokenizeJsonLine('  "price": 123.45,');
		expect(tokens.map((t) => [t.kind, t.text])).toEqual([
			["plain", "  "],
			["key", '"price"'],
			["punct", ":"],
			["plain", " "],
			["number", "123.45"],
			["punct", ","],
		]);

		const boolNull = tokenizeJsonLine('"active": true, "note": null');
		expect(boolNull.some((t) => t.kind === "boolean" && t.text === "true")).toBe(true);
		expect(boolNull.some((t) => t.kind === "null" && t.text === "null")).toBe(true);
	});

	test("findObjectArrayPaths discovers nested object arrays for table switching", () => {
		const paths = findObjectArrayPaths({
			rate: {
				total: 100,
				breakDowns: [{ title: "Tax", amount: 10 }],
			},
		});
		expect(paths).toHaveLength(1);
		expect(paths[0]?.path).toBe("rate.breakDowns");
		expect(paths[0]?.count).toBe(1);
	});

	test("extractTableData builds object, array, and list views cleanly", () => {
		const arr = extractTableData([
			{ a: 1, b: "x" },
			{ a: 2, c: true },
		]);
		expect(arr?.kind).toBe("array");
		if (arr?.kind === "array") {
			expect(arr.columns).toEqual(["a", "b", "c"]);
			expect(arr.rows).toHaveLength(2);
		}

		const obj = extractTableData({ flag: false, empty: null });
		expect(obj?.kind).toBe("object");
		if (obj?.kind === "object") {
			expect(obj.entries.map((e) => [e.key, e.type])).toEqual([
				["flag", "boolean"],
				["empty", "null"],
			]);
		}

		expect(formatJsonCellPreview([1, 2, 3])).toBe("[3]");
		expect(formatJsonCellPreview({ a: 1, b: 2 })).toBe("{2}");
	});
});
