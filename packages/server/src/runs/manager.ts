import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import {
	isRunParamVisible,
	type RunDefinition,
	type RunDraft,
	type RunExecutionRecord,
	type RunOutputEvent,
	type RunParamsSchema,
	type RunReportConfig,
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
	generateReport?: (input: {
		workspaceId: string;
		cwd: string;
		prompt: string;
		run: RunDefinition;
		record: RunExecutionRecord;
	}) => Promise<string>;
}

function formatMs(ms?: number): string {
	if (ms === undefined) return "—";
	return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function tailLines(text: string, maxLines = 45): string {
	const lines = text.trimEnd().split(/\r?\n/);
	if (lines.length <= maxLines) return lines.join("\n");
	return `...\n${lines.slice(-maxLines).join("\n")}`;
}

export function buildStaticRunReport(
	run: RunDefinition,
	record: RunExecutionRecord,
	cwd: string,
	config: RunReportConfig,
): string {
	if (config.sourceFile?.trim()) {
		const root = resolve(cwd);
		const target = resolve(root, config.sourceFile.trim());
		if ((target === root || target.startsWith(`${root}${sep}`)) && existsSync(target)) {
			try {
				return readFileSync(target, "utf8").slice(0, RUN_OUTPUT_LIMIT_BYTES);
			} catch {}
		}
	}
	const rows = [
		`| Campo | Valor |`,
		`| --- | --- |`,
		`| Estado | **${record.state}** |`,
		`| Exit code | \`${record.exitCode ?? "—"}\` |`,
		`| Duración | ${formatMs(record.durationMs)} |`,
		`| Entorno | \`${record.environment}\` |`,
		...(record.subScriptId ? [`| Sub-script | \`${record.subScriptId}\` |`] : []),
	];
	const parts: string[] = [`## ${run.title} — ${record.state}`, "", ...rows];
	const paramEntries = Object.entries(record.paramsSummary);
	if (paramEntries.length > 0) {
		parts.push("", "### Parámetros", ...paramEntries.map(([k, v]) => `- \`${k}\`: \`${v}\``));
	}
	if (config.depth === "advanced") {
		const outcomeLabel = record.state === "succeeded" ? "OK" : record.state;
		parts.push(
			"",
			"```mermaid",
			"flowchart LR",
			`  Start["Inicio"] --> Env["${record.environment}"] --> End["${outcomeLabel} (${formatMs(record.durationMs)})"]`,
			"```",
		);
	}
	if (record.output.trim()) {
		parts.push(
			"",
			"### Salida",
			"```text",
			tailLines(record.output, config.depth === "advanced" ? 80 : 35),
			"```",
		);
	}
	return `${parts.join("\n")}\n`;
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg)$/i;
const OUTPUT_URL_RE = /\bhttps?:\/\/[^\s<>()[\]"'`]+/gi;
const OUTPUT_IMAGE_PATH_RE =
	/(?:file:\/\/|\/|\.\.?\/|[A-Za-z0-9._-]+\/)[A-Za-z0-9._/\\-]+\.(?:png|jpe?g|webp|gif|svg)\b/gi;

function trimTrailingPunctuation(raw: string): string {
	return raw.replace(/[.,;:!?)'"\]]+$/, "");
}

export function extractRunOutputMediaHints(
	output: string,
	cwd?: string,
): { images: string[]; urls: string[] } {
	const images = new Set<string>();
	const urls = new Set<string>();
	const root = cwd ? resolve(cwd) : null;

	for (const match of output.matchAll(OUTPUT_URL_RE)) {
		const candidate = trimTrailingPunctuation(match[0]);
		if (!candidate) continue;
		const cleanPath = candidate.split(/[?#]/)[0] ?? candidate;
		if (IMAGE_EXT_RE.test(cleanPath)) {
			if (images.size < 12) images.add(candidate);
		} else if (urls.size < 12) {
			urls.add(candidate);
		}
	}

	for (const match of output.matchAll(OUTPUT_IMAGE_PATH_RE)) {
		if (images.size >= 12) break;
		const raw = trimTrailingPunctuation(match[0]);
		if (!raw || /^https?:\/\//i.test(raw)) continue;
		const cleaned = raw.replace(/^file:\/\//i, "");
		if (root) {
			const resolved = resolve(root, cleaned);
			const inside = resolved === root || resolved.startsWith(`${root}${sep}`);
			if (inside && existsSync(resolved)) {
				const rel = relative(root, resolved).split(sep).join("/");
				if (rel && !rel.startsWith("..")) {
					images.add(rel);
					continue;
				}
			}
			if (cleaned.startsWith("/")) continue;
		}
		if (!cleaned.startsWith("..")) {
			images.add(cleaned.replace(/^\.\//, ""));
		}
	}

	return { images: [...images], urls: [...urls] };
}

export function buildReportAiPrompt(
	run: RunDefinition,
	record: RunExecutionRecord,
	config: RunReportConfig,
	cwd?: string,
): string {
	const styleRule =
		config.depth === "advanced"
			? "Write a focused, concise Markdown report (executive headline, compact results table, 1 small Mermaid diagram ONLY if it clarifies flow/results, and short action items). Avoid filler or long prose."
			: "Write a very short, direct-to-the-point Markdown report (max ~15 lines: status headline, compact key bullets or mini table, no filler text).";
	const mediaRule =
		"If the execution output references screenshots/images (workspace paths or image URLs), embed them with standard Markdown `![short caption](path-or-url)` (never base64). If it contains relevant URLs, include them as clickable Markdown links `[label](url)`.";
	const custom = config.aiPrompt?.trim()
		? `\nAdditional report instructions:\n${config.aiPrompt.trim()}\n`
		: "";
	const media = extractRunOutputMediaHints(record.output || "", cwd);
	const mediaHints: string[] = [];
	if (media.images.length > 0) {
		mediaHints.push(
			"Detected image/screenshot paths or URLs from output (embed relevant ones with `![caption](path)`):",
			...media.images.map((item) => `- ${item}`),
		);
	}
	if (media.urls.length > 0) {
		mediaHints.push(
			"Detected URLs from output (include relevant ones as `[label](url)`):",
			...media.urls.map((item) => `- ${item}`),
		);
	}
	return [
		"You summarize ThinkRail script execution results as clean, minimal Markdown.",
		"Return ONLY the Markdown report (no extra preamble).",
		styleRule,
		mediaRule,
		custom,
		`Run title: ${run.title}`,
		`Environment: ${record.environment}`,
		`State: ${record.state}`,
		`Exit code: ${record.exitCode ?? "unknown"}`,
		`Duration: ${formatMs(record.durationMs)}`,
		...(Object.keys(record.paramsSummary).length > 0
			? [`Params (masked): ${JSON.stringify(record.paramsSummary)}`]
			: []),
		...(mediaHints.length > 0 ? ["", ...mediaHints] : []),
		"",
		"Execution output:",
		tailLines(record.output || "(empty output)", 160),
	].join("\n");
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
			this.trackProcess(proc, record, def, input.workspaceId, cwd);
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
		this.trackProcess(proc, record, def, input.workspaceId, cwd);
		return record;
	}

	private finalizeReport(
		def: RunDefinition,
		record: RunExecutionRecord,
		workspaceId: string,
		cwd: string,
	): void {
		const config = def.reportConfig;
		if (!config?.enabled) return;
		const persistMarkdown = (markdown: string) => {
			const bounded = markdown.trim().slice(0, RUN_OUTPUT_LIMIT_BYTES);
			record.reportMarkdown = bounded;
			record.reportStatus = "ready";
			if (config.format === "file") {
				record.reportPath = this.store.saveExecutionReport(
					def.id,
					def.scope,
					record.executionId,
					`${bounded}\n`,
					def.projectId,
				);
			}
			this.store.recordExecution(record, def.scope, def.projectId);
			this.options.onState?.({ ...record });
		};
		if (config.mode === "ai" && this.options.generateReport) {
			record.reportStatus = "generating";
			this.store.recordExecution(record, def.scope, def.projectId);
			this.options.onState?.({ ...record });
			const prompt = buildReportAiPrompt(def, record, config, cwd);
			void this.options
				.generateReport({ workspaceId, cwd, prompt, run: def, record })
				.then((md) => {
					if (!md.trim()) throw new Error("AI report returned empty content.");
					persistMarkdown(md);
				})
				.catch((error) => {
					record.reportStatus = "failed";
					record.reportError = error instanceof Error ? error.message : String(error);
					this.store.recordExecution(record, def.scope, def.projectId);
					this.options.onState?.({ ...record });
				});
			return;
		}
		persistMarkdown(buildStaticRunReport(def, record, cwd, config));
	}

	private trackProcess(
		proc: ReturnType<typeof Bun.spawn>,
		record: RunExecutionRecord,
		def: RunDefinition,
		workspaceId: string,
		cwd: string,
	): void {
		const { scope, projectId } = def;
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
				this.finalizeReport(def, record, workspaceId, cwd);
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
				this.finalizeReport(def, record, workspaceId, cwd);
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
