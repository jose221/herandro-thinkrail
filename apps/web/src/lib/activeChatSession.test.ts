import { expect, test } from "bun:test";
import { useAppStore } from "../store";
import { activeChatSessionId } from "./activeChatSession";

test("activeChatSessionId resolves Pi and ACP chat tabs", () => {
	const previousTabs = useAppStore.getState().tabsByWorkspace;
	const previousActive = useAppStore.getState().activeTabByWorkspace;
	try {
		useAppStore.setState({
			tabsByWorkspace: {
				w1: [
					{ kind: "chat", id: "pi-tab", workspaceId: "w1", name: "Pi", sessionId: "pi-1" },
					{
						kind: "acp-chat",
						id: "acp-tab",
						workspaceId: "w1",
						name: "Agent",
						acpSessionId: "acp_1",
					},
				],
			},
			activeTabByWorkspace: { w1: "pi-tab" },
		});
		expect(activeChatSessionId("w1")).toBe("pi-1");
		useAppStore.setState({ activeTabByWorkspace: { w1: "acp-tab" } });
		expect(activeChatSessionId("w1")).toBe("acp_1");
	} finally {
		useAppStore.setState({
			tabsByWorkspace: previousTabs,
			activeTabByWorkspace: previousActive,
		});
	}
});
