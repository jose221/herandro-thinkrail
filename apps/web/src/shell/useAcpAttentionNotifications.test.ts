import { describe, expect, test } from "bun:test";
import type { AcpSessionSnapshot, AcpSessionSummary } from "@thinkrail/contracts";
import { type AcpObservedSession, diffAcpAttention } from "./useAcpAttentionNotifications";

function summary(overrides: Partial<AcpSessionSummary> = {}): AcpSessionSummary {
	return {
		id: "acp-1",
		workspaceId: "ws-1",
		clientId: "client-1",
		clientName: "Agent",
		title: "My ACP Chat",
		state: "idle",
		resumable: true,
		createdAt: 1,
		updatedAt: 10,
		...overrides,
	};
}

function snapshot(
	sum: AcpSessionSummary,
	overrides: Partial<AcpSessionSnapshot> = {},
): AcpSessionSnapshot {
	return {
		summary: sum,
		messages: [],
		toolCalls: [],
		permission: null,
		interaction: null,
		plan: [],
		modes: [],
		currentMode: null,
		configOptions: [],
		availableCommands: [],
		usage: null,
		...overrides,
	};
}

describe("diffAcpAttention", () => {
	test("primes silently on newly seen sessions", () => {
		const s = summary({ state: "needs-input" });
		const diff = diffAcpAttention(new Map(), [
			{ summary: s, snapshot: snapshot(s), worktreeName: "My ACP Chat" },
		]);
		expect(diff.events).toEqual([]);
		expect(diff.observed.get("acp-1")).toEqual({ state: "needs-input", hasPendingInput: true });
	});

	test("emits completed when transitioning from running to idle", () => {
		const prev = new Map<string, AcpObservedSession>([
			["acp-1", { state: "running", hasPendingInput: false }],
		]);
		const s = summary({ state: "idle", updatedAt: 42 });
		const diff = diffAcpAttention(prev, [
			{ summary: s, snapshot: snapshot(s), worktreeName: "My ACP Chat" },
		]);
		expect(diff.completed.has("acp-1")).toBe(true);
		expect(diff.events).toEqual([
			{
				sessionId: "acp-1",
				workspaceId: "ws-1",
				worktreeName: "My ACP Chat",
				reason: {
					kind: "completed",
					completion: { completionId: "acp-1:42", outcome: "succeeded" },
				},
			},
		]);
	});

	test("emits failed when transitioning from running to failed", () => {
		const prev = new Map<string, AcpObservedSession>([
			["acp-1", { state: "running", hasPendingInput: false }],
		]);
		const s = summary({ state: "failed", updatedAt: 99 });
		const diff = diffAcpAttention(prev, [
			{ summary: s, snapshot: snapshot(s), worktreeName: "My ACP Chat" },
		]);
		expect(diff.events[0]?.reason).toEqual({
			kind: "completed",
			completion: { completionId: "acp-1:99", outcome: "failed", failure: "error" },
		});
	});

	test("emits needs-input when permission prompt appears", () => {
		const prev = new Map<string, AcpObservedSession>([
			["acp-1", { state: "running", hasPendingInput: false }],
		]);
		const s = summary({ state: "running" });
		const diff = diffAcpAttention(prev, [
			{
				summary: s,
				snapshot: snapshot(s, {
					permission: {
						requestId: "req-1",
						toolCallId: "tc-1",
						title: "Run command",
						options: [],
					},
				}),
				worktreeName: "My ACP Chat",
			},
		]);
		expect(diff.events).toEqual([
			{
				sessionId: "acp-1",
				workspaceId: "ws-1",
				worktreeName: "My ACP Chat",
				reason: { kind: "needs-input" },
			},
		]);
	});
});
