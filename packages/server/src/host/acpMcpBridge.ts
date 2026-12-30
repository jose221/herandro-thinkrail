import { randomBytes } from "node:crypto";
import type {
	ExtensionAPI,
	ExtensionToolContext,
	McpServerConfig,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { AcpMcpHttpServer, AcpMcpServerConfig } from "../acp";
import { createWebUiContext, HOST_INLINE_FACTORIES, type SetTitleParams } from "../agent";
import { builtinServerExtensions } from "../extensions";
import { logger } from "../log";

const log = logger("acp-mcp");

export const ACP_MCP_INSTRUCTIONS = [
	"ThinkRail IDE tools are bound to the workspace the user is looking at.",
	"Naming (set_title): on the first turn with a concrete task, call set_title once with chat_title, workspace_name, and branch (a short English kebab-case slug, e.g. 'fix-auth-redirect') together before other tool calls so ThinkRail names the conversation, workspace, and git branch. Write chat_title and workspace_name in the user's language. Skip only for greetings or messages with no concrete task yet.",
	"Skills (skill_search): call skill_search with task keywords to discover installed ThinkRail, user, and project skills, then read a matching skill's SKILL.md file before following it.",
	"For any browser work — opening a web app, checking a UI, taking a screenshot, reading console logs/network requests, clicking/testing a page or running browser automation — use ThinkRail's integrated browser tools (browser_navigate, browser_open_tab, browser_screenshot, browser_click, browser_type, browser_console_logs, browser_network_requests, browser_cdp_endpoint, ...) instead of launching Playwright, Puppeteer, Chrome or another host browser. The integrated browser is visible in the user's Browser panel and uses a sandbox Chromium sidecar when the workspace is sandboxed.",
	"browser_cdp_endpoint returns a loopback CDP HTTP endpoint for Playwright/Puppeteer connectOverCDP so project automation can reuse the same browser; in sandboxed commands/executables THINKRAIL_BROWSER_CDP_URL and PLAYWRIGHT_MCP_CDP_ENDPOINT are injected automatically.",
	"For any database work (PostgreSQL, MySQL, SQL Server, SQLite, Redis) — inspecting schemas, checking foreign keys, running paginated queries, analyzing performance with EXPLAIN, reading console output/errors, or creating/reusing localhost, direct, or SSH-bridge connections — use ThinkRail's shared global db_* tools (db_list_connections, db_create_connection, db_test_connection, db_inspect_schema, db_query, db_explain, db_history, db_console_output, db_disconnect, db_open_panel). Reuse existing global connections and SSH aliases (ssh_list_hosts) instead of spawning duplicate connections or CLI clients.",
	"For Markdown reports, PowerPoint-style slide presentations, and visual captures/annotations (browser, Android emulator, HTTP request cards, crop, highlight, arrows, freehand markup, redaction/pixelation), use ThinkRail's studio tools (report_*, presentation_*, media_*) so deliverables appear directly in the user's Reports and Presentations panels, open as tabs, and export cleanly to PDF or .pptx.",
	"When your turn's work is finished and helpful follow-ups apply, call suggest_next_steps with 2–4 short actionable next messages right before writing your final plain-text answer.",
].join("\n");

const BRIDGED_BUILTIN_EXTENSIONS = new Set(["next-steps"]);

export interface AcpSkillEntry {
	name: string;
	description: string;
	filePath: string;
}

type AcpTitleHandler = (
	sessionId: string,
	workspaceId: string,
	params: SetTitleParams,
) => Promise<string>;
type AcpSkillsResolver = (workspaceId: string, cwd: string) => Promise<readonly AcpSkillEntry[]>;

let suggestionsRecorder: ((sessionId: string, suggestions: string[]) => void) | null = null;
let titleHandler: AcpTitleHandler | null = null;
let skillsResolver: AcpSkillsResolver | null = null;

export function setAcpSuggestionsRecorder(
	recorder: ((sessionId: string, suggestions: string[]) => void) | null,
): void {
	suggestionsRecorder = recorder;
}

export function setAcpTitleHandler(handler: AcpTitleHandler | null): void {
	titleHandler = handler;
}

export function setAcpSkillsResolver(resolver: AcpSkillsResolver | null): void {
	skillsResolver = resolver;
}

export function buildAcpMcpServers(
	thinkrailBridge: AcpMcpHttpServer,
	hostServers: readonly { name: string; config: McpServerConfig }[],
): AcpMcpServerConfig[] {
	const result: AcpMcpServerConfig[] = [thinkrailBridge];
	const seen = new Set<string>([thinkrailBridge.name]);
	for (const { name, config } of hostServers) {
		if (!name || seen.has(name)) continue;
		if (config.enabled === false || config.exposure === "hidden") continue;
		if ("command" in config && typeof config.command === "string" && config.command.trim()) {
			const env = config.env
				? Object.entries(config.env).map(([k, v]) => ({ name: k, value: v }))
				: [];
			result.push({
				type: "stdio",
				name,
				command: config.command,
				args: Array.isArray(config.args) ? [...config.args] : [],
				env,
			});
			seen.add(name);
			continue;
		}
		if ("url" in config && typeof config.url === "string" && config.url.trim()) {
			const headers = config.headers
				? Object.entries(config.headers).map(([k, v]) => ({ name: k, value: v }))
				: [];
			const isSse = "type" in config && (config as { type?: string }).type === "sse";
			result.push({
				type: isSse ? "sse" : "http",
				name,
				url: config.url,
				headers,
			});
			seen.add(name);
		}
	}
	return result;
}

function searchAcpSkills(
	skills: readonly AcpSkillEntry[],
	query: string,
	limit = 8,
): AcpSkillEntry[] {
	const terms = query
		.toLowerCase()
		.split(/[^\p{L}\p{N}_-]+/u)
		.filter((term) => term.length >= 2);
	const capped = Math.max(1, Math.min(20, Math.floor(limit || 8)));
	if (terms.length === 0) return skills.slice(0, capped);
	return skills
		.map((skill) => {
			const nameLower = skill.name.toLowerCase();
			const descLower = skill.description.toLowerCase();
			let score = 0;
			for (const term of terms) {
				if (nameLower === term) score += 10;
				else if (nameLower.includes(term)) score += 5;
				if (descLower.includes(term)) score += 2;
			}
			return { skill, score };
		})
		.filter((item) => item.score > 0)
		.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
		.slice(0, capped)
		.map((item) => item.skill);
}

function extractBridgedSuggestions(args: unknown, result: unknown): string[] {
	const readList = (value: unknown): string[] | null => {
		if (!Array.isArray(value)) return null;
		const seen = new Set<string>();
		const out: string[] = [];
		for (const item of value) {
			if (typeof item !== "string") continue;
			const trimmed = item.trim();
			if (!trimmed || seen.has(trimmed)) continue;
			seen.add(trimmed);
			out.push(trimmed.slice(0, 240));
			if (out.length >= 4) break;
		}
		return out.length > 0 ? out : null;
	};
	const details =
		result && typeof result === "object" ? (result as { details?: unknown }).details : undefined;
	const fromDetails =
		details && typeof details === "object"
			? readList((details as { suggestions?: unknown }).suggestions)
			: null;
	if (fromDetails) return fromDetails;
	const fromArgs =
		args && typeof args === "object"
			? readList((args as { suggestions?: unknown }).suggestions)
			: null;
	return fromArgs ?? [];
}

export const ACP_MCP_ROUTE_PREFIX = "/api/acp-mcp/";

const EXCLUDED_TOOLS = new Set([
	"bash",
	"read",
	"write",
	"edit",
	"grep",
	"find",
	"ls",
	"continue_in_workspace",
	"search_skills",
]);

const MAX_TOKENS = 256;

interface TokenTarget {
	sessionId: string;
	workspaceId: string;
	cwd: string;
}

const tokenToTarget = new Map<string, TokenTarget>();
const sessionToToken = new Map<string, string>();

let cachedTools: Map<string, ToolDefinition> | null = null;

function collectThinkrailTools(): Map<string, ToolDefinition> {
	if (cachedTools) return cachedTools;
	const tools = new Map<string, ToolDefinition>();
	const noop = () => undefined;
	const api = new Proxy(
		{},
		{
			get(_target, key) {
				if (key === "registerTool") {
					return (def: ToolDefinition) => {
						if (def?.name && !EXCLUDED_TOOLS.has(def.name)) {
							tools.set(def.name, def);
						}
					};
				}
				return noop;
			},
		},
	) as unknown as ExtensionAPI;

	for (const factory of HOST_INLINE_FACTORIES) {
		try {
			factory(api);
		} catch (error) {
			log.warn("Failed to collect tool factory for ACP MCP bridge", error);
		}
	}
	for (const entry of builtinServerExtensions) {
		if (!BRIDGED_BUILTIN_EXTENSIONS.has(entry.extension.name)) continue;
		for (const factory of entry.extension.extensions) {
			try {
				factory(api);
			} catch (error) {
				log.warn("Failed to collect builtin extension tool for ACP MCP bridge", error);
			}
		}
	}
	cachedTools = tools;
	return tools;
}

function buildToolContext(
	target: TokenTarget,
	tools: Map<string, ToolDefinition>,
	toolCallId: string,
): ExtensionToolContext {
	return {
		cwd: target.cwd,
		hasUI: true,
		ui: createWebUiContext(target.sessionId, () => toolCallId),
		sessionManager: {
			getSessionId: () => target.sessionId,
			getSessionDir: () => target.cwd,
			getCwd: () => target.cwd,
			getEntries: () => [],
			getBranch: () => [],
			getLeafId: () => null,
		},
		model: undefined,
		isIdle: () => true,
		abort: () => {},
		hasPendingMessages: () => false,
		shutdown: () => {},
		getContextUsage: () => undefined,
		compact: () => {},
		getSystemPrompt: () => "",
		tools: [...tools.values()].map((t) => ({ name: t.name, description: t.description })),
		executeTool: async (name: string, input: Record<string, unknown>, signal?: AbortSignal) => {
			const nested = tools.get(name);
			if (!nested) throw new Error(`Unknown tool: ${name}`);
			const nestedCallId = `acp-nested-${randomBytes(6).toString("hex")}`;
			return nested.execute(
				nestedCallId,
				input as never,
				signal,
				undefined,
				buildToolContext(target, tools, nestedCallId),
			);
		},
	} as unknown as ExtensionToolContext;
}

export function getOrCreateSessionToken(
	sessionId: string,
	workspaceId: string,
	cwd: string,
): string {
	const existingToken = sessionToToken.get(sessionId);
	if (existingToken) {
		const target = tokenToTarget.get(existingToken);
		if (target) {
			target.cwd = cwd;
			target.workspaceId = workspaceId;
			return existingToken;
		}
	}
	if (tokenToTarget.size >= MAX_TOKENS) {
		const oldest = tokenToTarget.keys().next().value;
		if (oldest) {
			const oldTarget = tokenToTarget.get(oldest);
			tokenToTarget.delete(oldest);
			if (oldTarget) sessionToToken.delete(oldTarget.sessionId);
		}
	}
	const token = randomBytes(24).toString("hex");
	tokenToTarget.set(token, { sessionId, workspaceId, cwd });
	sessionToToken.set(sessionId, token);
	return token;
}

export function listBridgedToolNames(): string[] {
	return [...collectThinkrailTools().keys()];
}

function jsonRpcResult(id: unknown, result: unknown): Response {
	return Response.json({ jsonrpc: "2.0", id, result });
}

function jsonRpcError(id: unknown, code: number, message: string): Response {
	return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

export async function handleAcpMcpRequest(req: Request, pathname: string): Promise<Response> {
	if (req.method !== "POST") {
		return new Response("method not allowed", { status: 405, headers: { Allow: "POST" } });
	}
	const token = pathname.slice(ACP_MCP_ROUTE_PREFIX.length).split("/")[0] ?? "";
	const target = token ? tokenToTarget.get(token) : undefined;
	if (!target) {
		return new Response("unauthorized", { status: 401 });
	}

	let payload: unknown;
	try {
		payload = await req.json();
	} catch {
		return jsonRpcError(null, -32700, "Parse error");
	}
	if (!payload || typeof payload !== "object") {
		return jsonRpcError(null, -32600, "Invalid Request");
	}
	const rpc = payload as { id?: unknown; method?: unknown; params?: unknown };
	const id = rpc.id;
	const method = typeof rpc.method === "string" ? rpc.method : "";

	if (method === "notifications/initialized") {
		if (id === undefined) return new Response(null, { status: 202 });
		return jsonRpcResult(id, {});
	}
	if (method === "initialize") {
		return jsonRpcResult(id, {
			protocolVersion: "2024-11-05",
			capabilities: { tools: {} },
			serverInfo: { name: "thinkrail-ide-tools", version: "1.0.0" },
			instructions: ACP_MCP_INSTRUCTIONS,
		});
	}
	if (method === "ping") {
		return jsonRpcResult(id, {});
	}

	const tools = collectThinkrailTools();
	if (method === "tools/list") {
		const list = [...tools.values()].map((t) => ({
			name: t.name,
			description: t.description ?? "",
			inputSchema: t.parameters ?? { type: "object", properties: {} },
		}));
		return jsonRpcResult(id, { tools: list });
	}

	if (method === "tools/call") {
		const params =
			rpc.params && typeof rpc.params === "object"
				? (rpc.params as { name?: unknown; arguments?: unknown })
				: {};
		const name = typeof params.name === "string" ? params.name : "";
		const tool = tools.get(name);
		if (!tool) {
			return jsonRpcError(id, -32602, `Unknown tool: ${name}`);
		}
		const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
		try {
			if (name === "set_title" && titleHandler) {
				const text = await titleHandler(
					target.sessionId,
					target.workspaceId,
					args as SetTitleParams,
				);
				return jsonRpcResult(id, {
					content: [{ type: "text", text }],
					isError: false,
				});
			}
			if (name === "skill_search" && skillsResolver) {
				const input = args as { query?: unknown; limit?: unknown };
				const query = typeof input.query === "string" ? input.query : "";
				const limit = typeof input.limit === "number" ? input.limit : 8;
				const allSkills = await skillsResolver(target.workspaceId, target.cwd);
				const matches = searchAcpSkills(allSkills, query, limit);
				const text =
					matches.length === 0
						? `No skill matches "${query}". Try other keywords, or continue without a skill.`
						: [
								`Skills matching "${query}", best first. Read a skill's file before following it.`,
								"",
								...matches.map(
									(skill) => `- ${skill.name}: ${skill.description}\n  location: ${skill.filePath}`,
								),
							].join("\n");
				return jsonRpcResult(id, {
					content: [{ type: "text", text }],
					isError: false,
				});
			}
			const callId = `acp-${randomBytes(8).toString("hex")}`;
			const result = await tool.execute(
				callId,
				args as never,
				req.signal,
				undefined,
				buildToolContext(target, tools, callId),
			);
			if (name === "suggest_next_steps" && suggestionsRecorder) {
				const suggestions = extractBridgedSuggestions(args, result);
				if (suggestions.length > 0) {
					suggestionsRecorder(target.sessionId, suggestions);
				}
			}
			return jsonRpcResult(id, {
				content: result?.content ?? [],
				isError: false,
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return jsonRpcResult(id, {
				content: [{ type: "text", text: message }],
				isError: true,
			});
		}
	}

	return jsonRpcError(id, -32601, `Method not found: ${method}`);
}
