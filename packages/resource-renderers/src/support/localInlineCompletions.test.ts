import { describe, expect, test } from "bun:test";
import { computeLocalInlineCompletion } from "./localInlineCompletions";

describe("computeLocalInlineCompletion", () => {
	test("completes exact trimmed-line prefix from a nearby line", () => {
		const lines = [
			"var firstHotel = hotelResponse?.Hotels?.FirstOrDefault();",
			"var firstRoom = firstHotel?.Rooms?.FirstOrDefault();",
			"var firstHotel",
		];
		expect(computeLocalInlineCompletion(lines, 2, lines[2]?.length ?? 0)).toBe(
			" = hotelResponse?.Hotels?.FirstOrDefault();",
		);
	});

	test("completes repeated member call-chain tail on optional chaining", () => {
		const lines = [
			"var firstHotel = hotelResponse?.Hotels?.FirstOrDefault();",
			"var firstRoom = firstHotel?.Rooms",
		];
		expect(computeLocalInlineCompletion(lines, 1, lines[1]?.length ?? 0)).toBe(
			"?.FirstOrDefault();",
		);
	});

	test("returns null when cursor is not at end of line", () => {
		const lines = ["const value = foo.bar();", "const value ="];
		expect(computeLocalInlineCompletion(lines, 1, 5)).toBeNull();
	});
});
