import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type {
	Ack,
	FileExecutableDetectionResult,
	FileExecutableEnvironment,
	FileExecutableEvent,
	FileExecutableInput,
	FileExecutableMatchResult,
	FileExecutableOutputEntry,
	FileExecutablePromptJob,
	FileExecutableRule,
	FileExecutableRun,
	FileExecutableUpdateResult,
	FileExecutionContext,
} from "@thinkrail/contracts";
import { CodedError } from "@thinkrail/shared/codedError";
import { resolveWorktreeFile } from "../fs";
import { loadWorkspaces } from "../persistence";
import {
	buildRuleCommand,
	buildRuleCwd,
	builtinFileExecutableRules,
	ensureRuleId,
	FILE_EXECUTABLES_REL_PATH,
	normalizeRuleInput,
	readSavedFileExecutableRules,
	uniqueRuleId,
	writeSavedFileExecutableRules,
} from "./rules";
import { detectExecutableExtensions, rulesMatchingFile } from "./scanner";

const MAX_RETAINED_RUNS = 30;
const MAX_OUTPUT_ENTRIES = 2_000;
const MAX_JOBS = 20;
const MAX_RULE_TEXT = 4_000;

type FileExecutablePublisher = (event: FileExecutableEvent) => void;

let publishEvent: FileExecutablePublisher | null = null;
export function setFileExecutablePublisher(publisher: FileExecutablePublisher | null): void {
	publishEvent = publisher;
}

function emit(event: FileExecutableEvent): void {
	publishEvent?.(event);
}

export type FileExecutableEnvironmentResolver = (
	workspaceId: string,
) => FileExecutableEnvironment | null;

let resolveEnvironment: FileExecutableEnvironmentResolver = () => null;
export function setFileExecutableEnvironmentResolver(
	fn: FileExecutableEnvironmentResolver | null,
): void {
	resolveEnvironment = fn ?? (() => null);
}

export interface FileExecutableSpawnProcess {
	stdout?: ReadableStream<Uint8Array>;
	stderr?: ReadableStream<Uint8Array>;
	exited: Promise<number>;
	kill: () => void;
}

export type FileExecutableSpawn = (options: {
	command: string;
	cwd: string;
	env: Record<string, string>;
	worktreeRoot: string;
}) => Promise<FileExecutableSpawnProcess>;

export type FileExecutableSpawnResolver = (
	workspaceId: string,
) => { sandbox: FileExecutableSpawn } | null;

export interface FileExecutableBrowserEnvContext {
	command: string;
	file: string;
	ruleName: string;
}

export interface FileExecutableBrowserEnv {
	env: Record<string, string>;
	release?: () => Promise<void>;
}

export type FileExecutableBrowserEnvResolver = (
	workspaceId: string,
	placement: "host" | "sandbox",
	context: FileExecutableBrowserEnvContext,
) => Promise<FileExecutableBrowserEnv | null>;

let resolveBrowserEnv: FileExecutableBrowserEnvResolver = async () => null;
export function setFileExecutableBrowserEnvResolver(
	fn: FileExecutableBrowserEnvResolver | null,
): void {
	resolveBrowserEnv = fn ?? (async () => null);
}

let resolveSandboxSpawn: FileExecutableSpawnResolver = () => null;
export function setFileExecutableSpawnResolver(fn: FileExecutableSpawnResolver | null): void {
	resolveSandboxSpawn = fn ?? (() => null);
}

export interface FileExecutableAnalysisOptions {
	model?: string;
	thinking?: string;
	extraParams?: Record<string, unknown>;
	acp?: import("@thinkrail/contracts").AcpModelSelection;
	acpOneShot?: (prompt: string) => Promise<string | null>;
}

export interface FileExecutableAnalysisRequest {
	prompt: string;
	rules: readonly FileExecutableRule[];
	builtinRules: readonly FileExecutableRule[];
	contextSummary: string;
	signal?: AbortSignal;
	onStep?: (step: string) => void;
	options?: FileExecutableAnalysisOptions;
}

