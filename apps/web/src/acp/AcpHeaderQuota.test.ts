import { expect, test } from "bun:test";
import type { AcpAccountQuota } from "@thinkrail/contracts";
import { quotaBar, quotaWindowBadge, selectHeaderQuotas } from "./AcpHeaderQuota";

const antigravityQuotas: AcpAccountQuota[] = [
	{
		label: "Gemini Models",
		window: "Weekly Limit Remaining",
		remaining: "71%",
		resetsAt: "2026-12-19T23:08:00Z",
	},
	{
		label: "Gemini Models",
		window: "Five Hour Limit Remaining",
		remaining: "56%",
		resetsAt: "2026-12-14T16:53:00Z",
	},
	{
		label: "Claude and GPT models",
		window: "Weekly Limit Remaining",
		remaining: "43%",
	},
	{
		label: "Claude and GPT models",
		window: "Five Hour Limit Remaining",
		remaining: "100%",
	},
];

test("selectHeaderQuotas prefers the matching model family and orders 5h before 7d", () => {
	const claude = selectHeaderQuotas(antigravityQuotas, "Claude 4.5 Sonnet");
	expect(claude.map((item) => [item.label, quotaWindowBadge(item.window), item.remaining])).toEqual(
		[
			["Claude and GPT models", "5h", "100%"],
			["Claude and GPT models", "7d", "43%"],
		],
	);

	const gemini = selectHeaderQuotas(antigravityQuotas, "gemini-helium-medium");
	expect(gemini.map((item) => [item.label, quotaWindowBadge(item.window), item.remaining])).toEqual(
		[
			["Gemini Models", "5h", "56%"],
			["Gemini Models", "7d", "71%"],
		],
	);
});

test("selectHeaderQuotas falls back to the first group when no model matches", () => {
	const fallback = selectHeaderQuotas(antigravityQuotas, "local-model");
	expect(fallback.map((item) => item.label)).toEqual(["Gemini Models", "Gemini Models"]);
	expect(quotaBar(56)).toBe("▰▰▰▱▱");
	expect(quotaBar(100)).toBe("▰▰▰▰▰");
});
