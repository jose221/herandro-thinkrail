import { randomUUID } from "node:crypto";
import { isAbsolute, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { DebugBreakpoint } from "@thinkrail/contracts";
import { Type } from "typebox";
import {
	continueDebugSession,
	evaluateDebugExpression,
	getDebugScopes,
	getDebugStackTrace,
	getDebugVariables,
	listDebugBreakpoints,
	listDebugState,
	pauseDebugSession,
	restartDebugSession,
	runWorkspaceTarget,
	runWorkspaceTargets,
	setDebugBreakpoints,
	startDebugSession,
	startDebugSessions,
	stepIntoDebugSession,
	stepOutDebugSession,
	stepOverDebugSession,
	stopDebugSession,
} from "../debug";
import { publishToolReveal } from "./toolReveal";
import { workspaceIdAt } from "./workspaceTools";

const EmptySchema = Type.Object({});
const LaunchSchema = Type.Object({
	configId: Type.Optional(
		Type.String({
			description:
				"Optional configuration id from debug_state. Omit for Zero-Config Auto, or pass configIds to launch multiple targets.",
		}),
	),
	configIds: Type.Optional(
		Type.Array(Type.String({ minLength: 1 }), {
			description: "Launch multiple framework configurations at once (e.g., Go + React + Gradle).",
		}),
	),
	currentFile: Type.Optional(
		Type.String({ description: "Optional active file path to help Auto mode pick a target." }),
	),
});
const StopSchema = Type.Object({
	sessionId: Type.Optional(Type.String()),
	stopAll: Type.Optional(Type.Boolean()),
});
const SessionIdSchema = Type.Object({
	sessionId: Type.Optional(Type.String()),
});
const StepSchema = Type.Object({
	direction: Type.Union([Type.Literal("over"), Type.Literal("into"), Type.Literal("out")]),
	sessionId: Type.Optional(Type.String()),
});
const AddBreakpointSchema = Type.Object({
	path: Type.String({ minLength: 1, description: "Workspace-relative file path." }),
	line: Type.Integer({ minimum: 1 }),
	condition: Type.Optional(Type.String({ maxLength: 500 })),
	enabled: Type.Optional(Type.Boolean()),
});
const RemoveBreakpointSchema = Type.Object({
	id: Type.Optional(Type.String()),
	path: Type.Optional(Type.String()),
	line: Type.Optional(Type.Integer({ minimum: 1 })),
	clearAll: Type.Optional(Type.Boolean()),
});
const ToggleBreakpointSchema = Type.Object({
	id: Type.Optional(Type.String()),
	path: Type.Optional(Type.String()),
	line: Type.Optional(Type.Integer({ minimum: 1 })),
	enabled: Type.Boolean(),
});
const VariablesSchema = Type.Object({
	frameId: Type.Optional(Type.Integer({ minimum: 0 })),
	variablesReference: Type.Optional(Type.Integer({ minimum: 1 })),
	sessionId: Type.Optional(Type.String()),
});
const EvaluateSchema = Type.Object({
	expression: Type.String({ minLength: 1, maxLength: 2000 }),
	frameId: Type.Optional(Type.Integer({ minimum: 0 })),
	sessionId: Type.Optional(Type.String()),
});

function jsonResult(value: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
		details: value,
	};
}

