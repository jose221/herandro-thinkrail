import { beforeEach, describe, expect, test } from "bun:test";
import { useAppStore } from "../store";
import { applyToolReveal } from "./toolReveal";

function reset(): void {
	useAppStore.setState({
		activeWorkspaceId: "w1",
		layoutIntents: [],
		removedWorkspaceIds: {},
	});
}

describe("tool reveal wiring into the workbench", () => {
	beforeEach(reset);

	test("a host reveal becomes a reveal-tool intent for the panel", () => {
		applyToolReveal(
			{ tool: "git", workspaceId: "w1" },
			{
				activeWorkspaceId: null,
				revealTool: (workspaceId, tool) =>
					useAppStore.getState().requestToolView(workspaceId, tool),
				openFileAt: () => {},
			},
		);
		const intent = useAppStore.getState().layoutIntents.at(-1);
		expect(intent).toMatchObject({ kind: "reveal-tool", workspaceId: "w1", tool: "git" });
	});

	test("a file reveal opens it and still reveals the Files panel", () => {
		const opened: Array<{ path: string; line: number }> = [];
		applyToolReveal(
			{ tool: "files", workspaceId: "w1", file: { path: "src/app.ts", line: 9 } },
			{
				activeWorkspaceId: null,
				revealTool: (workspaceId, tool) =>
					useAppStore.getState().requestToolView(workspaceId, tool),
				openFileAt: (_workspaceId, path, at) => opened.push({ path, line: at.line }),
			},
		);
		expect(opened).toEqual([{ path: "src/app.ts", line: 9 }]);
		const intent = useAppStore.getState().layoutIntents.at(-1);
		expect(intent).toMatchObject({ kind: "reveal-tool", workspaceId: "w1", tool: "files" });
	});
});
