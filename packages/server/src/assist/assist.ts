import { completeOnce, type OneShotRequest, type OneShotResult } from "../agent";

export type OneShotRunner = (req: OneShotRequest) => Promise<OneShotResult>;

let runOneShot: OneShotRunner = completeOnce;

export function setOneShotRunner(fn: OneShotRunner | null): void {
	runOneShot = fn ?? completeOnce;
}

const PLAN_SUMMARY_SYSTEM =
	"Summarize a COMPLETED work plan for a reviewer, from its finished steps (each step's title and the " +
	"agent's own note/verification), as the body of a pull request. Output GitHub Markdown with exactly " +
	"three H2 sections in order and nothing before them: '## Summary' (what shipped and why in short " +
	"prose), '## Changes' (plan-scale cross-cutting notes \u2014 migrations, scope drift, new/dropped deps, " +
	"renames; write '_no cross-cutting notes_' if none), '## Testing' (end-to-end checks beyond " +
	"per-step verification, each as a bullet in the shape 'check \u2192 result', or the honest " +
	"'_not verified_'). No preamble before `## Summary`; never claim anything the steps don't state. " +
	"Keep the whole body under ~160 words.";

const PLAN_SUMMARY_TIMEOUT_MS = 20_000;
const PLAN_SUMMARY_MAX_TOKENS = 400;
const PLAN_SUMMARY_MAX_LENGTH = 2000;

export interface PlanSummaryStep {
	title: string;
	summary?: string | undefined;
	verification?: string | undefined;
}

/**
 * Draft a completed plan's overall handoff note from its finished steps — best-effort, cheap-model,
 * time-boxed. Returns Markdown prose or `null` (never throws) when nothing is authenticated, it times
 * out, there are no steps, or the output is unusable. The caller builds the step list (assist reads no
 * store state) and decides whether to persist the result.
 */
export async function suggestPlanSummary(steps: PlanSummaryStep[]): Promise<string | null> {
	const prompt = buildPlanSummaryPrompt(steps);
	if (!prompt) return null;
	try {
		const { text } = await runOneShot({
			system: PLAN_SUMMARY_SYSTEM,
			prompt,
			tier: "cheap",
			maxTokens: PLAN_SUMMARY_MAX_TOKENS,
			signal: AbortSignal.timeout(PLAN_SUMMARY_TIMEOUT_MS),
		});
		return toPlanSummary(text);
	} catch {
		return null;
	}
}

function buildPlanSummaryPrompt(steps: PlanSummaryStep[]): string | null {
	const lines = steps
		.map((step) => {
			const title = step.title.trim();
			if (!title) return null;
			const parts = [`- ${clip(title, 200)}`];
			const note = step.summary?.trim();
			if (note) parts.push(`  note: ${clip(note, 500)}`);
			const verified = step.verification?.trim();
			if (verified) parts.push(`  verified: ${clip(verified, 300)}`);
			return parts.join("\n");
		})
		.filter((line): line is string => line !== null);
	if (lines.length === 0) return null;
	return `Completed steps:\n${lines.join("\n")}`;
}

export function toPlanSummary(raw: string): string | null {
	const text = raw
		.trim()
		.replace(/^```[a-z]*\n?/i, "")
		.replace(/\n?```$/, "")
		.replace(/^\s*summary\s*:\s*/i, "")
		.trim()
		.slice(0, PLAN_SUMMARY_MAX_LENGTH)
		.trim();
	if (!hasTitleContent(text)) return null;
	return ensurePrBodyShape(text);
}

function ensurePrBodyShape(text: string): string {
	const sections = splitBySections(text);
	if (sections.ordered) return text;
	const summaryBody = sections.summary ?? (sections.preamble || "_no summary_");
	const changesBody = sections.changes ?? "_no cross-cutting notes_";
	const testingBody = sections.testing ?? "_not verified_";
	return `## Summary\n\n${summaryBody}\n\n## Changes\n\n${changesBody}\n\n## Testing\n\n${testingBody}`;
}

interface Sections {
	ordered: boolean;
	preamble: string;
	summary?: string;
	changes?: string;
	testing?: string;
}