export type FileExecutableAnalysisRunner = (
	workspaceId: string,
	request: FileExecutableAnalysisRequest,
) => Promise<{ text: string; steps?: string[] } | null>;

let runAnalysis: FileExecutableAnalysisRunner = async () => null;
export function setFileExecutableAnalysisRunner(fn: FileExecutableAnalysisRunner | null): void {
	runAnalysis = fn ?? (async () => null);
}

interface ActiveRun {
	run: FileExecutableRun;
	output: FileExecutableOutputEntry[];
	kill: (() => void) | null;
	abort: AbortController;
}

const runsByWorkspace = new Map<string, Map<string, ActiveRun>>();
const jobsByWorkspace = new Map<string, Map<string, JobState>>();

interface JobState {
	job: FileExecutablePromptJob;
	abort: AbortController;
}

function workspaceRoot(workspaceId: string): string {
	const found = loadWorkspaces().find((candidate) => candidate.id === workspaceId);
	if (!found) throw new Error(`Unknown workspace: ${workspaceId}`);
	return found.worktreePath;
}

function builtinRules(): FileExecutableRule[] {
	return builtinFileExecutableRules();
}

export function environmentFor(workspaceId: string): FileExecutableEnvironment {
	return (
		resolveEnvironment(workspaceId) ?? {
			workspaceId,
			sandboxActive: false,
			sandboxReady: false,
			defaultPlacement: "host",
			note: "Sandbox is not configured for this workspace; commands run on the host.",
		}
	);
}

function listRuns(workspaceId: string): ActiveRun[] {
	const map = runsByWorkspace.get(workspaceId);
	return map ? [...map.values()] : [];
}

function listJobs(workspaceId: string): FileExecutablePromptJob[] {
	const map = jobsByWorkspace.get(workspaceId);
	return map ? [...map.values()].map((entry) => entry.job) : [];
}

export function listFileExecutionContext(workspaceId: string): FileExecutionContext {
	workspaceRoot(workspaceId);
	const outputByRun: Record<string, FileExecutableOutputEntry[]> = {};
	const runs: FileExecutableRun[] = [];
	for (const active of listRuns(workspaceId)) {
		runs.push(active.run);
		outputByRun[active.run.id] = active.output;
	}
	const jobs = listJobs(workspaceId);
	return {
		workspaceId,
		environment: environmentFor(workspaceId),
		rules: readSavedFileExecutableRules(workspaceId),
		builtinRules: builtinRules(),
		runs,
		outputByRun,
		analysisJobs: jobs,
	};
}

function persistRules(
	workspaceId: string,
	rules: readonly FileExecutableRule[],
): FileExecutableRule[] {
	const written = writeSavedFileExecutableRules(workspaceId, rules);
	emit({ workspaceId, kind: "rules" });
	return written;
}

export function createFileExecutableRule(
	workspaceId: string,
	input: FileExecutableInput,
): FileExecutableUpdateResult {
	const rules = readSavedFileExecutableRules(workspaceId);
	const taken = new Set(rules.map((rule) => rule.id));
	const id = ensureRuleId(input, taken);
	const now = Date.now();
	const normalized = normalizeRuleInput({ ...input, id }, undefined);
	const rule: FileExecutableRule = {
		...normalized,
		id,
		createdAt: now,
		updatedAt: now,
	};
	const next = persistRules(workspaceId, [...rules, rule]);
	return { rule, rules: next };
}

export function updateFileExecutableRule(
	workspaceId: string,
	ruleId: string,
	patch: import("./rules").FileExecutableRuleInputPatch,
): FileExecutableUpdateResult {
	const rules = readSavedFileExecutableRules(workspaceId);
	const index = rules.findIndex((rule) => rule.id === ruleId);
	if (index < 0)
		throw new CodedError("FILE_EXECUTABLE_UNKNOWN", `Unknown executable rule: ${ruleId}`);
	const current = rules[index] as FileExecutableRule;
	const normalized = normalizeRuleInput(patch, current);
	const rule: FileExecutableRule = {
		...normalized,
		id: current.id,
		...(current.createdAt !== undefined ? { createdAt: current.createdAt } : {}),
		updatedAt: Date.now(),
	};
	const next = persistRules(
		workspaceId,
		rules.map((item, i) => (i === index ? rule : item)),
	);
	return { rule, rules: next };
}

