import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { defaultRunsStore, RunsManager, redactEnvText } from "../runs";
import { workspaceIdAt } from "./workspaceTools";

const ScopeSchema = Type.Union([Type.Literal("project"), Type.Literal("global")]);
const EnvironmentSchema = Type.Union([Type.Literal("sandbox"), Type.Literal("host")]);

const ListSchema = Type.Object({
	projectId: Type.Optional(Type.String({ maxLength: 200 })),
});

const RefSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 120 }),
	scope: ScopeSchema,
	projectId: Type.Optional(Type.String({ maxLength: 200 })),
});

const SaveSchema = Type.Object({
	id: Type.Optional(Type.String({ maxLength: 120 })),
	title: Type.String({ minLength: 1, maxLength: 120 }),
	description: Type.Optional(Type.String({ maxLength: 1000 })),
	scope: ScopeSchema,
	projectId: Type.Optional(Type.String({ maxLength: 200 })),
	environment: EnvironmentSchema,
	tag: Type.Optional(Type.String({ maxLength: 60 })),
	script: Type.String({ minLength: 1, maxLength: 200_000 }),
	envText: Type.Optional(
		Type.String({
			maxLength: 50_000,
			description: "Non-sensitive default .env variables only. Never include secrets or passwords.",
		}),
	),
	paramsJson: Type.Optional(
		Type.String({
			maxLength: 100_000,
			description: "Optional JSON string matching RunParamsSchema.",
		}),
	),
});

const UpdateEnvSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 120 }),
	scope: ScopeSchema,
	projectId: Type.Optional(Type.String({ maxLength: 200 })),
	envText: Type.String({
		maxLength: 50_000,
		description: "Non-sensitive KEY=VALUE lines only. Never write secrets, tokens, or passwords.",
	}),
});

const ExecuteSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 120 }),
	scope: ScopeSchema,
	projectId: Type.Optional(Type.String({ maxLength: 200 })),
	subScriptId: Type.Optional(Type.String({ maxLength: 120 })),
	params: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

function jsonResult(value: unknown) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
		details: value,
	};
}

let sharedRunsManager: RunsManager | null = null;

export function setRunsToolsManager(manager: RunsManager): void {
	sharedRunsManager = manager;
}

function getRunsManager(): RunsManager {
	if (!sharedRunsManager) {
		sharedRunsManager = new RunsManager({ store: defaultRunsStore() });
	}
	return sharedRunsManager;
}

