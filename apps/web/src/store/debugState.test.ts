import { beforeEach, expect, test } from "bun:test";
import type { DebugEvent } from "@thinkrail/contracts";
import { useAppStore } from "./appStore";

const state = useAppStore.getState;

beforeEach(() => {
	useAppStore.setState({ debugByWorkspace: {} });
});

test("applyDebugEvent updates configs and resets a stale selected config", () => {
	state().setWorkspaceDebugState("w1", {
		configs: [{ id: "keep", name: "Keep", type: "shell", request: "launch", command: "echo keep" }],
		configPath: ".thinkrail/debug.json",
		adapters: [],
		activeSession: null,
		breakpoints: [],
		output: [],
	});
	state().setSelectedDebugConfig("w1", "keep");

	const event: DebugEvent = {
		workspaceId: "w1",
		sessionId: "",
		kind: "configs",
		configs: [
			{ id: "other", name: "Other", type: "shell", request: "launch", command: "echo other" },
		],
		configPath: ".thinkrail/debug.json",
	};
	state().applyDebugEvent(event);

	const debug = state().debugByWorkspace.w1;
	expect(debug?.configs.map((c) => c.id)).toEqual(["other"]);
	expect(debug?.selectedConfigId).toBe("__auto__");
});

test("setWorkspaceDebugState keeps the latest environment info", () => {
	state().setWorkspaceDebugState("w1", {
		configs: [],
		configPath: ".thinkrail/debug.json",
		adapters: [],
		environment: {
			kind: "sandbox",
			sandboxMode: "project",
			container: "tr-sandbox-1",
			runSupported: true,
			debugSupported: true,
		},
		activeSession: null,
		breakpoints: [],
		output: [],
	});
	expect(state().debugByWorkspace.w1?.environment).toMatchObject({
		kind: "sandbox",
		container: "tr-sandbox-1",
	});
});