export function deleteFileExecutableRule(
	workspaceId: string,
	ruleId: string,
): { rules: FileExecutableRule[] } {
	const rules = readSavedFileExecutableRules(workspaceId);
	const exists = rules.some((rule) => rule.id === ruleId);
	if (!exists)
		throw new CodedError("FILE_EXECUTABLE_UNKNOWN", `Unknown executable rule: ${ruleId}`);
	const next = persistRules(
		workspaceId,
		rules.filter((rule) => rule.id !== ruleId),
	);
	return { rules: next };
}

export function setFileExecutableRules(
	workspaceId: string,
	rules: readonly FileExecutableInput[],
): FileExecutableRule[] {
	const existing = readSavedFileExecutableRules(workspaceId);
	const taken = new Set<string>();
	const now = Date.now();
	const next: FileExecutableRule[] = [];
	for (const input of rules) {
		const id = input.id?.trim() ? ensureRuleId(input, taken) : uniqueRuleId(input.name, taken);
		taken.add(id);
		const previous = existing.find((rule) => rule.id === id);
		const normalized = normalizeRuleInput({ ...input, id }, previous);
		next.push({
			...normalized,
			id,
			createdAt: previous?.createdAt ?? now,
			updatedAt: now,
		});
	}
	return persistRules(workspaceId, next);
}

export async function detectWorkspaceExecutables(
	workspaceId: string,
	limit?: number,
): Promise<FileExecutableDetectionResult> {
	const root = workspaceRoot(workspaceId);
	const rules = readSavedFileExecutableRules(workspaceId);
	const builtins = builtinRules();
	const result = await detectExecutableExtensions(root, rules, builtins, limit ?? 100);
	return {
		...result,
		environment: environmentFor(workspaceId),
	};
}