function splitBySections(text: string): Sections {
	const HEADING = /^## +(Summary|Changes|Testing)\b.*$/gim;
	const matches = [...text.matchAll(HEADING)];
	const spans = matches.map((m) => ({
		name: m[1] as "Summary" | "Changes" | "Testing",
		headingStart: m.index ?? 0,
		bodyStart: (m.index ?? 0) + m[0].length,
	}));
	const body = (name: "Summary" | "Changes" | "Testing"): string | undefined => {
		const idx = spans.findIndex((s) => s.name === name);
		if (idx < 0) return undefined;
		// Stop at the next heading so a later section cannot be absorbed when an earlier one is missing.
		const end = spans[idx + 1]?.headingStart ?? text.length;
		const span = spans[idx];
		if (!span) return undefined;
		const slice = text.slice(span.bodyStart, end).trim();
		return slice || undefined;
	};
	const names = spans.map((s) => s.name);
	const ordered =
		names.length === 3 &&
		names[0] === "Summary" &&
		names[1] === "Changes" &&
		names[2] === "Testing";
	const preamble = text.slice(0, spans[0]?.headingStart ?? text.length).trim();
	const out: Sections = { ordered, preamble };
	const s = body("Summary");
	const c = body("Changes");
	const t = body("Testing");
	if (s) out.summary = s;
	if (c) out.changes = c;
	if (t) out.testing = t;
	return out;
}

function hasTitleContent(value: string): boolean {
	return /[\p{L}\p{N}]/u.test(value);
}

