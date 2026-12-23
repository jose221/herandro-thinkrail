import { expect, test } from "bun:test";
import { initialParamValues } from "./RunParamsForm";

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