function resolveFile(
	workspaceId: string,
	file: string,
): { abs: string; rel: string; root: string } {
	const root = workspaceRoot(workspaceId);
	const normalized = file.replaceAll("\\", "/").replace(/^\.\//, "");
	if (!normalized || normalized.startsWith("/") || normalized.split("/").includes("..")) {
		throw new CodedError("FILE_EXECUTABLE_INVALID", "File must be a workspace-relative path.");
	}
	const abs = resolveWorktreeFile(workspaceId, normalized);
	if (!existsSync(abs)) {
		throw new CodedError("FILE_EXECUTABLE_INVALID", `File not found: ${normalized}`);
	}
	return { abs, rel: normalized, root };
}

function effectivePlacement(
	rule: FileExecutableRule,
	environment: FileExecutableEnvironment,
	override?: "default" | "sandbox" | "host",
): "host" | "sandbox" {
	const requested = override ?? rule.placement ?? "default";
	if (requested === "host") return "host";
	if (requested === "sandbox") return environment.sandboxActive ? "sandbox" : "host";
	return environment.sandboxActive ? "sandbox" : "host";
}

export function matchFileExecutables(
	workspaceId: string,
	file: string,
): { matches: FileExecutableMatchResult[]; environment: FileExecutableEnvironment } {
	const { rel, root, abs } = resolveFile(workspaceId, file);
	const rules = readSavedFileExecutableRules(workspaceId);
	const builtins = builtinRules();
	const environment = environmentFor(workspaceId);
	const matches = rulesMatchingFile(rel, rules, builtins).map(({ rule, matchedBy }) => ({
		ruleId: rule.id,
		ruleName: rule.name,
		file: rel,
		matchedBy,
		commandPreview: buildRuleCommand(rule, {
			file: rel,
			absFile: abs,
			worktreeRoot: root,
		}),
		placement: rule.placement ?? "default",
		effectivePlacement: effectivePlacement(rule, environment),
	}));
	return { matches, environment };
}

function findRule(workspaceId: string, ruleId: string): FileExecutableRule {
	const saved = readSavedFileExecutableRules(workspaceId).find((rule) => rule.id === ruleId);
	if (saved) return saved;
	const builtin = builtinRules().find((rule) => rule.id === ruleId);
	if (builtin) return builtin;
	throw new CodedError("FILE_EXECUTABLE_UNKNOWN", `Unknown executable rule: ${ruleId}`);
}

function hostSpawn(options: {
	command: string;
	cwd: string;
	env: Record<string, string>;
}): FileExecutableSpawnProcess {
	const shell =
		process.platform === "win32" ? ["cmd", "/c", options.command] : ["sh", "-c", options.command];
	const proc = Bun.spawn(shell, {
		cwd: options.cwd,
		env: { ...process.env, ...options.env },
		stdout: "pipe",
		stderr: "pipe",
	});
	return {
		stdout: proc.stdout as unknown as ReadableStream<Uint8Array>,
		stderr: proc.stderr as unknown as ReadableStream<Uint8Array>,
		exited: proc.exited,
		kill: () => {
			try {
				proc.kill();
			} catch {}
		},
	};
}

function appendOutput(active: ActiveRun, stream: "stdout" | "stderr" | "system", text: string) {
	const entry: FileExecutableOutputEntry = {
		id: randomUUID(),
		runId: active.run.id,
		stream,
		text,
		at: Date.now(),
	};
	active.output.push(entry);
	if (active.output.length > MAX_OUTPUT_ENTRIES) {
		active.output.splice(0, active.output.length - MAX_OUTPUT_ENTRIES);
	}
	emit({
		workspaceId: active.run.workspaceId,
		kind: "output",
		runId: active.run.id,
		output: entry,
	});
}

function publishRun(active: ActiveRun) {
	emit({ workspaceId: active.run.workspaceId, kind: "run", run: active.run });
}

async function pump(
	stream: ReadableStream<Uint8Array> | undefined,
	active: ActiveRun,
	category: "stdout" | "stderr",
): Promise<void> {
	if (!stream) return;
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			const text = decoder.decode(value, { stream: true });
			if (text) appendOutput(active, category, text);
		}
	} catch {
		// Stream closed.
	} finally {
		try {
			reader.releaseLock();
		} catch {}
	}
}

function pruneRuns(workspaceId: string): void {
	const map = runsByWorkspace.get(workspaceId);
	if (!map || map.size <= MAX_RETAINED_RUNS) return;
	for (const [id, active] of map) {
		if (map.size <= MAX_RETAINED_RUNS) break;
		if (
			active.run.status === "exited" ||
			active.run.status === "error" ||
			active.run.status === "stopped"
		) {
			map.delete(id);
		}
	}
}

