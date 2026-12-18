import { useAppStore } from "../store";

export function activeChatSessionId(workspaceId: string): string | null {
	const state = useAppStore.getState();
	const tabId = state.activeTabByWorkspace[workspaceId];
	const tab = (state.tabsByWorkspace[workspaceId] ?? []).find(
		(candidate) => candidate.id === tabId,
	);
	if (tab?.kind === "chat") return tab.sessionId;
	if (tab?.kind === "acp-chat") return tab.acpSessionId;
	return null;
}
