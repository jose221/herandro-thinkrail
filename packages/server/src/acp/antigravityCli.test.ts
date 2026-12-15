import { expect, test } from "bun:test";
import {
	extractAccountMetadata,
	parseAntigravityLoginStatus,
	parseAntigravityUsage,
	parseClaudeAuthStatus,
} from "./index";

test("parseAntigravityLoginStatus extracts email and plan", () => {
	expect(parseAntigravityLoginStatus("Signed in as user@example.com (Google OAuth).\n")).toEqual({
		authenticated: true,
		accountLabel: "user@example.com",
		accountPlan: "Google OAuth",
	});
	expect(parseAntigravityLoginStatus("Not signed in.\n")).toEqual({ authenticated: false });
});

test("parseAntigravityUsage parses quota rows and strips ANSI spinners", () => {
	const raw = [
		"\r\u001b[2K⠋ Fetching usage...\r\u001b[2KQuota:",
		"Gemini Models          Weekly Limit Remaining     71%   2026-12-19 18:08 EST",
		"Gemini Models          Five Hour Limit Remaining  56%   2026-12-14 11:53 EST",
		"Claude and GPT models  Weekly Limit Remaining     43%   2026-12-17 14:50 EST",
		"Claude and GPT models  Five Hour Limit Remaining  100%  ",
	].join("\n");

	expect(parseAntigravityUsage(raw)).toEqual([
		{
			label: "Gemini Models",
			window: "Weekly Limit Remaining",
			remaining: "71%",
			resetsAt: "2026-12-19 18:08 EST",
		},
		{
			label: "Gemini Models",
			window: "Five Hour Limit Remaining",
			remaining: "56%",
			resetsAt: "2026-12-14 11:53 EST",
		},
		{
			label: "Claude and GPT models",
			window: "Weekly Limit Remaining",
			remaining: "43%",
			resetsAt: "2026-12-17 14:50 EST",
		},
		{
			label: "Claude and GPT models",
			window: "Five Hour Limit Remaining",
			remaining: "100%",
		},
	]);

	const piped =
		"Gemini Models\tWeekly Limit Remaining\t69%\t2026-12-19T23:08:28Z\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t\n";
	expect(parseAntigravityUsage(piped)).toEqual([
		{
			label: "Gemini Models",
			window: "Weekly Limit Remaining",
			remaining: "69%",
			resetsAt: "2026-12-19T23:08:28Z",
		},
		{
			label: "Claude and GPT models",
			window: "Five Hour Limit Remaining",
			remaining: "100%",
		},
	]);
});

test("parseClaudeAuthStatus extracts email and membership plan from claude auth status --json", () => {
	expect(
		parseClaudeAuthStatus(
			JSON.stringify({
				loggedIn: true,
				authMethod: "claude.ai",
				email: "dev@example.com",
				orgName: "Acme",
				subscriptionType: "max",
			}),
		),
	).toEqual({
		authenticated: true,
		accountLabel: "dev@example.com",
		accountPlan: "max",
	});
	expect(parseClaudeAuthStatus(JSON.stringify({ loggedIn: false }))).toEqual({
		authenticated: false,
	});
	expect(parseClaudeAuthStatus("not json")).toBeNull();
});

test("extractAccountMetadata reads standard label, plan, and quotas from ACP _meta payloads", () => {
	expect(
		extractAccountMetadata({
			_meta: {
				account: {
					email: "acp@example.com",
					plan: "Pro",
					quotas: [
						{ label: "Tokens", window: "5h", remaining: "84%", resetsAt: "2026-12-16T00:00:00Z" },
					],
				},
			},
		}),
	).toEqual({
		accountLabel: "acp@example.com",
		accountPlan: "Pro",
		accountQuotas: [
			{ label: "Tokens", window: "5h", remaining: "84%", resetsAt: "2026-12-16T00:00:00Z" },
		],
	});
});