export async function runFileExecutable(
	workspaceId: string,
	options: { ruleId: string; file: string; placement?: "default" | "sandbox" | "host" },
): Promise<{ run: FileExecutableRun; environment: FileExecutableEnvironment }> {
	const { rel, root, abs } = resolveFile(workspaceId, options.file);
	const environment = environmentFor(workspaceId);
	const rule = findRule(workspaceId, options.ruleId);
	const placement = effectivePlacement(rule, environment, options.placement);
	if (placement === "sandbox" && !environment.sandboxActive) {
		throw new CodedError(
			"FILE_EXECUTABLE_INVALID",
			"Sandbox placement was requested but the sandbox is disabled for this workspace.",
		);
	}
	const command = buildRuleCommand(rule, { file: rel, absFile: abs, worktreeRoot: root });
	const cwd = buildRuleCwd(rule, { file: rel, absFile: abs, worktreeRoot: root });
	const run: FileExecutableRun = {
		id: randomUUID(),
		workspaceId,
		ruleId: rule.id,
		ruleName: rule.name,
		file: rel,
		command,
		cwd,
		placement,
		status: "starting",
		startedAt: Date.now(),
	};
	const active: ActiveRun = { run, output: [], kill: null, abort: new AbortController() };
	let map = runsByWorkspace.get(workspaceId);
	if (!map) {
		map = new Map();
		runsByWorkspace.set(workspaceId, map);
	}
	map.set(run.id, active);
	pruneRuns(workspaceId);
	publishRun(active);
	let browserEnvRelease: (() => Promise<void>) | undefined;
	try {
		const spawner = placement === "sandbox" ? resolveSandboxSpawn(workspaceId)?.sandbox : undefined;
		if (placement === "sandbox" && !spawner) {
			throw new CodedError(
				"FILE_EXECUTABLE_INVALID",
				"The sandbox spawner is unavailable for this workspace; choose host placement or start the sandbox.",
			);
		}
		const browserEnv = await resolveBrowserEnv(workspaceId, placement, {
			command,
			file: rel,
			ruleName: rule.name,
		}).catch(() => null);
		browserEnvRelease = browserEnv?.release;
		const env = { ...(browserEnv?.env ?? {}), ...(rule.env ?? {}) };
		const proc = spawner
			? await spawner({
					command,
					cwd,
					env,
					worktreeRoot: root,
				})
			: hostSpawn({ command, cwd, env });
		if (active.abort.signal.aborted) {
			proc.kill();
		}
		active.kill = () => proc.kill();
		active.run = { ...active.run, status: "running" };
		publishRun(active);
		appendOutput(active, "system", `$ (${placement}) ${command}\n`);
		if (env.THINKRAIL_BROWSER_CDP_URL) {
			appendOutput(
				active,
				"system",
				`Integrated browser CDP (${placement}): ${env.THINKRAIL_BROWSER_CDP_URL}\n`,
			);
		}
		void Promise.all([
			pump(proc.stdout, active, "stdout"),
			pump(proc.stderr, active, "stderr"),
			proc.exited.then((code) => {
				if (active.run.status === "stopped") return;
				active.run = {
					...active.run,
					status: code === 0 ? "exited" : "error",
					exitCode: code,
					finishedAt: Date.now(),
					...(code === 0 ? {} : { error: `Process exited with code ${code}` }),
				};
				appendOutput(active, "system", `Process exited with code ${code}\n`);
				publishRun(active);
			}),
		])
			.catch((error: unknown) => {
				active.run = {
					...active.run,
					status: "error",
					finishedAt: Date.now(),
					error: error instanceof Error ? error.message : String(error),
				};
				publishRun(active);
			})
			.finally(() => {
				void browserEnvRelease?.().catch(() => {});
			});
	} catch (error) {
		void browserEnvRelease?.().catch(() => {});
		active.run = {
			...active.run,
			status: "error",
			finishedAt: Date.now(),
			error: error instanceof Error ? error.message : String(error),
		};
		appendOutput(active, "stderr", `${active.run.error ?? "Failed to start process"}\n`);
		publishRun(active);
	}
	return { run: active.run, environment };
}

export async function stopFileExecutable(
	workspaceId: string,
	runId?: string,
	stopAll = false,
): Promise<Ack> {
	const map = runsByWorkspace.get(workspaceId);
	if (map) {
		for (const active of map.values()) {
			if (runId && !stopAll && active.run.id !== runId) continue;
			if (active.run.status !== "running" && active.run.status !== "starting") continue;
			active.abort.abort();
			active.kill?.();
			active.run = {
				...active.run,
				status: "stopped",
				finishedAt: Date.now(),
			};
			publishRun(active);
		}
	}
	return { ok: true };
}

export function clearFileExecutableOutput(workspaceId: string, runId?: string): Ack {
	const map = runsByWorkspace.get(workspaceId);
	if (map) {
		for (const active of map.values()) {
			if (runId && active.run.id !== runId) continue;
			active.output.length = 0;
		}
		if (!runId) map.clear();
	}
	return { ok: true };
}

