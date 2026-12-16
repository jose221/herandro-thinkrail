import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	createFileExecutableRule,
	deleteFileExecutableRule,
	detectWorkspaceExecutables,
	environmentFor,
	listFileExecutionContext,
	matchFileExecutables,
	runFileExecutable,
	stopFileExecutable,
	updateFileExecutableRule,
} from "../executables";
import { workspaceIdAt } from "./workspaceTools";

const PlacementSchema = Type.Union([
	Type.Literal("default"),
	Type.Literal("sandbox"),
	Type.Literal("host"),
]);

const RuleSchema = Type.Object({
	name: Type.String({ minLength: 1, maxLength: 200 }),
	description: Type.Optional(Type.String({ maxLength: 500 })),
	extension: Type.Optional(
		Type.String({
			maxLength: 40,
			description: "File extension such as .js, .py, .cs (leading dot optional).",
		}),
	),
	regex: Type.Optional(
		Type.String({
			maxLength: 300,
			description:
				"JavaScript regex tested against the workspace-relative path, e.g. '-debug\\.cs$'.",
		}),
	),
	command: Type.String({
		minLength: 1,
		maxLength: 4_000,
		description:
			"Command template. Tokens: {{file}}, {{dir}}, {{name}}, {{stem}}, {{ext}}, {{absFile}}, {{python}}.",
	}),
	args: Type.Optional(Type.Array(Type.String({ maxLength: 4_000 }))),
	cwd: Type.Optional(Type.String({ maxLength: 2_000 })),
	env: Type.Optional(
		Type.Record(Type.String({ maxLength: 256 }), Type.String({ maxLength: 8_192 })),
	),
	placement: Type.Optional(PlacementSchema),
	enabled: Type.Optional(Type.Boolean()),
});

const UpdateRuleSchema = Type.Object({
	ruleId: Type.String({ minLength: 1, maxLength: 200 }),
	name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
	description: Type.Optional(Type.String({ maxLength: 500 })),
	extension: Type.Optional(Type.String({ maxLength: 40 })),
	regex: Type.Optional(Type.String({ maxLength: 300 })),
	command: Type.Optional(Type.String({ minLength: 1, maxLength: 4_000 })),
	args: Type.Optional(Type.Array(Type.String({ maxLength: 4_000 }))),
	cwd: Type.Optional(Type.String({ maxLength: 2_000 })),
	env: Type.Optional(
		Type.Record(Type.String({ maxLength: 256 }), Type.String({ maxLength: 8_192 })),
	),
	placement: Type.Optional(PlacementSchema),
	enabled: Type.Optional(Type.Boolean()),
});

const RunSchema = Type.Object({
	ruleId: Type.String({ minLength: 1, maxLength: 200 }),
	file: Type.String({ minLength: 1, maxLength: 2_000 }),
	placement: Type.Optional(PlacementSchema),
});

const FileSchema = Type.Object({
	file: Type.String({ minLength: 1, maxLength: 2_000 }),
});

function jsonResult(value: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
		details: value,
	};
}

export function executableToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "executables_state",
		label: "File Executables State",
		description:
			"Inspect workspace per-file executable rules, built-in rules, sandbox vs host placement, active background runs and their output.",
		parameters: Type.Object({}),
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const state = listFileExecutionContext(workspaceId);
			return jsonResult({
				...state,
				runs: state.runs.slice(-20),
			});
		},
	});

	pi.registerTool({
		name: "executables_detect",
		label: "Detect Executable Extensions",
		description:
			"Scan the workspace (respecting .gitignore) and list file extensions with counts, which are runnable by built-in or saved rules, and which still need a command.",
		parameters: Type.Object({
			limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			return jsonResult(await detectWorkspaceExecutables(workspaceId, params.limit));
		},
	});

	pi.registerTool({
		name: "executables_rule_create",
		label: "Create File Executable Rule",
		description:
			"Create a saved rule in .thinkrail/executables.json matching a file extension or path regex and rendering a command template for a single file.",
		parameters: RuleSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const result = createFileExecutableRule(workspaceId, params);
			return jsonResult(result);
		},
	});

	pi.registerTool({
		name: "executables_rule_update",
		label: "Update File Executable Rule",
		description: "Update fields of a saved executable rule in .thinkrail/executables.json.",
		parameters: UpdateRuleSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const { ruleId, ...patch } = params;
			const result = updateFileExecutableRule(workspaceId, ruleId, patch);
			return jsonResult(result);
		},
	});

	pi.registerTool({
		name: "executables_rule_delete",
		label: "Delete File Executable Rule",
		description: "Delete a saved executable rule from .thinkrail/executables.json.",
		parameters: Type.Object({ ruleId: Type.String({ minLength: 1, maxLength: 200 }) }),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const result = deleteFileExecutableRule(workspaceId, params.ruleId);
			return jsonResult(result);
		},
	});

	pi.registerTool({
		name: "executables_match",
		label: "Match File Executables",
		description:
			"List which saved or built-in executable rules match a workspace file, including the rendered command and effective host/sandbox placement.",
		parameters: FileSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			return jsonResult(matchFileExecutables(workspaceId, params.file));
		},
	});

	pi.registerTool({
		name: "executables_run",
		label: "Run File Executable",
		description:
			"Run a workspace file with a matched executable rule in the background (sandbox by default when active, or host explicitly).",
		parameters: RunSchema,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			const result = await runFileExecutable(workspaceId, {
				ruleId: params.ruleId,
				file: params.file,
				...(params.placement ? { placement: params.placement } : {}),
			});
			return jsonResult(result);
		},
	});

	pi.registerTool({
		name: "executables_stop",
		label: "Stop File Executable Run",
		description: "Stop one background file executable run (runId) or all runs (stopAll=true).",
		parameters: Type.Object({
			runId: Type.Optional(Type.String()),
			stopAll: Type.Optional(Type.Boolean()),
		}),
		async execute(_id, params, _signal, _onUpdate, ctx) {
			const workspaceId = workspaceIdAt(ctx.cwd);
			await stopFileExecutable(workspaceId, params.runId, params.stopAll === true);
			return jsonResult({ stopped: true, stopAll: params.stopAll === true });
		},
	});

	pi.registerTool({
		name: "executables_environment",
		label: "File Executables Environment",
		description: "Report whether workspace file executables default to the sandbox or the host.",
		parameters: Type.Object({}),
		async execute(_id, _params, _signal, _onUpdate, ctx) {
			return jsonResult(environmentFor(workspaceIdAt(ctx.cwd)));
		},
	});
}
