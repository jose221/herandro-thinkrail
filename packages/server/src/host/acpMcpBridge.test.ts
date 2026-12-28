import { expect, test } from "bun:test";
import {
	ACP_MCP_ROUTE_PREFIX,
	getOrCreateSessionToken,
	handleAcpMcpRequest,
	listBridgedToolNames,
	setAcpSuggestionsRecorder,
} from "./acpMcpBridge";

test("acpMcpBridge exposes ThinkRail IDE tools and excludes base CLI tools", async () => {
	const names = listBridgedToolNames();
	expect(names).toContain("android_emulator_status");
	expect(names).toContain("browser_status");
	expect(names).toContain("thinkrail_open_file");
	expect(names).not.toContain("bash");
	expect(names).not.toContain("read");
	expect(names).not.toContain("write");
	expect(names).not.toContain("edit");

	const token = getOrCreateSessionToken("acp-test", "ws-test", "/tmp/ws-test");
	const url = `http://127.0.0.1${ACP_MCP_ROUTE_PREFIX}${token}`;

	const initRes = await handleAcpMcpRequest(
		new Request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
		}),
		`${ACP_MCP_ROUTE_PREFIX}${token}`,
	);
	expect(initRes.status).toBe(200);
	const initJson = (await initRes.json()) as {
		result?: { serverInfo?: { name?: string }; instructions?: string };
	};
	expect(initJson.result?.serverInfo?.name).toBe("thinkrail-ide-tools");
	expect(initJson.result?.instructions).toContain("browser_navigate");

	const pingRes = await handleAcpMcpRequest(
		new Request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
		}),
		`${ACP_MCP_ROUTE_PREFIX}${token}`,
	);
	expect(pingRes.status).toBe(200);

	const listRes = await handleAcpMcpRequest(
		new Request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
		}),
		`${ACP_MCP_ROUTE_PREFIX}${token}`,
	);
	expect(listRes.status).toBe(200);
	const listJson = (await listRes.json()) as {
		result?: { tools?: Array<{ name: string }> };
	};
	const toolNames = (listJson.result?.tools ?? []).map((t) => t.name);
	expect(toolNames).toContain("android_emulator_status");
	expect(toolNames).toContain("browser_status");
	expect(toolNames).toContain("browser_cdp_endpoint");
	expect(toolNames).toContain("thinkrail_open_file");
	expect(toolNames).toContain("suggest_next_steps");
	expect(toolNames).not.toContain("bash");

	expect(initJson.result?.instructions).toContain("suggest_next_steps");

	const recorded: Array<{ sessionId: string; suggestions: string[] }> = [];
	setAcpSuggestionsRecorder((sessionId, suggestions) => {
		recorded.push({ sessionId, suggestions });
	});
	try {
		const callRes = await handleAcpMcpRequest(
			new Request(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 4,
					method: "tools/call",
					params: {
						name: "suggest_next_steps",
						arguments: { suggestions: ["Run tests", "Open a PR", "Run tests"] },
					},
				}),
			}),
			`${ACP_MCP_ROUTE_PREFIX}${token}`,
		);
		expect(callRes.status).toBe(200);
		expect(recorded).toEqual([{ sessionId: "acp-test", suggestions: ["Run tests", "Open a PR"] }]);
	} finally {
		setAcpSuggestionsRecorder(null);
	}
});
