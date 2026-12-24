import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
	isRunParamVisible,
	type RunDefinition,
	type RunDraft,
	type RunExecutionRecord,
	type RunOutputEvent,
	type RunParamsSchema,
	type RunScope,
} from "@thinkrail/contracts";
import { logger } from "../log";
import { defaultRunsStore, parseEnvText, RUN_OUTPUT_LIMIT_BYTES, type RunsStore } from "./store";

const log = logger("runs");

export interface RunsManagerOptions {
	store?: RunsStore;
	resolveWorkspaceCwd?: (workspaceId: string) => string | null;
	onOutput?: (event: RunOutputEvent) => void;
	onState?: (record: RunExecutionRecord) => void;
	onDraft?: (draft: RunDraft) => void;
	resolveSandboxContainer?: (workspaceId: string) => Promise<string | null>;
}

export function validateRunParams(
	schema: RunParamsSchema | null,
	input: Record<string, string | number | boolean | null> = {},
): { env: Record<string, string>; summary: Record<string, string> } {
	const env: Record<string, string> = {};
	const summary: Record<string, string> = {};
	if (!schema) return { env, summary };
	const resolvedValues: Record<string, string | number | boolean | null> = {};
	for (const field of schema.fields) {
		resolvedValues[field.key] =
			field.key in input ? (input[field.key] ?? null) : (field.defaultValue ?? null);
	}
	for (const field of schema.fields) {
		if (!isRunParamVisible(field, resolvedValues, schema.fields)) {
			continue;
		}
		const raw = resolvedValues[field.key];
		if (raw === null || raw === undefined || raw === "") {
			if (field.required) {
				throw new Error(`Missing required parameter: ${field.title || field.key}`);
			}
			continue;
		}
		const stringVal = String(raw);
		if (
			(field.type === "select" || field.type === "autocomplete") &&
			field.options &&
			field.options.length > 0
		) {
			if (!field.options.some((opt) => opt.value === stringVal)) {
				throw new Error(`Invalid option for ${field.title || field.key}`);
			}
		} else if (field.type === "multiselect" && field.options && field.options.length > 0) {
			const sep = field.separator ?? ",";
			const parts = stringVal
				.split(sep)
				.map((part) => part.trim())
				.filter(Boolean);
			if (parts.length === 0 && field.required) {
				throw new Error(`Missing required parameter: ${field.title || field.key}`);
			}
			const allowed = new Set(field.options.map((opt) => opt.value));
			for (const part of parts) {
				if (!allowed.has(part)) {
					throw new Error(`Invalid option "${part}" for ${field.title || field.key}`);
				}
			}
		} else if (field.type === "pairs" && field.required) {
			const trimmed = stringVal.trim();
			if (!trimmed || trimmed === "[]") {
				throw new Error(`Missing required parameter: ${field.title || field.key}`);
			}
		}
		env[field.key] = stringVal;
		summary[field.key] = field.type === "secret" ? "***" : stringVal;
	}
	return { env, summary };
}

function resolveBashExecutable(): string {
	const fromPath = Bun.which("bash");
	if (fromPath) return fromPath;
	for (const candidate of ["/bin/bash", "/usr/bin/bash", "/opt/homebrew/bin/bash"]) {
		if (existsSync(candidate)) return candidate;
	}
	return "bash";
}

interface ActiveExecution {
	record: RunExecutionRecord;
	scope: RunScope;
	projectId?: string;
	proc: ReturnType<typeof Bun.spawn>;
	stopped: boolean;
}

export class RunsManager {
	readonly store: RunsStore;
	private readonly options: RunsManagerOptions;
	private readonly active = new Map<string, ActiveExecution>();
	private readonly drafts = new Map<string, RunDraft>();

	constructor(options: RunsManagerOptions = {}) {
		this.store = options.store ?? defaultRunsStore();
		this.options = options;
	}

	getDraft(draftId: string): RunDraft | null {
		return this.drafts.get(draftId) ?? null;
	}

	setDraft(draft: RunDraft): void {
		this.drafts.set(draft.draftId, draft);
		this.options.onDraft?.(draft);
	}

	discardDraft(draftId: string): void {
		this.drafts.delete(draftId);
	}

