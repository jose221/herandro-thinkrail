import { describe, expect, test } from "bun:test";
import type { AcpSessionSnapshot, AcpToolCallSummary } from "@thinkrail/contracts";
import { deriveAcpComposerSuggestions, isAcpSuggestNextStepsTool } from "./acpSuggestions";

const emptyQueue = { steering: [], followUp: [] };

function makeSnapshot(overrides: Partial<AcpSessionSnapshot> = {}): AcpSessionSnapshot {
	return {
		summary: {
			id: "acp-1",
			workspaceId: "ws-1",
			clientId: "client-1",
			clientName: "Agent",
			title: "Test",
			state: "idle",
			resumable: true,
			createdAt: 1,
			updatedAt: 2,
		},
		messages: [
			{ id: "u1", role: "user", text: "Fix it", createdAt: 1 },
			{ id: "a1", role: "assistant", text: "Done.", createdAt: 2 },
		],
		toolCalls: [
			{
				id: "t1",
				title: "suggest_next_steps",
				kind: "think",
				toolName: "suggest_next_steps",
				status: "completed",
				afterMessageId: "u1",
				suggestions: ["Run tests", "Open a PR"],
			},
		],
		plan: [],
		modes: [],
		currentMode: null,
		usage: null,
		configOptions: [],
		availableCommands: [],
		permission: null,
		interaction: null,
		...overrides,
	};
}

describe("isAcpSuggestNextStepsTool", () => {
	test("recognizes plain and namespaced suggest_next_steps tools dynamically", () => {
		const base: AcpToolCallSummary = {
			id: "t",
			title: "suggest_next_steps",
			kind: "think",
			status: "completed",
		};
		expect(isAcpSuggestNextStepsTool(base)).toBe(true);
		expect(
			isAcpSuggestNextStepsTool({ ...base, title: "mcp__thinkrail__suggest_next_steps" }),
		).toBe(true);
		expect(isAcpSuggestNextStepsTool({ ...base, title: "thinkrail/suggest_next_steps" })).toBe(
			true,
		);
		expect(
			isAcpSuggestNextStepsTool({
				...base,
				title: "Tool",
				toolName: "thinkrail.suggest_next_steps",
			}),
		).toBe(true);
		expect(isAcpSuggestNextStepsTool({ ...base, title: "read_file" })).toBe(false);
		expect(isAcpSuggestNextStepsTool({ ...base, title: "Explain suggest_next_steps usage" })).toBe(
			false,
		);
	});
});

describe("deriveAcpComposerSuggestions", () => {
	test("returns suggestions when the current idle turn ends with suggest_next_steps", () => {
		expect(deriveAcpComposerSuggestions(makeSnapshot(), emptyQueue)).toEqual([
			"Run tests",
			"Open a PR",
		]);
	});

	test("handles namespaced MCP tool calls without hardcoded agent names", () => {
		const snapshot = makeSnapshot({
			toolCalls: [
				{
					id: "t1",
					title: "mcp__custom-server__suggest_next_steps",
					kind: "other",
					status: "completed",
					afterMessageId: "u1",
					suggestions: ["Check logs"],
				},
			],
		});
		expect(deriveAcpComposerSuggestions(snapshot, emptyQueue)).toEqual(["Check logs"]);
	});

	test("hides suggestions while running, blocked, or with queued messages", () => {
		const running = makeSnapshot({
			summary: { ...makeSnapshot().summary, state: "running" },
		});
		expect(deriveAcpComposerSuggestions(running, emptyQueue)).toEqual([]);
		expect(
			deriveAcpComposerSuggestions(makeSnapshot(), {
				steering: [{ id: "q", text: "x", images: [] }],
				followUp: [],
			}),
		).toEqual([]);
		expect(
			deriveAcpComposerSuggestions(
				makeSnapshot({
					permission: { requestId: "p1", toolCallId: "t1", title: "Allow?", options: [] },
				}),
				emptyQueue,
			),
		).toEqual([]);
	});

	test("hides stale suggestions once a new user message or another tool call follows", () => {
		const newUserTurn = makeSnapshot({
			messages: [
				{ id: "u1", role: "user", text: "First", createdAt: 1 },
				{ id: "a1", role: "assistant", text: "Done", createdAt: 2 },
				{ id: "u2", role: "user", text: "Second", createdAt: 3 },
				{ id: "a2", role: "assistant", text: "Again", createdAt: 4 },
			],
		});
		expect(deriveAcpComposerSuggestions(newUserTurn, emptyQueue)).toEqual([]);

		const laterTool = makeSnapshot({
			toolCalls: [
				...makeSnapshot().toolCalls,
				{
					id: "t2",
					title: "read_file",
					kind: "read",
					status: "completed",
					afterMessageId: "a1",
				},
			],
		});
		expect(deriveAcpComposerSuggestions(laterTool, emptyQueue)).toEqual([]);
	});
});
