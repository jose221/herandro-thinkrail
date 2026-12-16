import { beforeEach, expect, test } from "bun:test";
import type { FileExecutableEvent } from "@thinkrail/contracts";
import { supportsFileExecutables, useExecutablesStore, workspaceExecutablesState } from "./store";

beforeEach(() => {
	useExecutablesStore.setState({ byWorkspace: {} });
});

test("applies run, output coalescing, job and rules updates per workspace", () => {
	const store = useExecutablesStore.getState();
	store.setState("w1", {
		workspaceId: "w1",
		environment: {
			workspaceId: "w1",
			sandboxActive: true,
			sandboxReady: false,
			defaultPlacement: "sandbox",
		},
		rules: [],
		builtinRules: [],
		runs: [],
		outputByRun: {},
		analysisJobs: [],
	});
	const runEvent: FileExecutableEvent = {
		workspaceId: "w1",
		kind: "run",
		run: {
			id: "r1",
			workspaceId: "w1",
			ruleId: "builtin-sh",
			ruleName: "Shell script",
			file: "a.sh",
			command: "bash a.sh",
			cwd: "/w",
			placement: "sandbox",
			status: "starting",
			startedAt: 1,
		},
	};
	store.applyEvent(runEvent);
	store.applyEvent({
		workspaceId: "w1",
		kind: "output",
		runId: "r1",
		output: { id: "o1", runId: "r1", stream: "stdout", text: "hello ", at: 2 },
	});
	store.applyEvent({
		workspaceId: "w1",
		kind: "output",
		runId: "r1",
		output: { id: "o2", runId: "r1", stream: "stdout", text: "world\n", at: 3 },
	});
	store.applyEvent({
		workspaceId: "w1",
		kind: "job",
		job: {
			id: "j1",
			workspaceId: "w1",
			prompt: "run css",
			status: "running",
			createdAt: 1,
			updatedAt: 1,
			createdRules: 0,
			updatedRules: 0,
		},
	});
	const state = workspaceExecutablesState(useExecutablesStore.getState(), "w1");
	expect(state.runs).toHaveLength(1);
	expect(state.selectedRunId).toBe("r1");
	expect(state.outputByRun.r1?.map((entry) => entry.text)).toEqual(["hello world\n"]);
	expect(state.analysisJobs[0]?.status).toBe("running");
	expect(workspaceExecutablesState(useExecutablesStore.getState(), "missing").rules).toEqual([]);
});

test("protocol support requires v157", () => {
	expect(supportsFileExecutables(null)).toBe(false);
	expect(supportsFileExecutables(156)).toBe(false);
	expect(supportsFileExecutables(157)).toBe(true);
});
