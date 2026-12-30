import { LAYOUT_TOOL_IDS, type ToolRevealPush } from "@thinkrail/contracts";

export interface ToolRevealDeps {
	revealTool(workspaceId: string, tool: ToolRevealPush["tool"]): void;
	openFileAt(workspaceId: string, path: string, at: { line: number; column?: number }): void;
	openReport?(workspaceId: string, reportId: string): void;
	openPresentation?(workspaceId: string, presentationId: string): void;
	activeWorkspaceId: string | null;
}

export function applyToolReveal(push: ToolRevealPush | undefined, deps: ToolRevealDeps): boolean {
	if (!push || !LAYOUT_TOOL_IDS.includes(push.tool)) return false;
	const workspaceId = push.workspaceId ?? deps.activeWorkspaceId;
	if (!workspaceId) return false;
	if (push.file) {
		deps.openFileAt(workspaceId, push.file.path, {
			line: push.file.line ?? 1,
			...(push.file.column !== undefined ? { column: push.file.column } : {}),
		});
	}
	if (push.reportId) {
		deps.openReport?.(workspaceId, push.reportId);
	}
	if (push.presentationId) {
		deps.openPresentation?.(workspaceId, push.presentationId);
	}
	deps.revealTool(workspaceId, push.tool);
	return true;
}