function clip(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, max)}…`;
}

export const PR_DESCRIPTION_SYSTEM =
	"Write the description of a pull request from its branch facts: the commit subjects, a diff stat, " +
	"and, when present, the author's work plan. Output GitHub Markdown only, no preamble and no code " +
	"fence around the whole body. Explain what changed and why for a reviewer; never invent tests, " +
	"issues, or behavior the facts do not show. When a TEMPLATE is given, reproduce its headings, " +
	"checklists, and order exactly and fill each section's body; leave a section's placeholder text " +
	"when the facts do not answer it. Without a template use '## Summary', '## Changes', '## Testing'. " +
	"Keep it under ~300 words.";

const PR_DESCRIPTION_TIMEOUT_MS = 30_000;
const PR_DESCRIPTION_MAX_TOKENS = 900;
const PR_DESCRIPTION_MAX_LENGTH = 6000;

export interface PrDescriptionInput {
	branch: string;
	base: string;
	commits: string[];
	diffStat: string;
	plan?: string | undefined;
	template?: string | undefined;
}

/**
 * Draft a PR/MR description from bounded branch facts — best-effort, cheap-model, time-boxed. Returns
 * Markdown or `null` (never throws) when nothing is authenticated, it times out, there is nothing to
 * describe, or the output is unusable. The caller gathers and bounds the input.
 */
export async function suggestPrDescription(input: PrDescriptionInput): Promise<string | null> {
	const prompt = buildPrDescriptionPrompt(input);
	if (!prompt) return null;
	try {
		const { text } = await runOneShot({
			system: PR_DESCRIPTION_SYSTEM,
			prompt,
			tier: "cheap",
			maxTokens: PR_DESCRIPTION_MAX_TOKENS,
			signal: AbortSignal.timeout(PR_DESCRIPTION_TIMEOUT_MS),
		});
		return toPrDescription(text);
	} catch {
		return null;
	}
}

export function buildPrDescriptionPrompt(input: PrDescriptionInput): string | null {
	const commits = input.commits.map((c) => c.trim()).filter(Boolean);
	const stat = input.diffStat.trim();
	if (commits.length === 0 && !stat) return null;
	const parts = [`Branch: ${clip(input.branch, 200)} → ${clip(input.base, 200)}`];
	if (commits.length > 0) {
		parts.push(`Commits (oldest first):\n${commits.map((c) => `- ${clip(c, 200)}`).join("\n")}`);
	}
	if (stat) parts.push(`Diff stat:\n${clip(stat, 6000)}`);
	const plan = input.plan?.trim();
	if (plan) parts.push(`Work plan:\n${clip(plan, 4000)}`);
	const template = input.template?.trim();
	if (template) parts.push(`TEMPLATE:\n${clip(template, 6000)}`);
	return parts.join("\n\n");
}

export function toPrDescription(raw: string): string | null {
	const text = raw
		.trim()
		.replace(/^```(?:markdown|md)?\n/i, "")
		.replace(/\n```$/, "")
		.trim()
		.slice(0, PR_DESCRIPTION_MAX_LENGTH)
		.trim();
	return hasTitleContent(text) ? text : null;
}

const COMMIT_MESSAGE_SYSTEM =
	"Write a concise Git commit message from the branch name, changed file list, and diff excerpt. " +
	"Prefer Conventional Commits format (e.g. feat(scope): summary or fix(scope): summary) with a clear, " +
	"imperative subject line (<= 72 chars) and optional short bullet body only if multiple distinct changes exist. " +
	"Output only the raw commit message text, no markdown fences or extra commentary.";

const COMMIT_MESSAGE_TIMEOUT_MS = 20_000;
const COMMIT_MESSAGE_MAX_TOKENS = 250;
const COMMIT_MESSAGE_MAX_LENGTH = 1000;

export interface CommitMessageInput {
	branch: string;
	files: string[];
	diff: string;
	systemPrompt?: string | undefined;
	model?: string | undefined;
	thinking?: string | undefined;
	extraParams?: Record<string, unknown> | undefined;
}

export function buildCommitMessageRequest(
	input: CommitMessageInput,
): { system: string; prompt: string } | null {
	if (input.files.length === 0 && !input.diff.trim()) return null;
	const custom = input.systemPrompt?.trim();
	const resolvedCustom = custom ? custom.replaceAll("$GIT_BRANCH_NAME", input.branch) : "";
	const system = resolvedCustom
		? `${COMMIT_MESSAGE_SYSTEM}\n\nUser instructions:\n${clip(resolvedCustom, 1500)}`
		: COMMIT_MESSAGE_SYSTEM;
	const parts = [
		`Branch: ${clip(input.branch || "HEAD", 120)}`,
		`Changed files:\n${input.files
			.slice(0, 60)
			.map((f) => `- ${clip(f, 200)}`)
			.join("\n")}`,
	];
	if (input.diff.trim()) {
		parts.push(`Diff excerpt:\n${clip(input.diff, 9000)}`);
	}
	return { system, prompt: parts.join("\n\n") };
}

export function cleanCommitMessage(text: string): string | null {
	const clean = text
		.trim()
		.replace(/^```[a-z]*\n?/i, "")
		.replace(/\n?```$/, "")
		.trim()
		.slice(0, COMMIT_MESSAGE_MAX_LENGTH)
		.trim();
	return hasTitleContent(clean) ? clean : null;
}

export async function suggestCommitMessage(input: CommitMessageInput): Promise<string | null> {
	const built = buildCommitMessageRequest(input);
	if (!built) return null;
	try {
		const { text } = await runOneShot({
			system: built.system,
			prompt: built.prompt,
			tier: "cheap",
			...(input.model ? { model: input.model } : {}),
			...(input.thinking ? { thinking: input.thinking } : {}),
			...(input.extraParams ? { extraParams: input.extraParams } : {}),
			maxTokens: COMMIT_MESSAGE_MAX_TOKENS,
			signal: AbortSignal.timeout(COMMIT_MESSAGE_TIMEOUT_MS),
		});
		return cleanCommitMessage(text);
	} catch {
		return null;
	}
}

const VOICE_CLEANUP_SYSTEM =
	"Clean up the dictated voice transcript below. Apply any inline self-corrections spoken by the user " +
	"(for example removing retracted phrases like 'borra la parte de ...', keeping what follows " +
	"'mejor dicho', 'en vez de', 'corrige', 'perdón', 'actually', 'instead of', etc.), fix punctuation " +
	"and capitalization naturally, and keep the user's original language and intent. " +
	"Output ONLY the cleaned final text — no quotes, explanations, or markdown fences.";

const VOICE_CLEANUP_TIMEOUT_MS = 15_000;
const VOICE_CLEANUP_MAX_TOKENS = 400;
const VOICE_CLEANUP_MAX_LENGTH = 4000;

export interface VoiceCleanupInput {
	text: string;
	model?: string | undefined;
	thinking?: string | undefined;
}

export function buildVoiceCleanupRequest(
	input: VoiceCleanupInput,
): { system: string; prompt: string } | null {
	const trimmed = input.text.trim();
	if (!trimmed) return null;
	return {
		system: VOICE_CLEANUP_SYSTEM,
		prompt: clip(trimmed, VOICE_CLEANUP_MAX_LENGTH),
	};
}

export function cleanVoiceTranscriptOutput(raw: string): string | null {
	const clean = raw
		.trim()
		.replace(/^```[a-z]*\n?/i, "")
		.replace(/\n?```$/, "")
		.trim()
		.replace(/^["“”'«»]+|["“”'«»]+$/g, "")
		.trim()
		.slice(0, VOICE_CLEANUP_MAX_LENGTH)
		.trim();
	return clean.length > 0 ? clean : null;
}

export async function cleanVoiceTranscript(input: VoiceCleanupInput): Promise<string | null> {
	const built = buildVoiceCleanupRequest(input);
	if (!built) return null;
	try {
		const { text } = await runOneShot({
			system: built.system,
			prompt: built.prompt,
			tier: "cheap",
			...(input.model ? { model: input.model } : {}),
			...(input.thinking ? { thinking: input.thinking } : {}),
			maxTokens: VOICE_CLEANUP_MAX_TOKENS,
			signal: AbortSignal.timeout(VOICE_CLEANUP_TIMEOUT_MS),
		});
		return cleanVoiceTranscriptOutput(text);
	} catch {
		return null;
	}
}

const DB_COPILOT_SYSTEM =
	"You are an expert SQL/database query copilot. Given the database engine, schema summary, optional current query/error, and user request, " +
	"produce ONLY the executable query or command for that engine. No markdown fences, no commentary, no explanations.";

const DB_COPILOT_TIMEOUT_MS = 20_000;
const DB_COPILOT_MAX_TOKENS = 600;
const DB_COPILOT_MAX_LENGTH = 8000;

export interface DbCopilotInput {
	engine: string;
	schemaSummary: string;
	request: string;
	currentSql?: string | undefined;
	lastError?: string | undefined;
	model?: string | undefined;
	thinking?: string | undefined;
}

export function buildDbCopilotRequest(
	input: DbCopilotInput,
): { system: string; prompt: string } | null {
	const req = input.request.trim();
	if (!req) return null;
	const parts = [`Engine: ${input.engine}`];
	if (input.schemaSummary.trim()) {
		parts.push(`Schema:\n${clip(input.schemaSummary.trim(), 5000)}`);
	}
	if (input.currentSql?.trim()) {
		parts.push(`Current query:\n${clip(input.currentSql.trim(), 2000)}`);
	}
	if (input.lastError?.trim()) {
		parts.push(`Latest error:\n${clip(input.lastError.trim(), 1000)}`);
	}
	parts.push(`Request: ${clip(req, 1500)}`);
	return { system: DB_COPILOT_SYSTEM, prompt: parts.join("\n\n") };
}

export function cleanDbCopilotSql(raw: string): string | null {
	const trimmed = raw
		.trim()
		.replace(/^```(?:sql|redis|text)?\n?/i, "")
		.replace(/\n?```$/, "")
		.trim()
		.slice(0, DB_COPILOT_MAX_LENGTH)
		.trim();
	return trimmed.length > 0 ? trimmed : null;
}

export async function generateDbCopilotSql(input: DbCopilotInput): Promise<string | null> {
	const built = buildDbCopilotRequest(input);
	if (!built) return null;
	try {
		const { text } = await runOneShot({
			system: built.system,
			prompt: built.prompt,
			tier: "cheap",
			...(input.model ? { model: input.model } : {}),
			...(input.thinking ? { thinking: input.thinking } : {}),
			maxTokens: DB_COPILOT_MAX_TOKENS,
			signal: AbortSignal.timeout(DB_COPILOT_TIMEOUT_MS),
		});
		return cleanDbCopilotSql(text);
	} catch {
		return null;
	}
}

const TTS_TABLES_SYSTEM =
	"Rewrite the text below into clean, natural, fluent spoken prose for a text-to-speech voice. " +
	"CRITICAL RULES: " +
	"1) NEVER translate English words into Spanish or Spanish words into English. For English tech words inside Spanish text, keep the English sound using simple phonetic Spanish spelling ONLY when needed (e.g. 'localhost' -> 'localjost', 'build' -> 'bild', 'deploy' -> 'diplói', 'endpoint' -> 'éndpoint'). " +
	"2) NEVER read Markdown/punctuation names aloud: do NOT say 'guion', 'entre paréntesis', 'barra', 'igual a', 'asterisco', or 'comillas'. Replace them with natural pauses (commas/periods). " +
	"3) NEVER spell out long shell commands, flags, or file paths letter-by-letter. Summarize them naturally in a short phrase (e.g. 'JAVA_HOME=/opt/... mvn test' -> 'comando maven test', 'pnpm install && pnpm build' -> 'comandos pnpm install y build', 'packages/server/src/runner.ts' -> 'archivo runner punto ts'). " +
	"4) Convert numbers, versions, percentages, and units to spoken words in the same language (e.g. '2272' -> 'dos mil doscientos setenta y dos', '16.12' -> 'dieciséis punto doce'). " +
	"5) Convert URLs and emails smoothly without saying 'h-t-t-p-s' or 'diagonal diagonal' (e.g. 'admin@herandro.school' -> 'admin arroba herandro punto school'). " +
	"6) For tables/charts, read the actual data concisely without describing styling. " +
	'Respond ONLY with raw valid JSON (no markdown code fences): {"text":"<clean spoken text>","esToEn":{"orig":"phonetic"},"enToEs":{},"fixes":{"orig":"spoken"}}. Keep dictionaries short (only tricky new terms).';

export interface PreparedTtsResult {
	text: string;
	esToEn?: Record<string, string>;
	enToEs?: Record<string, string>;
	fixes?: Record<string, string>;
}

export function parsePreparedTtsResponse(raw: string, fallback: string): PreparedTtsResult {
	let trimmed = raw.trim();
	// Strip markdown ```json ... ``` fences that small models frequently emit.
	if (trimmed.startsWith("```")) {
		trimmed = trimmed
			.replace(/^```(?:json)?\s*/i, "")
			.replace(/\s*```$/, "")
			.trim();
	}
	const jsonStart = trimmed.indexOf("{");
	const jsonEnd = trimmed.lastIndexOf("}");
	if (jsonStart !== -1 && jsonEnd > jsonStart) {
		try {
			const parsed = JSON.parse(
				trimmed.slice(jsonStart, jsonEnd + 1),
			) as Partial<PreparedTtsResult>;
			if (typeof parsed.text === "string" && parsed.text.trim()) {
				return {
					text: parsed.text.trim(),
					...(parsed.esToEn ? { esToEn: parsed.esToEn } : {}),
					...(parsed.enToEs ? { enToEs: parsed.enToEs } : {}),
					...(parsed.fixes ? { fixes: parsed.fixes } : {}),
				};
			}
		} catch {
			// Recover "text" field if the model truncated the JSON mid-response.
			const match = trimmed.match(/"text"\s*:\s*"((?:\\.|[^"\\])*)/);
			if (match?.[1]) {
				try {
					const recovered = JSON.parse(`"${match[1]}"`) as string;
					if (recovered.trim()) return { text: recovered.trim() };
				} catch {
					const plain = match[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
					if (plain) return { text: plain };
				}
			}
		}
	}
	return { text: trimmed || fallback };
}

export async function prepareTtsTablesText(input: {
	text: string;
	model?: string | undefined;
	thinking?: string | undefined;
}): Promise<PreparedTtsResult | null> {
	const trimmed = input.text.trim();
	if (!trimmed) return null;
	try {
		const { text } = await runOneShot({
			system: TTS_TABLES_SYSTEM,
			prompt: clip(trimmed, 8000),
			tier: "cheap",
			...(input.model ? { model: input.model } : {}),
			...(input.thinking ? { thinking: input.thinking } : {}),
			maxTokens: 4000,
			signal: AbortSignal.timeout(45_000),
		});
		return parsePreparedTtsResponse(text, trimmed);
	} catch {
		return null;
	}
}

export function buildTtsTablesPrompt(text: string): string {
	return `${TTS_TABLES_SYSTEM}\n\n${clip(text.trim(), 8000)}`;
}