export function runsToolsExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "runs_list",
		label: "List runs",
		description:
			"List reusable .sh script executions (Ejecuciones) for the current project and global scope, including tags, environment (sandbox/host), and whether they have a params.json form.",
		parameters: ListSchema,
		async execute(_toolCallId, params) {
			const manager = getRunsManager();
			const result = manager.store.list(params.projectId ?? "global");
			return jsonResult({
				tags: result.tags,
				runs: result.runs.map((run) => ({
					id: run.id,
					title: run.title,
					description: run.description,
					scope: run.scope,
					environment: run.environment,
					tag: run.tag,
					hasParamsForm: Boolean(run.paramsSchema?.fields.length),
					subScripts: run.subScripts.map((sub) => ({ id: sub.id, title: sub.title })),
					lastRun: run.lastRun,
				})),
			});
		},
	});

	pi.registerTool({
		name: "runs_get",
		label: "Get run",
		description:
			"Read a run's script.sh, params.json, sub-scripts, and redacted .env (secret values masked).",
		parameters: RefSchema,
		async execute(_toolCallId, params) {
			const run = getRunsManager().store.get(params.id, params.scope, params.projectId);
			if (!run) throw new Error("Run not found.");
			return jsonResult({
				...run,
				envText: redactEnvText(run.envText),
			});
		},
	});

	pi.registerTool({
		name: "runs_logs",
		label: "Get run logs",
		description:
			"Inspect the execution history (up to last 20 runs) including redacted input params, exit code, duration, and stdout/stderr logs so you can verify if a script worked or diagnose failures.",
		parameters: RefSchema,
		async execute(_toolCallId, params) {
			const history = getRunsManager().store.history(params.id, params.scope, params.projectId);
			return jsonResult({ runId: params.id, history });
		},
	});

	pi.registerTool({
		name: "runs_create",
		label: "Create run",
		description:
			"Create a new reusable .sh execution after explicit user confirmation. Never store secrets in .env.",
		parameters: SaveSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const envLabel = params.environment === "host" ? "HOST (direct on machine)" : "SANDBOX";
			const ok = await ctx.ui.confirm(
				`Create run "${params.title}"?`,
				`Scope: ${params.scope}\nEnvironment: ${envLabel}\nTag: ${params.tag || "automation"}\n\nScript preview:\n${params.script.slice(0, 600)}`,
			);
			if (!ok) return jsonResult({ cancelled: true });
			const paramsSchema = params.paramsJson ? JSON.parse(params.paramsJson) : null;
			const saved = getRunsManager().store.save({
				title: params.title,
				description: params.description ?? "",
				scope: params.scope,
				...(params.projectId ? { projectId: params.projectId } : {}),
				environment: params.environment,
				tag: params.tag ?? "automation",
				script: params.script,
				...(params.envText !== undefined ? { envText: params.envText } : {}),
				paramsSchema,
			});
			return jsonResult({ ...saved, envText: redactEnvText(saved.envText) });
		},
	});

	pi.registerTool({
		name: "runs_update",
		label: "Update run",
		description: "Update an existing .sh execution after explicit user confirmation.",
		parameters: SaveSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (!params.id) throw new Error("Run id is required for runs_update.");
			const ok = await ctx.ui.confirm(
				`Update run "${params.title}"?`,
				`Environment: ${params.environment}\nScope: ${params.scope}\nID: ${params.id}`,
			);
			if (!ok) return jsonResult({ cancelled: true });
			const paramsSchema = params.paramsJson ? JSON.parse(params.paramsJson) : undefined;
			const saved = getRunsManager().store.save({
				id: params.id,
				title: params.title,
				description: params.description ?? "",
				scope: params.scope,
				...(params.projectId ? { projectId: params.projectId } : {}),
				environment: params.environment,
				tag: params.tag ?? "automation",
				script: params.script,
				...(params.envText !== undefined ? { envText: params.envText } : {}),
				...(paramsSchema !== undefined ? { paramsSchema } : {}),
			});
			return jsonResult({ ...saved, envText: redactEnvText(saved.envText) });
		},
	});

	pi.registerTool({
		name: "runs_update_env",
		label: "Update run .env (non-sensitive only)",
		description:
			"Update a run's .env file with NON-SENSITIVE configuration values only, after explicit user confirmation. Never write secrets, tokens, or passwords.",
		parameters: UpdateEnvSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const ok = await ctx.ui.confirm(
				`Update .env for run "${params.id}"?`,
				`Only non-sensitive values should be updated by AI.\n\nPreview:\n${redactEnvText(params.envText).slice(0, 600)}`,
			);
			if (!ok) return jsonResult({ cancelled: true });
			const saved = getRunsManager().store.updateEnv(
				params.id,
				params.scope,
				params.envText,
				params.projectId,
			);
			return jsonResult({ id: saved.id, envText: redactEnvText(saved.envText) });
		},
	});

	pi.registerTool({
		name: "runs_delete",
		label: "Delete run",
		description: "Delete a reusable .sh execution after explicit user confirmation.",
		parameters: RefSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const ok = await ctx.ui.confirm(
				`Delete run "${params.id}"?`,
				`Scope: ${params.scope}. This deletes script.sh, .env, params.json, and history.`,
			);
			if (!ok) return jsonResult({ cancelled: true });
			getRunsManager().store.delete(params.id, params.scope, params.projectId);
			return jsonResult({ deleted: true, id: params.id });
		},
	});

	pi.registerTool({
		name: "runs_execute",
		label: "Execute run",
		description:
			"Execute a saved .sh run (or sub-script) after explicit user confirmation. Always warn clearly if environment is host.",
		parameters: ExecuteSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const manager = getRunsManager();
			const def = manager.store.get(params.id, params.scope, params.projectId);
			if (!def) throw new Error("Run not found.");
			const warn =
				def.environment === "host" ? "WARNING: Runs directly on HOST." : "Runs inside SANDBOX.";
			const ok = await ctx.ui.confirm(
				`Execute "${def.title}"?`,
				`${warn}${params.subScriptId ? `\nSub-script: ${params.subScriptId}` : ""}`,
			);
			if (!ok) return jsonResult({ cancelled: true });
			const workspaceId = workspaceIdAt(ctx.cwd) ?? "default";
			const execution = await manager.execute({
				id: def.id,
				scope: def.scope,
				...(def.projectId ? { projectId: def.projectId } : {}),
				workspaceId,
				...(params.subScriptId ? { subScriptId: params.subScriptId } : {}),
				...(params.params
					? {
							params: params.params as Record<string, string | number | boolean | null>,
						}
					: {}),
			});
			return jsonResult(execution);
		},
	});
}
