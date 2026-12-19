import type {
	AcpModelSelection,
	FileExecutableInput,
	FileExecutableRule,
	FileExecutableRun,
} from "@thinkrail/contracts";
import { t } from "@thinkrail/locales/react";
import { fileName } from "@/lib";
import { toast, useAppStore } from "@/store";
import { errorText, getTransport } from "@/transport";
import { executableRunTabKey } from "./runTerminal";
import { supportsFileExecutables, useExecutablesStore } from "./store";

export async function loadExecutables(workspaceId: string): Promise<void> {
	const state = useAppStore.getState();
	if (!supportsFileExecutables(state.protocolVersion)) return;
	try {
		const payload = await getTransport().request("file.executables.state", { workspaceId });
		useExecutablesStore.getState().setState(workspaceId, payload);
	} catch {
		// Workspace switched mid-flight or host not ready.
	}
}

export async function createExecutableRule(
	workspaceId: string,
	input: FileExecutableInput,
): Promise<FileExecutableRule | null> {
	try {
		const res = await getTransport().request("file.executables.rule.create", {
			workspaceId,
			input,
		});
		useExecutablesStore.getState().setRules(workspaceId, res.rules);
		toast.success(t("executables.ruleCreated", { name: res.rule.name }));
		return res.rule;
	} catch (error) {
		toast.error(errorText(error), t("executables.actionFailed"));
		return null;
	}
}

export async function updateExecutableRule(
	workspaceId: string,
	ruleId: string,
	patch: Partial<FileExecutableInput>,
): Promise<FileExecutableRule | null> {
	try {
		const res = await getTransport().request("file.executables.rule.update", {
			workspaceId,
			ruleId,
			patch,
		});
		useExecutablesStore.getState().setRules(workspaceId, res.rules);
		return res.rule;
	} catch (error) {
		toast.error(errorText(error), t("executables.actionFailed"));
		return null;
	}
}

export async function deleteExecutableRule(workspaceId: string, ruleId: string): Promise<boolean> {
	try {
		const res = await getTransport().request("file.executables.rule.delete", {
			workspaceId,
			ruleId,
		});
		useExecutablesStore.getState().setRules(workspaceId, res.rules);
		return true;
	} catch (error) {
		toast.error(errorText(error), t("executables.actionFailed"));
		return false;
	}
}

export async function runExecutableFile(
	workspaceId: string,
	ruleId: string,
	file: string,
	placement?: "default" | "sandbox" | "host",
): Promise<void> {
	try {
		const res = await getTransport().request("file.executables.run", {
			workspaceId,
			ruleId,
			file,
			...(placement ? { placement } : {}),
		});
		useExecutablesStore.getState().selectRun(workspaceId, res.run.id);
		openExecutableRunTerminal(workspaceId, res.run);
		toast.success(t("executables.ruleStarted", { name: res.run.ruleName, file }));
	} catch (error) {
		toast.error(errorText(error), t("executables.actionFailed"));
	}
}

export function openExecutableRunTerminal(workspaceId: string, run: FileExecutableRun): void {
	const tabKey = executableRunTabKey(run.id);
	const state = useAppStore.getState();
	const existing = state.terminalsByWorkspace[workspaceId]?.find((tab) => tab.tabKey === tabKey);
	if (existing) {
		state.setActiveTerminalTab(workspaceId, tabKey);
		return;
	}
	const placementLabel =
		run.placement === "sandbox"
			? t("executables.runs.placement.sandbox")
			: t("executables.runs.placement.host");
	state.addTerminal(
		workspaceId,
		undefined,
		undefined,
		undefined,
		true,
		tabKey,
		false,
		run.placement === "host" ? "host" : undefined,
		`${placementLabel} · ${fileName(run.file)}`,
	);
}

export async function stopExecutableRun(
	workspaceId: string,
	runId?: string,
	stopAll = false,
): Promise<void> {
	try {
		await getTransport().request("file.executables.stop", {
			workspaceId,
			...(runId ? { runId } : {}),
			...(stopAll ? { stopAll: true } : {}),
		});
	} catch (error) {
		toast.error(errorText(error), t("executables.actionFailed"));
	}
}

export interface ExecutablePromptModel {
	acp?: AcpModelSelection;
	model?: string;
	thinking?: string;
	extraParams?: Record<string, unknown>;
}

export async function analyzeExecutablesPrompt(
	workspaceId: string,
	prompt: string,
	selection?: ExecutablePromptModel,
): Promise<void> {
	const res = await getTransport().request("file.executables.analyze.start", {
		workspaceId,
		prompt,
		...(selection?.acp ? { acp: selection.acp } : {}),
		...(selection?.model ? { model: selection.model } : {}),
		...(selection?.thinking ? { thinking: selection.thinking } : {}),
		...(selection?.extraParams ? { extraParams: selection.extraParams } : {}),
	});
	useExecutablesStore.getState().applyEvent({ workspaceId, kind: "job", job: res.job });
}

export async function cancelExecutableAnalysis(workspaceId: string, jobId: string): Promise<void> {
	try {
		await getTransport().request("file.executables.analyze.cancel", { workspaceId, jobId });
	} catch {}
}
