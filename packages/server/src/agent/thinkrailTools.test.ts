import { afterEach, describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Executable = { execute: (...args: unknown[]) => Promise<unknown> };

import {
	openThinkrailFile,
	openThinkrailTool,
	summarizeUsage,
	thinkrailToolsExtension,
} from "./thinkrailTools";
import { setToolRevealPublisher } from "./toolReveal";

const pushes: unknown[] = [];

function fakeExtension(): { pi: ExtensionAPI; tools: Map<string, Executable> } {
	const tools = new Map<string, Executable>();
	const pi = {
		registerTool: (tool: { name: string; execute: Executable["execute"] }) =>
			tools.set(tool.name, tool),
	} as unknown as ExtensionAPI;
	return { pi, tools };
}

afterEach(() => {
	pushes.length = 0;
	setToolRevealPublisher(null);
});

describe("thinkrail tools", () => {
	test("registers the panel, file and usage tools", () => {
		const { pi, tools } = fakeExtension();
		thinkrailToolsExtension(pi);
		expect([...tools.keys()]).toEqual([
			"thinkrail_open_tool",
			"thinkrail_open_file",
			"thinkrail_usage",
		]);
	});

	test("openThinkrailTool publishes a reveal for the panel", () => {
		setToolRevealPublisher((push) => pushes.push(push));
		openThinkrailTool("w1", "git");
		expect(pushes).toEqual([{ tool: "git", workspaceId: "w1" }]);
	});

	test("openThinkrailFile publishes a files reveal with the position", () => {
		setToolRevealPublisher((push) => pushes.push(push));
		openThinkrailFile("w1", { path: "src/app.ts", line: 42, column: 7 });
		expect(pushes).toEqual([
			{
				tool: "files",
				workspaceId: "w1",
				file: { path: "src/app.ts", line: 42, column: 7 },
			},
		]);
	});

	test("summarizes usage entries and assistant message usage", () => {
		const totals = summarizeUsage([
			{
				type: "usage",
				usage: {
					input: 100,
					output: 50,
					cacheRead: 20,
					cacheWrite: 5,
					totalTokens: 175,
					cost: { total: 0.25 },
				},
			},
			{
				type: "message",
				message: {
					role: "assistant",
					usage: {
						input: 10,
						output: 2,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 12,
						cost: { total: 0.05 },
					},
				},
			},
			{ type: "message", message: { role: "user" } },
		]);
		expect(totals).toEqual({
			input: 110,
			output: 52,
			cacheRead: 20,
			cacheWrite: 5,
			totalTokens: 187,
			cost: 0.3,
			reports: 2,
		});
	});
});
