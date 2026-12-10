import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { LAYOUT_TOOL_IDS, type LayoutToolId } from "@thinkrail/contracts";
import { Type } from "typebox";
import { publishToolReveal } from "./toolReveal";
import { workspaceIdAt } from "./workspaceTools";

const OpenToolSchema = Type.Object({
	tool: Type.Union(
		LAYOUT_TOOL_IDS.map((id) => Type.Literal(id)),
		{
			description:
				"ThinkRail tool panel to show: files, git, debug, browser, emulator, requests, memory, artifacts, context, specs, review, plan or projects.",
		},
	),
});

const OpenFileSchema = Type.Object({
	path: Type.String({
		minLength: 1,
		description: "Workspace-relative file path to open in an editor tab.",
	}),
	line: Type.Optional(
		Type.Integer({
			minimum: 1,
			description: "Line to scroll to and select (1-based). Defaults to the top of the file.",
		}),
	),
	column: Type.Optional(Type.Integer({ minimum: 1 })),
});

const UsageSchema = Type.Object({
	show: Type.Optional(
		Type.Boolean({
			description: "Also open the Context tool so the person sees the same breakdown on screen.",
		}),
	),
});

function jsonResult(value: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
		details: value,
	};
}

export function openThinkrailTool(workspaceId: string, tool: LayoutToolId): void {
	publishToolReveal({ tool, workspaceId });
}

export function openThinkrailFile(
	workspaceId: string,
	file: { path: string; line?: number; column?: number },
): void {
	publishToolReveal({ tool: "files", workspaceId, file });
}

function workspacePath(rawPath: string): string {
	return rawPath.trim().replace(/^\.\//, "").replace(/\\/g, "/");
}

interface UsageLike {
	input?: unknown;
	output?: unknown;
	cacheRead?: unknown;
	cacheWrite?: unknown;
	totalTokens?: unknown;
	cost?: { total?: unknown };
}

interface UsageTotals {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
	cost: number;
	reports: number;
}

function number(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function summarizeUsage(entries: readonly unknown[]): UsageTotals {
	const totals: UsageTotals = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: 0,
		reports: 0,
	};
	const add = (usage: UsageLike) => {
		totals.input += number(usage.input);
		totals.output += number(usage.output);
		totals.cacheRead += number(usage.cacheRead);
		totals.cacheWrite += number(usage.cacheWrite);
		totals.totalTokens +=
			number(usage.totalTokens) ||
			number(usage.input) +
				number(usage.output) +
				number(usage.cacheRead) +
				number(usage.cacheWrite);
		totals.cost += number(usage.cost?.total);
		totals.reports += 1;
	};
	for (const entry of entries) {
		if (!entry || typeof entry !== "object") continue;
		const record = entry as { usage?: UsageLike; message?: { usage?: UsageLike } };
		if (record.usage) add(record.usage);
		else if (record.message?.usage) add(record.message.usage);
	}
	return totals;
}

function usageState(ctx: ExtensionContext) {
	const context = ctx.getContextUsage();
	const model = ctx.model;
	return {
		model: model ? { provider: model.provider, id: model.id, name: model.name } : null,
		...(ctx.thinkingLevel ? { thinking: ctx.thinkingLevel } : {}),
		context: context
			? {
					tokens: context.tokens,
					contextWindow: context.contextWindow,
					percent: context.percent,
				}
			: null,
		usage: summarizeUsage(ctx.sessionManager.getEntries()),
	};
}

export function thinkrailToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "thinkrail_open_tool",
		label: "Show ThinkRail Tool",
		description:
			"Open one of ThinkRail's tool panels in the person's workbench (Git, Run & Debug, Browser, Emulator, Requests, Memory, Artifacts, Context, Files, Specs, Review, Plan, Projects) so they see the same thing you are working with. Use it whenever you inspect something on their behalf.",
		parameters: OpenToolSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			openThinkrailTool(workspaceId, params.tool);
			return jsonResult({ opened: params.tool, workspaceId });
		},
	});

	pi.registerTool({
		name: "thinkrail_open_file",
		label: "Open File At Line",
		description:
			"Open a workspace file in an editor tab and scroll to a line (and column), so the person sees the exact function, variable, class or interface you are talking about. Use it whenever you point at code.",
		parameters: OpenFileSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const path = workspacePath(params.path);
			openThinkrailFile(workspaceId, {
				path,
				...(params.line !== undefined ? { line: params.line } : {}),
				...(params.column !== undefined ? { column: params.column } : {}),
			});
			return jsonResult({
				opened: path,
				...(params.line !== undefined ? { line: params.line } : {}),
				...(params.column !== undefined ? { column: params.column } : {}),
				workspaceId,
			});
		},
	});

	pi.registerTool({
		name: "thinkrail_usage",
		label: "Session Usage & Context",
		description:
			"Report how much this chat has consumed so far: current model, context window usage and the summed input/output/cache tokens and cost of every request. Set show=true to also open the Context tool.",
		parameters: UsageSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			if (params.show) openThinkrailTool(workspaceId, "context");
			return jsonResult(usageState(ctx));
		},
	});
}
