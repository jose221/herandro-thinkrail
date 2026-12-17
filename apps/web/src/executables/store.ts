import {
	FILE_EXECUTABLES_PROTOCOL_VERSION,
	type FileExecutableEnvironment,
	type FileExecutableEvent,
	type FileExecutableOutputEntry,
	type FileExecutablePromptJob,
	type FileExecutableRule,
	type FileExecutableRun,
	type FileExecutionContext,
} from "@thinkrail/contracts";
import { create } from "zustand";

export interface WorkspaceExecutablesState {
	loaded: boolean;
	environment: FileExecutableEnvironment | null;
	rules: FileExecutableRule[];
	builtinRules: FileExecutableRule[];
	runs: FileExecutableRun[];
	outputByRun: Record<string, FileExecutableOutputEntry[]>;
	analysisJobs: FileExecutablePromptJob[];
	selectedRunId: string | null;
}

const EMPTY_STATE: WorkspaceExecutablesState = {
	loaded: false,
	environment: null,
	rules: [],
	builtinRules: [],
	runs: [],
	outputByRun: {},
	analysisJobs: [],
	selectedRunId: null,
};

export function supportsFileExecutables(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= FILE_EXECUTABLES_PROTOCOL_VERSION;
}

interface ExecutablesStore {
	byWorkspace: Record<string, WorkspaceExecutablesState>;
	setState: (workspaceId: string, payload: FileExecutionContext) => void;
	setRules: (workspaceId: string, rules: FileExecutableRule[]) => void;
	applyEvent: (event: FileExecutableEvent) => void;
	selectRun: (workspaceId: string, runId: string | null) => void;
	forgetWorkspace: (workspaceId: string) => void;
}

export const useExecutablesStore = create<ExecutablesStore>((set) => ({
	byWorkspace: {},
	setState: (workspaceId, payload) =>
		set((s) => {
			const prev = s.byWorkspace[workspaceId] ?? EMPTY_STATE;
			const selectedValid =
				prev.selectedRunId !== null && payload.runs.some((run) => run.id === prev.selectedRunId);
			return {
				byWorkspace: {
					...s.byWorkspace,
					[workspaceId]: {
						loaded: true,
						environment: payload.environment,
						rules: payload.rules,
						builtinRules: payload.builtinRules,
						runs: payload.runs,
						outputByRun: payload.outputByRun,
						analysisJobs: payload.analysisJobs,
						selectedRunId: selectedValid
							? prev.selectedRunId
							: (payload.runs[payload.runs.length - 1]?.id ?? null),
					},
				},
			};
		}),
	setRules: (workspaceId, rules) =>
		set((s) => {
			const prev = s.byWorkspace[workspaceId] ?? EMPTY_STATE;
			return {
				byWorkspace: { ...s.byWorkspace, [workspaceId]: { ...prev, rules } },
			};
		}),
	applyEvent: (event) =>
		set((s) => {
			const prev = s.byWorkspace[event.workspaceId] ?? EMPTY_STATE;
			let next = prev;
			if (event.kind === "run") {
				const exists = prev.runs.some((run) => run.id === event.run.id);
				const runs = exists
					? prev.runs.map((run) => (run.id === event.run.id ? event.run : run))
					: [...prev.runs, event.run].slice(-30);
				next = {
					...next,
					runs,
					selectedRunId: prev.selectedRunId ?? event.run.id,
				};
			} else if (event.kind === "output") {
				const current = prev.outputByRun[event.runId] ?? [];
				const last = current[current.length - 1];
				if (last?.id === event.output.id) {
					return { byWorkspace: { ...s.byWorkspace, [event.workspaceId]: prev } };
				}
				let combined: FileExecutableOutputEntry[];
				if (
					last &&
					last.stream === event.output.stream &&
					last.text.length + event.output.text.length < 16_000
				) {
					combined = [
						...current.slice(0, -1),
						{
							...last,
							id: event.output.id,
							text: last.text + event.output.text,
							at: event.output.at,
						},
					];
				} else {
					combined = [...current, event.output];
				}
				next = {
					...next,
					outputByRun: {
						...prev.outputByRun,
						[event.runId]: combined.length > 1_000 ? combined.slice(-1_000) : combined,
					},
				};
			} else if (event.kind === "job") {
				const exists = prev.analysisJobs.some((job) => job.id === event.job.id);
				const analysisJobs = exists
					? prev.analysisJobs.map((job) => (job.id === event.job.id ? event.job : job))
					: [...prev.analysisJobs, event.job].slice(-20);
				next = { ...next, analysisJobs };
			}
			return {
				byWorkspace: { ...s.byWorkspace, [event.workspaceId]: next },
			};
		}),
	selectRun: (workspaceId, runId) =>
		set((s) => {
			const prev = s.byWorkspace[workspaceId] ?? EMPTY_STATE;
			return {
				byWorkspace: { ...s.byWorkspace, [workspaceId]: { ...prev, selectedRunId: runId } },
			};
		}),
	forgetWorkspace: (workspaceId) =>
		set((s) => {
			const { [workspaceId]: _removed, ...rest } = s.byWorkspace;
			return { byWorkspace: rest };
		}),
}));

export function workspaceExecutablesState(
	state: { byWorkspace: Record<string, WorkspaceExecutablesState> },
	workspaceId: string,
): WorkspaceExecutablesState {
	return state.byWorkspace[workspaceId] ?? EMPTY_STATE;
}

export { EMPTY_STATE as EMPTY_EXECUTABLES_STATE };
