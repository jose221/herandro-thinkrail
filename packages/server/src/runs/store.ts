import { createHash, randomUUID } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import type {
	RunDefinition,
	RunEnvironment,
	RunExecutionRecord,
	RunListResult,
	RunParamsSchema,
	RunReportConfig,
	RunScope,
	RunSubScript,
} from "@thinkrail/contracts";
import { dataDir } from "../persistence";

export const RUN_HISTORY_LIMIT = 20;
export const RUN_OUTPUT_LIMIT_BYTES = 64 * 1024;

const SENSITIVE_KEY_RE =
	/(secret|token|password|passwd|api[_-]?key|private[_-]?key|credential|auth)/i;

interface RunMeta {
	id: string;
	title: string;
	description: string;
	scope: RunScope;
	projectId?: string;
	environment: RunEnvironment;
	tag: string;
	createdAt: number;
	updatedAt: number;
	subScripts?: Array<{ id: string; title: string; description?: string }>;
	reportConfig?: RunReportConfig | null;
}

export interface SaveRunInput {
	id?: string;
	title: string;
	description: string;
	scope: RunScope;
	projectId?: string;
	environment: RunEnvironment;
	tag: string;
	script: string;
	envText?: string;
	paramsSchema?: RunParamsSchema | null;
	subScripts?: RunSubScript[];
	reportConfig?: RunReportConfig | null;
}

export function safeId(raw: string): string {
	const cleaned = raw
		.trim()
		.replace(/[^a-zA-Z0-9._-]/g, "-")
		.replace(/^-+|-+$/g, "");
	if (!cleaned) return `run-${randomUUID().slice(0, 8)}`;
	return cleaned.slice(0, 80);
}

function projectBucket(projectId: string): string {
	const hash = createHash("sha256").update(projectId).digest("hex").slice(0, 16);
	const slug = projectId
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 24);
	return slug ? `${slug}-${hash}` : hash;
}

export function parseEnvText(envText: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const rawLine of envText.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
		const eq = normalized.indexOf("=");
		if (eq <= 0) continue;
		const key = normalized.slice(0, eq).trim();
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
		let value = normalized.slice(eq + 1).trim();
		if (
			(value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
			(value.startsWith("'") && value.endsWith("'") && value.length >= 2)
		) {
			value = value.slice(1, -1);
		}
		result[key] = value;
	}
	return result;
}

export function redactEnvText(envText: string): string {
	return envText
		.split(/\r?\n/)
		.map((rawLine) => {
			const trimmed = rawLine.trim();
			if (!trimmed || trimmed.startsWith("#")) return rawLine;
			const normalized = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
			const eq = normalized.indexOf("=");
			if (eq <= 0) return rawLine;
			const key = normalized.slice(0, eq).trim();
			if (SENSITIVE_KEY_RE.test(key)) {
				return `${key}=***`;
			}
			return rawLine;
		})
		.join("\n");
}

function readTextSafe(path: string): string {
	try {
		return existsSync(path) ? readFileSync(path, "utf8") : "";
	} catch {
		return "";
	}
}

function assertContained(root: string, target: string): string {
	const absRoot = resolve(root);
	const absTarget = resolve(target);
	if (absTarget !== absRoot && !absTarget.startsWith(`${absRoot}${sep}`)) {
		throw new Error("Run path escapes storage root.");
	}
	return absTarget;
}

export class RunsStore {
	private readonly root: string;

	constructor(root = join(dataDir(), "runs")) {
		this.root = resolve(root);
	}

	private scopeDir(scope: RunScope, projectId?: string): string {
		if (scope === "global") return assertContained(this.root, join(this.root, "global"));
		if (!projectId?.trim()) {
			throw new Error("projectId is required for project-scoped runs.");
		}
		return assertContained(this.root, join(this.root, "projects", projectBucket(projectId)));
	}

	runDir(id: string, scope: RunScope, projectId?: string): string {
		const base = this.scopeDir(scope, projectId);
		return assertContained(base, join(base, safeId(id)));
	}

	scriptPath(id: string, scope: RunScope, projectId?: string): string {
		return join(this.runDir(id, scope, projectId), "script.sh");
	}

	subScriptPath(id: string, scope: RunScope, subScriptId: string, projectId?: string): string {
		const dir = join(this.runDir(id, scope, projectId), "subscripts");
		return assertContained(dir, join(dir, `${safeId(subScriptId)}.sh`));
	}