	async execute(input: {
		id: string;
		scope: RunScope;
		projectId?: string;
		workspaceId: string;
		subScriptId?: string;
		params?: Record<string, string | number | boolean | null>;
	}): Promise<RunExecutionRecord> {
		const def: RunDefinition | null = this.store.get(input.id, input.scope, input.projectId);
		if (!def) throw new Error("Run not found.");
		const cwd = this.options.resolveWorkspaceCwd?.(input.workspaceId) ?? process.cwd();
		const { env: paramEnv, summary: paramsSummary } = validateRunParams(
			def.paramsSchema,
			input.params,
		);
		const parentEnv = parseEnvText(def.envText);
		const mergedVars: Record<string, string> = {
			...parentEnv,
			...paramEnv,
			THINKRAIL_RUN_ID: def.id,
			THINKRAIL_RUN_ENV: def.environment,
		};

		const selectedSubId =
			input.subScriptId ||
			(def.paramsSchema?.subScriptField ? paramEnv[def.paramsSchema.subScriptField] : undefined);
		const targetScript = selectedSubId
			? this.store.subScriptPath(def.id, def.scope, selectedSubId, def.projectId)
			: this.store.scriptPath(def.id, def.scope, def.projectId);
		if (!existsSync(targetScript)) {
			throw new Error(
				selectedSubId ? `Sub-script "${selectedSubId}" not found.` : "script.sh not found.",
			);
		}

		const executionId = randomUUID();
		const startedAt = Date.now();
		const record: RunExecutionRecord = {
			executionId,
			runId: def.id,
			state: "running",
			startedAt,
			environment: def.environment,
			...(selectedSubId ? { subScriptId: selectedSubId } : {}),
			paramsSummary,
			output: "",
		};

		let cmd: string[];
		let spawnEnv: Record<string, string>;
		if (def.environment === "sandbox") {
			const container = await this.options.resolveSandboxContainer?.(input.workspaceId);
			if (!container) {
				throw new Error("Sandbox container is not running for this workspace.");
			}
			const envArgs: string[] = [];
			for (const [k, v] of Object.entries(mergedVars)) {
				envArgs.push("-e", `${k}=${v}`);
			}
			const scriptContent = selectedSubId
				? (def.subScripts.find((s) => s.id === selectedSubId)?.script ?? "")
				: def.script;
			cmd = ["docker", "exec", "-i", "-w", cwd, ...envArgs, container, "bash", "-s"];
			spawnEnv = { ...process.env } as Record<string, string>;
			const proc = Bun.spawn(cmd, {
				cwd,
				env: spawnEnv,
				stdin: new Response(scriptContent),
				stdout: "pipe",
				stderr: "pipe",
			});
			this.trackProcess(proc, record, def.scope, def.projectId);
			return record;
		}

		const bash = resolveBashExecutable();
		cmd = [bash, targetScript];
		spawnEnv = { ...(process.env as Record<string, string>), ...mergedVars };
		const proc = Bun.spawn(cmd, {
			cwd,
			env: spawnEnv,
			stdout: "pipe",
			stderr: "pipe",
		});
		this.trackProcess(proc, record, def.scope, def.projectId);
		return record;
	}

	private trackProcess(
		proc: ReturnType<typeof Bun.spawn>,
		record: RunExecutionRecord,
		scope: RunScope,
		projectId?: string,
	): void {
		const active: ActiveExecution = {
			record,
			scope,
			...(projectId ? { projectId } : {}),
			proc,
			stopped: false,
		};
		this.active.set(record.executionId, active);
		this.store.recordExecution(record, scope, projectId);
		this.options.onState?.({ ...record });

		const append = (stream: "stdout" | "stderr", chunk: string) => {
			if (!chunk) return;
			this.options.onOutput?.({
				executionId: record.executionId,
				runId: record.runId,
				stream,
				chunk,
			});
			if (record.output.length < RUN_OUTPUT_LIMIT_BYTES) {
				const remaining = RUN_OUTPUT_LIMIT_BYTES - record.output.length;
				if (chunk.length <= remaining) {
					record.output += chunk;
				} else {
					record.output += chunk.slice(0, remaining);
					record.outputTruncated = true;
				}
			} else {
				record.outputTruncated = true;
			}
		};

		const readStream = async (
			stream: ReadableStream<Uint8Array> | number | null | undefined,
			kind: "stdout" | "stderr",
		) => {
			if (!stream || typeof stream === "number") return;
			const reader = stream.getReader();
			const decoder = new TextDecoder();
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					append(kind, decoder.decode(value, { stream: true }));
				}
				const tail = decoder.decode();
				if (tail) append(kind, tail);
			} catch {}
		};

		void Promise.all([
			readStream(proc.stdout, "stdout"),
			readStream(proc.stderr, "stderr"),
			proc.exited,
		])
			.then(([, , exitCode]) => {
				const finishedAt = Date.now();
				record.exitCode = exitCode;
				record.finishedAt = finishedAt;
				record.durationMs = finishedAt - record.startedAt;
				record.state = active.stopped ? "stopped" : exitCode === 0 ? "succeeded" : "failed";
				this.active.delete(record.executionId);
				this.store.recordExecution(record, scope, projectId);
				this.options.onState?.({ ...record });
			})
			.catch((error) => {
				log.warn("run execution stream failed", { error: String(error) });
				const finishedAt = Date.now();
				record.finishedAt = finishedAt;
				record.durationMs = finishedAt - record.startedAt;
				record.state = active.stopped ? "stopped" : "failed";
				this.active.delete(record.executionId);
				this.store.recordExecution(record, scope, projectId);
				this.options.onState?.({ ...record });
			});
	}

	stop(executionId: string): boolean {
		const active = this.active.get(executionId);
		if (!active) return false;
		active.stopped = true;
		try {
			active.proc.kill("SIGTERM");
		} catch {}
		setTimeout(() => {
			if (this.active.has(executionId)) {
				try {
					active.proc.kill("SIGKILL");
				} catch {}
			}
		}, 1_000);
		return true;
	}
}