export function removeWorkspaceFileExecutables(workspaceId: string): void {
	for (const active of runsByWorkspace.get(workspaceId)?.values() ?? []) {
		active.abort.abort();
		active.kill?.();
	}
	for (const state of jobsByWorkspace.get(workspaceId)?.values() ?? []) {
		state.abort.abort();
	}
	runsByWorkspace.delete(workspaceId);
	jobsByWorkspace.delete(workspaceId);
}

function buildContextSummary(workspaceId: string): string {
	const root = workspaceRoot(workspaceId);
	const saved = readSavedFileExecutableRules(workspaceId);
	const lines: string[] = [];
	lines.push(`Workspace root: ${root}`);
	lines.push(`Saved rules: ${saved.length}`);
	for (const rule of saved.slice(0, 40)) {
		lines.push(
			`- ${rule.id}: ${rule.name} (${rule.extension ? `ext ${rule.extension}` : `regex ${rule.regex ?? ""}`}) => ${rule.command}`,
		);
	}
	lines.push(
		`Debug targets live in .thinkrail/debug.json (not here). Executable rules live in ${FILE_EXECUTABLES_REL_PATH} and only run single files.`,
	);
	return lines.join("\n");
}

function parseJobJson(raw: string): {
	rules: FileExecutableInput[];
	summary?: string;
} | null {
	let text = raw.trim();
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
	if (fenced?.[1]) text = fenced[1].trim();
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start < 0 || end <= start) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(text.slice(start, end + 1));
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const obj = parsed as { rules?: unknown; summary?: unknown };
	if (!Array.isArray(obj.rules)) return null;
	const rules: FileExecutableInput[] = [];
	for (const item of obj.rules.slice(0, 50)) {
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const raw = item as Record<string, unknown>;
		if (typeof raw.name !== "string" || typeof raw.command !== "string") continue;
		const rule: FileExecutableInput = {
			name: raw.name,
			command: raw.command,
			...(typeof raw.description === "string" ? { description: raw.description } : {}),
			...(typeof raw.extension === "string" ? { extension: raw.extension } : {}),
			...(typeof raw.regex === "string" ? { regex: raw.regex } : {}),
			...(Array.isArray(raw.args) ? { args: raw.args.map(String) } : {}),
			...(typeof raw.cwd === "string" ? { cwd: raw.cwd } : {}),
			...(raw.env && typeof raw.env === "object" && !Array.isArray(raw.env)
				? {
						env: Object.fromEntries(
							Object.entries(raw.env as Record<string, unknown>).filter(
								(pair): pair is [string, string] => typeof pair[1] === "string",
							),
						),
					}
				: {}),
			...(raw.placement === "default" || raw.placement === "sandbox" || raw.placement === "host"
				? { placement: raw.placement }
				: {}),
			...(typeof raw.enabled === "boolean" ? { enabled: raw.enabled } : {}),
		};
		rules.push(rule);
	}
	return {
		rules,
		...(typeof obj.summary === "string" ? { summary: obj.summary.slice(0, MAX_RULE_TEXT) } : {}),
	};
}