function normalizeToolPath(cwd: string, rawPath: string): string {
	const trimmed = rawPath.trim();
	if (isAbsolute(trimmed)) {
		const rel = relative(cwd, trimmed);
		if (rel && !rel.startsWith("..")) {
			return rel.replace(/\\/g, "/");
		}
	}
	return trimmed.replace(/^\.\//, "").replace(/\\/g, "/");
}

function matchesBreakpoint(
	bp: DebugBreakpoint,
	cwd: string,
	target: { id?: string; path?: string; line?: number },
): boolean {
	if (target.id && bp.id === target.id) return true;
	if (!target.path) return false;
	const norm = normalizeToolPath(cwd, target.path);
	if (bp.path !== norm) return false;
	return target.line === undefined || bp.line === target.line;
}

export function debugToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "debug_state",
		label: "Debug & Run State",
		description:
			"Inspect workspace run/debug configurations, active sessions, breakpoints, recent console output, and available debuggers. Syncs live with ThinkRail's UI.",
		parameters: EmptySchema,
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			const state = listDebugState(workspaceIdAt(ctx.cwd));
			return jsonResult({
				...state,
				output: state.output.slice(-80),
			});
		},
	});

	pi.registerTool({
		name: "debug_run",
		label: "Run Project Target(s)",
		description:
			"Run one or more project targets in ThinkRail's Run & Debug panel so the UI top bar and console reflect the live process without the user needing to run it manually.",
		parameters: LaunchSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			if (params.configIds && params.configIds.length > 0) {
				const sessions = await Promise.all(
					params.configIds.map((configId) =>
						runWorkspaceTarget(workspaceId, {
							configId,
							...(params.currentFile ? { currentFile: params.currentFile } : {}),
						}),
					),
				);
				return jsonResult({ sessions });
			}
			const result = await runWorkspaceTargets(workspaceId, {
				...(params.configId ? { configId: params.configId } : {}),
				...(params.currentFile ? { currentFile: params.currentFile } : {}),
			});
			return jsonResult(result);
		},
	});

	pi.registerTool({
		name: "debug_start",
		label: "Start Debugging Target(s)",
		description:
			"Start debugging one or more project targets in ThinkRail's Run & Debug panel (Zero-Config Auto by default). Breakpoints and live state stay synced with the UI.",
		parameters: LaunchSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			if (params.configIds && params.configIds.length > 0) {
				const sessions = await Promise.all(
					params.configIds.map((configId) =>
						startDebugSession(workspaceId, {
							configId,
							...(params.currentFile ? { currentFile: params.currentFile } : {}),
						}),
					),
				);
				return jsonResult({ sessions });
			}
			const result = await startDebugSessions(workspaceId, {
				...(params.configId ? { configId: params.configId } : {}),
				...(params.currentFile ? { currentFile: params.currentFile } : {}),
			});
			return jsonResult(result);
		},
	});

	pi.registerTool({
		name: "debug_stop",
		label: "Stop Run/Debug Session",
		description: "Stop a running/debugging session (or all live sessions with stopAll=true).",
		parameters: StopSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			await stopDebugSession(workspaceId, params.sessionId, params.stopAll === true);
			return jsonResult({ stopped: true, stopAll: params.stopAll === true });
		},
	});

	pi.registerTool({
		name: "debug_restart",
		label: "Restart Debug Session",
		description: "Restart the active or specified debug/run session.",
		parameters: SessionIdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			return jsonResult(await restartDebugSession(workspaceId, params.sessionId));
		},
	});

	pi.registerTool({
		name: "debug_list_breakpoints",
		label: "List Breakpoints",
		description: "List all breakpoints configured in the active workspace.",
		parameters: EmptySchema,
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			return jsonResult(listDebugBreakpoints(workspaceIdAt(ctx.cwd)));
		},
	});

	pi.registerTool({
		name: "debug_add_breakpoint",
		label: "Add Breakpoint",
		description:
			"Add or update a breakpoint at a file path and line number. Updates ThinkRail's editor gutter, Breakpoints panel, and any live debug session.",
		parameters: AddBreakpointSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const path = normalizeToolPath(ctx.cwd, params.path);
			const existing = listDebugBreakpoints(workspaceId);
			const idx = existing.findIndex((bp) => bp.path === path && bp.line === params.line);
			const nextEntry: DebugBreakpoint = {
				id: idx >= 0 ? (existing[idx]?.id ?? randomUUID()) : randomUUID(),
				path,
				line: params.line,
				enabled: params.enabled ?? true,
				...(params.condition ? { condition: params.condition } : {}),
			};
			const nextList =
				idx >= 0
					? existing.map((item, i) => (i === idx ? nextEntry : item))
					: [...existing, nextEntry];
			const updated = await setDebugBreakpoints(workspaceId, nextList);
			publishToolReveal({ tool: "debug", workspaceId });
			return jsonResult(updated);
		},
	});

	pi.registerTool({
		name: "debug_toggle_breakpoint",
		label: "Toggle Breakpoint",
		description: "Enable or disable a breakpoint by id or by path + line.",
		parameters: ToggleBreakpointSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const existing = listDebugBreakpoints(workspaceId);
			const nextList = existing.map((bp) =>
				matchesBreakpoint(bp, ctx.cwd, {
					...(params.id ? { id: params.id } : {}),
					...(params.path ? { path: params.path } : {}),
					...(params.line !== undefined ? { line: params.line } : {}),
				})
					? { ...bp, enabled: params.enabled }
					: bp,
			);
			const updated = await setDebugBreakpoints(workspaceId, nextList);
			publishToolReveal({ tool: "debug", workspaceId });
			return jsonResult(updated);
		},
	});

	pi.registerTool({
		name: "debug_remove_breakpoint",
		label: "Remove Breakpoint",
		description: "Remove breakpoint(s) by id, by path (+ optional line), or clearAll=true.",
		parameters: RemoveBreakpointSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			if (params.clearAll) {
				return jsonResult(await setDebugBreakpoints(workspaceId, []));
			}
			const existing = listDebugBreakpoints(workspaceId);
			const nextList = existing.filter(
				(bp) =>
					!matchesBreakpoint(bp, ctx.cwd, {
						...(params.id ? { id: params.id } : {}),
						...(params.path ? { path: params.path } : {}),
						...(params.line !== undefined ? { line: params.line } : {}),
					}),
			);
			return jsonResult(await setDebugBreakpoints(workspaceId, nextList));
		},
	});

	pi.registerTool({
		name: "debug_continue",
		label: "Continue Debug Session",
		description: "Resume execution of a paused debug session.",
		parameters: SessionIdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			await continueDebugSession(workspaceId, params.sessionId);
			return jsonResult({ continued: true });
		},
	});

	pi.registerTool({
		name: "debug_pause",
		label: "Pause Debug Session",
		description: "Pause a running debug session.",
		parameters: SessionIdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			await pauseDebugSession(workspaceId, params.sessionId);
			return jsonResult({ paused: true });
		},
	});

	pi.registerTool({
		name: "debug_step",
		label: "Step Debug Session",
		description: "Step over, into, or out in a paused debug session.",
		parameters: StepSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			publishToolReveal({ tool: "debug", workspaceId });
			if (params.direction === "over") {
				await stepOverDebugSession(workspaceId, params.sessionId);
			} else if (params.direction === "into") {
				await stepIntoDebugSession(workspaceId, params.sessionId);
			} else {
				await stepOutDebugSession(workspaceId, params.sessionId);
			}
			return jsonResult({ stepped: params.direction });
		},
	});

	pi.registerTool({
		name: "debug_stack_trace",
		label: "Debug Stack Trace",
		description: "Read the call stack frames of a paused debug session.",
		parameters: SessionIdSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			return jsonResult(await getDebugStackTrace(workspaceIdAt(ctx.cwd), params.sessionId));
		},
	});

	pi.registerTool({
		name: "debug_variables",
		label: "Debug Variables & Scopes",
		description:
			"Inspect scopes (if variablesReference is omitted) or child variables (if variablesReference is given) for a paused frame.",
		parameters: VariablesSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			if (params.variablesReference !== undefined) {
				return jsonResult(
					await getDebugVariables(workspaceId, params.variablesReference, params.sessionId),
				);
			}
			const frames = await getDebugStackTrace(workspaceId, params.sessionId);
			const frameId = params.frameId ?? frames[0]?.id;
			if (frameId === undefined) {
				return jsonResult({ frames: [], scopes: [] });
			}
			const scopes = await getDebugScopes(workspaceId, frameId, params.sessionId);
			const enriched = await Promise.all(
				scopes.map(async (scope) => ({
					...scope,
					variables:
						scope.variablesReference > 0
							? await getDebugVariables(workspaceId, scope.variablesReference, params.sessionId)
							: [],
				})),
			);
			return jsonResult({ frameId, scopes: enriched });
		},
	});

	pi.registerTool({
		name: "debug_evaluate",
		label: "Evaluate Debug Expression",
		description: "Evaluate an expression in the paused debug session.",
		parameters: EvaluateSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			return jsonResult(
				await evaluateDebugExpression(
					workspaceIdAt(ctx.cwd),
					params.expression,
					params.frameId,
					"repl",
					params.sessionId,
				),
			);
		},
	});
}