	private readDefinition(dir: string): RunDefinition | null {
		const metaPath = join(dir, "meta.json");
		if (!existsSync(metaPath)) return null;
		try {
			const meta = JSON.parse(readFileSync(metaPath, "utf8")) as RunMeta;
			const script = readTextSafe(join(dir, "script.sh"));
			const envText = readTextSafe(join(dir, ".env"));
			let paramsSchema: RunParamsSchema | null = null;
			const paramsPath = join(dir, "params.json");
			if (existsSync(paramsPath)) {
				paramsSchema = JSON.parse(readFileSync(paramsPath, "utf8")) as RunParamsSchema;
			}
			const subScripts: RunSubScript[] = (meta.subScripts ?? []).map((entry) => ({
				id: entry.id,
				title: entry.title,
				...(entry.description ? { description: entry.description } : {}),
				script: readTextSafe(join(dir, "subscripts", `${safeId(entry.id)}.sh`)),
			}));
			const history = this.readHistoryFromDir(dir);
			const latest = history[0];
			return {
				id: meta.id,
				title: meta.title,
				description: meta.description,
				scope: meta.scope,
				...(meta.projectId ? { projectId: meta.projectId } : {}),
				environment: meta.environment,
				tag: meta.tag,
				script,
				envText,
				paramsSchema,
				subScripts,
				...(meta.reportConfig !== undefined ? { reportConfig: meta.reportConfig } : {}),
				createdAt: meta.createdAt,
				updatedAt: meta.updatedAt,
				...(latest
					? {
							lastRun: {
								executionId: latest.executionId,
								state: latest.state,
								...(latest.exitCode !== undefined ? { exitCode: latest.exitCode } : {}),
								startedAt: latest.startedAt,
								...(latest.durationMs !== undefined ? { durationMs: latest.durationMs } : {}),
								...(latest.reportStatus ? { reportStatus: latest.reportStatus } : {}),
							},
						}
					: {}),
			};
		} catch {
			return null;
		}
	}

	private readHistoryFromDir(dir: string): RunExecutionRecord[] {
		const historyPath = join(dir, "history.json");
		if (!existsSync(historyPath)) return [];
		try {
			const parsed = JSON.parse(readFileSync(historyPath, "utf8")) as unknown;
			return Array.isArray(parsed) ? (parsed as RunExecutionRecord[]) : [];
		} catch {
			return [];
		}
	}

