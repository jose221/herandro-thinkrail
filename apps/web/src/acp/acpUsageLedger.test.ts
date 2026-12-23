import { expect, test } from "bun:test";
import { recordAcpUsageSnapshotInState, summarizeAcpUsage } from "./acpUsageLedger";

test("tracks positive token deltas per model across 1h and 7d and ignores compaction drops", () => {
	const now = 10 * 24 * 60 * 60 * 1000;
	const hour = 60 * 60 * 1000;
	let state = { events: [], lastBySession: {} } as Parameters<
		typeof recordAcpUsageSnapshotInState
	>[0];

	// Initial baseline does not fabricate a delta
	state = recordAcpUsageSnapshotInState(state, "s1", "agy", "Gemini", 1_000, now - 3 * hour).state;
	// Positive delta 3 hours ago (counts in 7d, not 1h)
	state = recordAcpUsageSnapshotInState(state, "s1", "agy", "Gemini", 4_000, now - 3 * hour).state;
	// Compaction drop resets baseline cleanly (no negative delta)
	state = recordAcpUsageSnapshotInState(
		state,
		"s1",
		"agy",
		"Gemini",
		2_000,
		now - 20 * 60_000,
	).state;
	// Recent delta 10 minutes ago (counts in both 1h and 7d)
	state = recordAcpUsageSnapshotInState(
		state,
		"s1",
		"agy",
		"Gemini",
		5_500,
		now - 10 * 60_000,
	).state;
	// Different model in same client
	state = recordAcpUsageSnapshotInState(
		state,
		"s2",
		"agy",
		"Claude",
		10_000,
		now - 5 * 60_000,
	).state;
	state = recordAcpUsageSnapshotInState(
		state,
		"s2",
		"agy",
		"Claude",
		12_000,
		now - 2 * 60_000,
	).state;

	const summary = summarizeAcpUsage(state.events, "agy", now);
	expect(summary.lastHour).toBe(5_500);
	expect(summary.lastWeek).toBe(8_500);
	expect(summary.byModel).toEqual([
		{ model: "Gemini", hour: 3_500, week: 6_500 },
		{ model: "Claude", hour: 2_000, week: 2_000 },
	]);
});
