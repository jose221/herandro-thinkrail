import { expect, test } from "bun:test";
import { isRunParamVisible } from "@thinkrail/contracts";
import {
	initialParamValues,
	parseMultiValue,
	parsePairsValue,
	serializePairsValue,
} from "./RunParamsForm";

test("initialParamValues handles explicit defaults, null defaults, and booleans", () => {
	expect(
		initialParamValues({
			title: "Options",
			fields: [
				{ key: "ENV", title: "Env", type: "select", defaultValue: "staging" },
				{ key: "NOTE", title: "Note", type: "text", defaultValue: null },
				{ key: "DRY_RUN", title: "Dry run", type: "boolean" },
				{ key: "COUNT", title: "Count", type: "number" },
			],
		}),
	).toEqual({
		ENV: "staging",
		NOTE: null,
		DRY_RUN: false,
		COUNT: null,
	});
});

test("isRunParamVisible evaluates equals, in, notEquals, and multiselect membership", () => {
	const fields = [
		{ key: "MODE", type: "select" as const },
		{ key: "PRODUCTS", type: "multiselect" as const, separator: "," },
	];
	expect(
		isRunParamVisible({ visibleWhen: { field: "MODE", equals: "all" } }, { MODE: "all" }, fields),
	).toBe(true);
	expect(
		isRunParamVisible(
			{ visibleWhen: { field: "MODE", equals: "all" } },
			{ MODE: "single" },
			fields,
		),
	).toBe(false);
	expect(
		isRunParamVisible(
			{ visibleWhen: { field: "PRODUCTS", in: ["flights", "hotels"] } },
			{ PRODUCTS: "packages,hotels" },
			fields,
		),
	).toBe(true);
	expect(
		isRunParamVisible(
			{ visibleWhen: { field: "PRODUCTS", notEquals: "packages" } },
			{ PRODUCTS: "packages,hotels" },
			fields,
		),
	).toBe(false);
});

test("parseMultiValue and pairs serialization handle json and delimited formats", () => {
	expect(parseMultiValue("BOG, MDE, CUN", ",")).toEqual(["BOG", "MDE", "CUN"]);
	const pairs = [
		{ from: "BOG", to: "MDE" },
		{ from: "MDE", to: "DK" },
		{ from: "CUN", to: "MEX" },
	];
	const json = serializePairsValue(pairs);
	expect(parsePairsValue(json)).toEqual(pairs);
	const delimited = serializePairsValue(pairs, {
		outputFormat: "delimited",
		pairSeparator: "->",
		itemSeparator: ";",
	});
	expect(delimited).toBe("BOG->MDE;MDE->DK;CUN->MEX");
	expect(
		parsePairsValue(delimited, {
			outputFormat: "delimited",
			pairSeparator: "->",
			itemSeparator: ";",
		}),
	).toEqual(pairs);
});
