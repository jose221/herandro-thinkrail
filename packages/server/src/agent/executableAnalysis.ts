import {
	type AgentSession,
	createAgentSession,
	createReadOnlyTools,
	DefaultResourceLoader,
	getAgentDir,
	SessionManager,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { ModelExtraParamValues } from "@thinkrail/contracts";
import { Type } from "typebox";
import { listRootFiles } from "../search/files";
import { getModelExtraParams, sanitizeExtraParamSelections, withExtraParams } from "./extraParams";
import { piDefaultModelRef, preferredDefaultModel } from "./modelDefaults";
import { createPiSettings } from "./packages";
import { getPiRuntimeGeneration, settledAvailableModels } from "./piRuntime";
import { createWebUiContext } from "./webUiContext";
import { resolveWireModelRef } from "./wireModel";

const ANALYSIS_TIMEOUT_MS = 120_000;
const LIST_FILES_DEFAULT_LIMIT = 120;
const LIST_FILES_MAX_LIMIT = 500;
const MAX_ANALYSIS_CHARS = 24_000;

export interface ExecutableAnalysisRequest {
	prompt: string;
	signal?: AbortSignal;
	onStep?: (step: string) => void;
	options?: {
		model?: string;
		thinking?: string;
		extraParams?: Record<string, unknown>;
		acp?: { clientId: string; model?: { configId: string; value: string } };
	};
}

const ListFilesSchema = Type.Object({
	filter: Type.Optional(
		Type.String({
			description: "Optional substring or extension filter, e.g. '.cs', 'test', or '-debug.cs'.",
		}),
	),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: LIST_FILES_MAX_LIMIT })),
});

function isNoisePath(path: string): boolean {
	return (
		path.startsWith(".git/") ||
		path.includes("/node_modules/") ||
		path.startsWith("node_modules/") ||
		path.startsWith("dist/") ||
		path.startsWith("build/") ||
		path.startsWith("target/") ||
		path.startsWith("vendor/") ||
		path.startsWith(".thinkrail/")
	);
}

export function createListWorkspaceFilesTool(root: string): ToolDefinition<typeof ListFilesSchema> {
	return {
		name: "list_workspace_files",
		label: "List workspace files",
		description:
			"List workspace files (respecting .gitignore) with bounded output. Filter with a substring or extension instead of reading files one by one.",
		promptSnippet: "List workspace files matching a filter",
		parameters: ListFilesSchema,
		async execute(_toolCallId, params) {
			const limit = Math.max(
				1,
				Math.min(params.limit ?? LIST_FILES_DEFAULT_LIMIT, LIST_FILES_MAX_LIMIT),
			);
			const filter = params.filter?.trim().toLowerCase();
			const list = await listRootFiles(root, true);
			const filtered = list.paths.filter(
				(path) => !isNoisePath(path) && (!filter || path.toLowerCase().includes(filter)),
			);
			const shown = filtered.slice(0, limit);
			const text = [
				`${filtered.length} matching file(s) of ${list.paths.length}${list.truncated ? " (list truncated)" : ""}`,
				...shown,
				...(filtered.length > shown.length ? [`… and ${filtered.length - shown.length} more`] : []),
			].join("\n");
			return {
				content: [{ type: "text" as const, text }],
				details: { total: filtered.length, shown: shown.length },
			};
		},
	};
}

function finalAssistantText(session: AgentSession): string | null {
	const messages = session.messages;
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		if (message?.role !== "assistant") continue;
		const content = message.content;
		const text = Array.isArray(content)
			? content
					.flatMap((part) =>
						part &&
						typeof part === "object" &&
						part.type === "text" &&
						typeof part.text === "string"
							? [part.text]
							: [],
					)
					.join("\n")
					.trim()
			: "";
		if (text) return text;
	}
	return null;
}

export async function runExecutableAnalysisWithAgent(
	workspaceId: string,
	request: ExecutableAnalysisRequest,
	cwd: string,
): Promise<{ text: string; steps?: string[] } | null> {
	if (request.options?.acp) return null;
	const generation = await getPiRuntimeGeneration();
	const available = settledAvailableModels(generation.runtime);
	const explicit = request.options?.model
		? resolveWireModelRef(generation.runtime, available, request.options.model)
		: null;
	const preferredRef = piDefaultModelRef();
	const preferred = preferredRef
		? available.find(
				(model) => model.provider === preferredRef.provider && model.id === preferredRef.id,
			)
		: undefined;
	const model = explicit ?? preferred ?? preferredDefaultModel(available) ?? null;
	if (!model) return null;
	const agentDir = getAgentDir();
	const settingsManager = createPiSettings(cwd, agentDir, {
		projectTrusted: false,
		packages: "none",
	});
	const listTool = createListWorkspaceFilesTool(cwd);
	const readOnly = createReadOnlyTools(cwd);
	const toolNames = ["list_workspace_files", ...readOnly.map((tool) => tool.name)];
	const thinkingLevel =
		request.options?.thinking && request.options.thinking !== "off"
			? (request.options.thinking as "minimal" | "low" | "medium" | "high" | "xhigh" | "max")
			: undefined;
	const extraDefs = getModelExtraParams(model.provider, model.id);
	const sanitizedExtraParams = sanitizeExtraParamSelections(
		extraDefs,
		(request.options?.extraParams ?? {}) as ModelExtraParamValues,
	);
	const effectiveModel =
		extraDefs && Object.keys(sanitizedExtraParams).length > 0
			? withExtraParams(model, extraDefs, sanitizedExtraParams)
			: model;
	const resourceLoader = new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		noContextFiles: true,
		systemPrompt:
			"You propose ThinkRail workspace executable rules. Inspect the workspace only with the read-only tools (list_workspace_files, ls, grep, find, read) and answer with JSON only.",
	});
	await resourceLoader.reload();
	const steps: string[] = [];
	let session: AgentSession | undefined;
	const abort = () => {
		void session?.abort().catch(() => {});
	};
	const timeout = setTimeout(abort, ANALYSIS_TIMEOUT_MS);
	request.signal?.addEventListener("abort", abort, { once: true });
	try {
		const created = await createAgentSession({
			cwd,
			modelRuntime: generation.runtime,
			model: effectiveModel,
			...(thinkingLevel ? { thinkingLevel } : {}),
			noTools: "builtin",
			tools: toolNames,
			customTools: [listTool, ...(readOnly as unknown as ToolDefinition[])],
			resourceLoader,
			sessionManager: SessionManager.inMemory(cwd),
			settingsManager,
		});
		session = created.session;
		const unsubscribe = session.subscribe((event) => {
			if (event.type === "tool_execution_start") {
				steps.push(`tool: ${event.toolName}`);
				request.onStep?.(`tool: ${event.toolName}`);
			}
		});
		try {
			await session.bindExtensions({
				mode: "rpc",
				uiContext: createWebUiContext(`executable-analysis:${workspaceId}`),
				onError: () => {},
			});
			await session.prompt(request.prompt, { expandPromptTemplates: false });
			const text = finalAssistantText(session);
			return text ? { text: text.slice(0, MAX_ANALYSIS_CHARS), steps } : null;
		} finally {
			unsubscribe();
		}
	} catch {
		return null;
	} finally {
		clearTimeout(timeout);
		request.signal?.removeEventListener("abort", abort);
		try {
			await session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
		} catch {}
		session?.dispose();
	}
}