	private listInDir(dir: string): RunDefinition[] {
		if (!existsSync(dir)) return [];
		const out: RunDefinition[] = [];
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const def = this.readDefinition(join(dir, entry.name));
			if (def) out.push(def);
		}
		return out;
	}

	list(projectId: string): RunListResult {
		const runs = [
			...this.listInDir(this.scopeDir("project", projectId)),
			...this.listInDir(this.scopeDir("global")),
		].sort((a, b) => b.updatedAt - a.updatedAt);
		const tagSet = new Set<string>();
		for (const run of runs) {
			if (run.tag.trim()) tagSet.add(run.tag.trim());
		}
		return { runs, tags: [...tagSet].sort((a, b) => a.localeCompare(b)) };
	}

	get(id: string, scope: RunScope, projectId?: string): RunDefinition | null {
		return this.readDefinition(this.runDir(id, scope, projectId));
	}

	save(input: SaveRunInput): RunDefinition {
		if (!input.title.trim()) throw new Error("Run title is required.");
		if (!input.script.trim()) throw new Error("Run script (.sh) cannot be empty.");
		const now = Date.now();
		const id = input.id
			? safeId(input.id)
			: safeId(`${input.title.toLowerCase()}-${randomUUID().slice(0, 6)}`);
		const dir = this.runDir(id, input.scope, input.projectId);
		const existing = this.readDefinition(dir);
		mkdirSync(dir, { recursive: true });

		const normalizedScript = input.script.endsWith("\n") ? input.script : `${input.script}\n`;
		const scriptFile = join(dir, "script.sh");
		writeFileSync(scriptFile, normalizedScript, "utf8");
		try {
			chmodSync(scriptFile, 0o700);
		} catch {}

		const envFile = join(dir, ".env");
		if (input.envText !== undefined) {
			writeFileSync(envFile, input.envText, "utf8");
		} else if (!existsSync(envFile)) {
			writeFileSync(envFile, "# Key=value environment variables for this run\n", "utf8");
		}
		try {
			chmodSync(envFile, 0o600);
		} catch {}

		const paramsPath = join(dir, "params.json");
		if (input.paramsSchema && input.paramsSchema.fields.length > 0) {
			writeFileSync(paramsPath, JSON.stringify(input.paramsSchema, null, 2), "utf8");
		} else if (input.paramsSchema === null && existsSync(paramsPath)) {
			rmSync(paramsPath, { force: true });
		}

		const subScriptsDir = join(dir, "subscripts");
		const subMeta: Array<{ id: string; title: string; description?: string }> = [];
		if (input.subScripts !== undefined) {
			rmSync(subScriptsDir, { recursive: true, force: true });
			if (input.subScripts.length > 0) {
				mkdirSync(subScriptsDir, { recursive: true });
				for (const sub of input.subScripts) {
					const sid = safeId(sub.id || sub.title);
					const subFile = assertContained(subScriptsDir, join(subScriptsDir, `${sid}.sh`));
					const body = sub.script.endsWith("\n") ? sub.script : `${sub.script}\n`;
					writeFileSync(subFile, body, "utf8");
					try {
						chmodSync(subFile, 0o700);
					} catch {}
					subMeta.push({
						id: sid,
						title: sub.title.trim() || sid,
						...(sub.description?.trim() ? { description: sub.description.trim() } : {}),
					});
				}
			}
		} else if (existing) {
			for (const sub of existing.subScripts) {
				subMeta.push({
					id: sub.id,
					title: sub.title,
					...(sub.description ? { description: sub.description } : {}),
				});
			}
		}

		const meta: RunMeta = {
			id,
			title: input.title.trim(),
			description: input.description.trim(),
			scope: input.scope,
			...(input.scope === "project" && input.projectId ? { projectId: input.projectId } : {}),
			environment: input.environment,
			tag: input.tag.trim() || "automation",
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
			...(subMeta.length > 0 ? { subScripts: subMeta } : {}),
			...(input.reportConfig !== undefined
				? { reportConfig: input.reportConfig }
				: existing?.reportConfig !== undefined
					? { reportConfig: existing.reportConfig }
					: {}),
		};
		writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
		const saved = this.readDefinition(dir);
		if (!saved) throw new Error("Failed to persist run definition.");
		return saved;
	}

	updateEnv(id: string, scope: RunScope, envText: string, projectId?: string): RunDefinition {
		const dir = this.runDir(id, scope, projectId);
		const existing = this.readDefinition(dir);
		if (!existing) throw new Error("Run not found.");
		const envFile = join(dir, ".env");
		writeFileSync(envFile, envText, "utf8");
		try {
			chmodSync(envFile, 0o600);
		} catch {}
		return this.save({
			id: existing.id,
			title: existing.title,
			description: existing.description,
			scope: existing.scope,
			...(existing.projectId ? { projectId: existing.projectId } : {}),
			environment: existing.environment,
			tag: existing.tag,
			script: existing.script,
			envText,
			paramsSchema: existing.paramsSchema,
			subScripts: existing.subScripts,
		});
	}

	delete(id: string, scope: RunScope, projectId?: string): void {
		const dir = this.runDir(id, scope, projectId);
		rmSync(dir, { recursive: true, force: true });
	}

	history(id: string, scope: RunScope, projectId?: string): RunExecutionRecord[] {
		return this.readHistoryFromDir(this.runDir(id, scope, projectId));
	}

	saveExecutionReport(
		runId: string,
		scope: RunScope,
		executionId: string,
		markdown: string,
		projectId?: string,
	): string {
		const dir = join(this.runDir(runId, scope, projectId), "reports");
		mkdirSync(dir, { recursive: true });
		const filePath = assertContained(dir, join(dir, `${safeId(executionId)}.md`));
		writeFileSync(filePath, markdown, "utf8");
		try {
			chmodSync(filePath, 0o600);
		} catch {}
		return filePath;
	}

	recordExecution(record: RunExecutionRecord, scope: RunScope, projectId?: string): void {
		const dir = this.runDir(record.runId, scope, projectId);
		if (!existsSync(dir)) return;
		const existing = this.readHistoryFromDir(dir).filter(
			(item) => item.executionId !== record.executionId,
		);
		const bounded = [record, ...existing].slice(0, RUN_HISTORY_LIMIT);
		writeFileSync(join(dir, "history.json"), JSON.stringify(bounded, null, 2), "utf8");
	}
}

let sharedStore: RunsStore | null = null;

export function defaultRunsStore(): RunsStore {
	if (!sharedStore) sharedStore = new RunsStore();
	return sharedStore;
}