function upsertAnalyzedRules(
	workspaceId: string,
	proposed: readonly FileExecutableInput[],
	source: "ai" | "prompt",
): { created: number; updated: number } {
	const existing = readSavedFileExecutableRules(workspaceId);
	const taken = new Set(existing.map((rule) => rule.id));
	const next = [...existing];
	let created = 0;
	let updated = 0;
	const now = Date.now();
	for (const candidate of proposed) {
		let extension: string | undefined;
		try {
			extension = candidate.extension
				? normalizeRuleInput({
						name: candidate.name,
						command: candidate.command,
						extension: candidate.extension,
					}).extension
				: undefined;
		} catch {
			continue;
		}
		const regex = candidate.regex?.trim();
		const matchIndex = next.findIndex((rule) => {
			if (candidate.id && rule.id === candidate.id) return true;
			if (extension && rule.extension === extension && !rule.regex) return true;
			if (regex && rule.regex === regex && !rule.extension) return true;
			return false;
		});
		if (matchIndex >= 0) {
			const previous = next[matchIndex] as FileExecutableRule;
			const normalized = normalizeRuleInput(
				{ ...candidate, enabled: candidate.enabled ?? previous.enabled },
				previous,
			);
			next[matchIndex] = {
				...normalized,
				id: previous.id,
				source,
				...(previous.createdAt !== undefined ? { createdAt: previous.createdAt } : {}),
				updatedAt: now,
			};
			updated++;
			continue;
		}
		const id = uniqueRuleId(candidate.name, taken);
		taken.add(id);
		const normalized = normalizeRuleInput({ ...candidate, id }, undefined);
		next.push({
			...normalized,
			id,
			source,
			createdAt: now,
			updatedAt: now,
		});
		created++;
	}
	if (created > 0 || updated > 0) persistRules(workspaceId, next);
	return { created, updated };
}

async function invokeAnalysis(
	workspaceId: string,
	request: FileExecutableAnalysisRequest,
): Promise<{ text: string; steps?: string[] } | null> {
	const oneShot = request.options?.acpOneShot;
	if (oneShot) {
		const text = await oneShot(request.prompt);
		return text ? { text, steps: ["acp one-shot"] } : null;
	}
	return runAnalysis(workspaceId, request);
}

const ANALYSIS_SYSTEM = [
	"You maintain ThinkRail workspace executable rules (not run/debug targets).",
	"A rule matches a single workspace file by extension (e.g. .cs, .js) or by path regex and renders a shell command with tokens: {{file}}, {{dir}}, {{name}}, {{stem}}, {{ext}}, {{absFile}}, {{python}}.",
	"Rules match scripts/files only; never produce background server configurations.",
	"Use the available read-only workspace tools (public listing, grep/find and file reads) to inspect only the files needed to understand the requested pattern; never read every file.",
	'Reply ONLY with JSON: {"summary": string, "rules": [{"name", "description", "extension" or "regex", "command", "args", "cwd", "env", "placement": "default"|"sandbox"|"host", "enabled": boolean}]}.',
].join("\n");

export async function runFileExecutableAnalysis(
	workspaceId: string,
	prompt: string,
	options?: FileExecutableAnalysisOptions,
): Promise<{ job: FileExecutablePromptJob; rules: FileExecutableRule[] }> {
	const trimmed = prompt.trim();
	if (!trimmed) throw new CodedError("FILE_EXECUTABLE_INVALID", "Prompt is required.");
	const rules = readSavedFileExecutableRules(workspaceId);
	const startedAt = Date.now();
	const summary = buildContextSummary(workspaceId);
	const output = await invokeAnalysis(workspaceId, {
		prompt: `${ANALYSIS_SYSTEM}\n\n${summary}\n\nUser request:\n${trimmed}`,
		rules,
		builtinRules: builtinRules(),
		contextSummary: summary,
		...(options ? { options } : {}),
	});
	const parsed = output?.text ? parseJobJson(output.text) : null;
	if (!parsed) {
		const failed: FileExecutablePromptJob = {
			id: randomUUID(),
			workspaceId,
			prompt: trimmed,
			status: "failed",
			createdAt: startedAt,
			updatedAt: Date.now(),
			createdRules: 0,
			updatedRules: 0,
			error: "The model did not return executable rules.",
			...(output?.steps ? { steps: output.steps } : {}),
		};
		return { job: failed, rules };
	}
	const counts = upsertAnalyzedRules(workspaceId, parsed.rules, "prompt");
	const job: FileExecutablePromptJob = {
		id: randomUUID(),
		workspaceId,
		prompt: trimmed,
		status: "completed",
		createdAt: startedAt,
		updatedAt: Date.now(),
		createdRules: counts.created,
		updatedRules: counts.updated,
		...(parsed.summary ? { summary: parsed.summary } : {}),
		...(output?.steps ? { steps: output.steps } : {}),
	};
	return { job, rules: readSavedFileExecutableRules(workspaceId) };
}

