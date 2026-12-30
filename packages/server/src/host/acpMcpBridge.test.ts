import { expect, test } from "bun:test";
import {
	ACP_MCP_ROUTE_PREFIX,
	buildAcpMcpServers,
	getOrCreateSessionToken,
	handleAcpMcpRequest,
	listBridgedToolNames,
	setAcpSkillsResolver,
	setAcpSuggestionsRecorder,
	setAcpTitleHandler,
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
	expect(toolNames).toContain("set_title");
	expect(toolNames).toContain("skill_search");
	expect(toolNames).not.toContain("bash");

	expect(initJson.result?.instructions).toContain("suggest_next_steps");
	expect(initJson.result?.instructions).toContain("set_title");
	expect(initJson.result?.instructions).toContain("skill_search");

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

test("acpMcpBridge delegates set_title and skill_search and forwards host MCP servers", async () => {
	const token = getOrCreateSessionToken("acp-2", "ws-2", "/tmp/ws-2");
	const url = `http://127.0.0.1${ACP_MCP_ROUTE_PREFIX}${token}`;
	const titleCalls: Array<{ sessionId: string; workspaceId: string; params: unknown }> = [];

	setAcpTitleHandler(async (sessionId, workspaceId, params) => {
		titleCalls.push({ sessionId, workspaceId, params });
		return 'Chat title set to "Fix PDF export".\nWorkspace renamed to "PDF export" (branch fix-pdf-export).';
	});
	setAcpSkillsResolver(async () => [
		{
			name: "pdf",
			description: "Create, merge, split and read PDF documents",
			filePath: "/skills/pdf/SKILL.md",
		},
		{
			name: "frontend-design",
			description: "Design web interfaces",
			filePath: "/skills/frontend-design/SKILL.md",
		},
	]);
	try {
		const titleRes = await handleAcpMcpRequest(
			new Request(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 10,
					method: "tools/call",
					params: {
						name: "set_title",
						arguments: {
							chat_title: "Fix PDF export",
							workspace_name: "PDF export",
							branch: "fix-pdf-export",
						},
					},
				}),
			}),
			`${ACP_MCP_ROUTE_PREFIX}${token}`,
		);
		expect(titleRes.status).toBe(200);
		expect(titleCalls).toEqual([
			{
				sessionId: "acp-2",
				workspaceId: "ws-2",
				params: {
					chat_title: "Fix PDF export",
					workspace_name: "PDF export",
					branch: "fix-pdf-export",
				},
			},
		]);

		const skillRes = await handleAcpMcpRequest(
			new Request(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 11,
					method: "tools/call",
					params: { name: "skill_search", arguments: { query: "pdf" } },
				}),
			}),
			`${ACP_MCP_ROUTE_PREFIX}${token}`,
		);
		expect(skillRes.status).toBe(200);
		const skillJson = (await skillRes.json()) as {
			result?: { content?: Array<{ text?: string }> };
		};
		expect(skillJson.result?.content?.[0]?.text).toContain("/skills/pdf/SKILL.md");
	} finally {
		setAcpTitleHandler(null);
		setAcpSkillsResolver(null);
	}

	const servers = buildAcpMcpServers(
		{ type: "http", name: "thinkrail", url: "http://127.0.0.1:9/api/acp-mcp/t", headers: [] },
		[
			{ name: "thinkrail", config: { command: "dup" } },
			{ name: "disabled-srv", config: { command: "x", enabled: false } },
			{ name: "hidden-srv", config: { command: "x", exposure: "hidden" } },
			{ name: "lsp", config: { command: "npx", args: ["-y", "lsp-mcp"], env: { MODE: "1" } } },
			{
				name: "remote",
				config: { url: "https://mcp.example.com", headers: { Authorization: "Bearer tok" } },
			},
		],
	);
	expect(servers).toEqual([
		{ type: "http", name: "thinkrail", url: "http://127.0.0.1:9/api/acp-mcp/t", headers: [] },
		{
			type: "stdio",
			name: "lsp",
			command: "npx",
			args: ["-y", "lsp-mcp"],
			env: [{ name: "MODE", value: "1" }],
		},
		{
			type: "http",
			name: "remote",
			url: "https://mcp.example.com",
			headers: [{ name: "Authorization", value: "Bearer tok" }],
		},
	]);
});
