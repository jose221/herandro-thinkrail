import { getProjects } from "../projects";
import type { SandboxTarget } from "../sandbox";
import { getWorkspace } from "../workspaces";

/** Resolve the sandbox target for a workspace; the host is the only composer. */
export function sandboxTargetForWorkspace(workspaceId: string): SandboxTarget | null {
	try {
		const workspace = getWorkspace(workspaceId);
		const project = getProjects().find((entry) => entry.id === workspace.projectId);
		if (!project) return null;
		const kind: SandboxTarget["kind"] =
			workspace.kind === "default"
				? "default"
				: workspace.kind === "external"
					? "external"
					: workspace.kind === "chat"
						? "chat"
						: "managed";
		return {
			workspaceId,
			projectId: project.id,
			projectName: project.name,
			worktreePath: workspace.worktreePath,
			projectPath: project.path,
			kind,
		};
	} catch {
		return null;
	}
}