export function startFileExecutableAnalysisJob(
	workspaceId: string,
	prompt: string,
	options?: FileExecutableAnalysisOptions,
): { job: FileExecutablePromptJob } {
	const trimmed = prompt.trim();
	if (!trimmed) throw new CodedError("FILE_EXECUTABLE_INVALID", "Prompt is required.");
	let map = jobsByWorkspace.get(workspaceId);
	if (!map) {
		map = new Map();
		jobsByWorkspace.set(workspaceId, map);
	}
	const now = Date.now();
	const job: FileExecutablePromptJob = {
		id: randomUUID(),
		workspaceId,
		prompt: trimmed,
		status: "queued",
		createdAt: now,
		updatedAt: now,
		createdRules: 0,
		updatedRules: 0,
	};
	const state: JobState = { job, abort: new AbortController() };
	map.set(job.id, state);
	while (map.size > MAX_JOBS) {
		const oldest = map.keys().next().value;
		if (oldest === undefined || oldest === job.id) break;
		map.delete(oldest);
	}
	const publish = () => {
		state.job = { ...state.job, updatedAt: Date.now() };
		emit({ workspaceId, kind: "job", job: state.job });
	};
	publish();
	const steps: string[] = [];
	void (async () => {
		state.job = { ...state.job, status: "running" };
		publish();
		try {
			const rules = readSavedFileExecutableRules(workspaceId);
			const summary = buildContextSummary(workspaceId);
			const output = await invokeAnalysis(workspaceId, {
				prompt: `${ANALYSIS_SYSTEM}\n\n${summary}\n\nUser request:\n${trimmed}`,
				rules,
				builtinRules: builtinRules(),
				contextSummary: summary,
				signal: state.abort.signal,
				onStep: (step) => {
					steps.push(step);
					state.job = { ...state.job, steps: steps.slice(-20) };
					publish();
				},
				...(options ? { options } : {}),
			});
			if (state.abort.signal.aborted) {
				state.job = {
					...state.job,
					status: "cancelled",
					error: "Cancelled",
					steps: steps.slice(-20),
				};
				publish();
				return;
			}
			const parsed = output?.text ? parseJobJson(output.text) : null;
			if (!parsed) {
				state.job = {
					...state.job,
					status: "failed",
					error: "The model did not return executable rules.",
					steps: steps.slice(-20),
					...(output?.steps ? { steps: output.steps.slice(-20) } : {}),
				};
				publish();
				return;
			}
			const counts = upsertAnalyzedRules(workspaceId, parsed.rules, "prompt");
			state.job = {
				...state.job,
				status: "completed",
				createdRules: counts.created,
				updatedRules: counts.updated,
				...(parsed.summary ? { summary: parsed.summary } : {}),
				steps: (output?.steps ?? steps).slice(-20),
			};
			publish();
		} catch (error) {
			if (state.abort.signal.aborted) {
				state.job = {
					...state.job,
					status: "cancelled",
					error: "Cancelled",
					steps: steps.slice(-20),
				};
			} else {
				state.job = {
					...state.job,
					status: "failed",
					error: error instanceof Error ? error.message : String(error),
					steps: steps.slice(-20),
				};
			}
			publish();
		}
	})();
	return { job: state.job };
}

export function cancelFileExecutableAnalysisJob(workspaceId: string, jobId: string): Ack {
	const state = jobsByWorkspace.get(workspaceId)?.get(jobId);
	if (state) {
		state.abort.abort();
		state.job = {
			...state.job,
			status: "cancelled",
			error: "Cancelled",
			updatedAt: Date.now(),
		};
		emit({ workspaceId, kind: "job", job: state.job });
	}
	return { ok: true };
}
