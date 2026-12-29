import type {
	RunDraft,
	RunEnvironment,
	RunParamsSchema,
	RunReportConfig,
	RunScope,
	RunSubScript,
} from "@thinkrail/contracts";

export interface RunGenerationRequest {
	title: string;
	instruction: string;
	environment: RunEnvironment;
	scope: RunScope;
	tag: string;
	existingDraft?: RunDraft | null;
	feedback?: string;
}

export interface ParsedRunGeneration {
	title: string;
	summary: string;
	tag: string;
	script: string;
	envText: string;
	paramsSchema: RunParamsSchema | null;
	subScripts: RunSubScript[];
	reportConfig?: RunReportConfig | null;
}

export class RunGenerationParseError extends Error {
	readonly rawResponse: string;

	constructor(message: string, rawResponse: string) {
		super(message);
		this.name = "RunGenerationParseError";
		this.rawResponse = rawResponse;
	}
}

export function buildRunGenerationPrompt(request: RunGenerationRequest): string {
	const baseInstructions = [
		"You generate reusable, safe, portable POSIX/Bash (.sh) automation scripts for ThinkRail's Ejecuciones (Runs) module.",
		"You have full access to all workspace and system tools (shell/bash, read, grep, find, ls, ThinkRail tools, etc.). Inspect the project files, scripts, package manifests, or host environment as needed BEFORE writing the final script so every command, path, and parameter matches reality.",
		"Rules:",
		"1. After finishing any inspection, return ONLY a single valid JSON object in your final message (no prose before or after, no markdown fences if possible).",
		"2. JSON schema:",
		'   { "title": string, "summary": string, "tag": string, "script": string, "envText": string, "paramsSchema": { "title"?: string, "description"?: string, "subScriptField"?: string, "fields": [{ "key": string, "title": string, "type": "text"|"textarea"|"number"|"boolean"|"select"|"autocomplete"|"multiselect"|"pairs"|"secret", "placeholder"?: string, "example"?: string, "description"?: string, "defaultValue"?: string|number|boolean|null, "required"?: boolean, "options"?: [{ "label": string, "value": string }], "searchable"?: boolean, "separator"?: string, "visibleWhen"?: { "field": string, "equals"?: any, "notEquals"?: any, "in"?: any[], "notIn"?: any[], "notEmpty"?: boolean } | Condition[], "pairs"?: { "fromLabel"?: string, "toLabel"?: string, "fromPlaceholder"?: string, "toPlaceholder"?: string, "fromOptions"?: Option[], "toOptions"?: Option[], "displaySeparator"?: string, "allowMultiple"?: boolean, "maxItems"?: number, "outputFormat"?: "json"|"delimited", "pairSeparator"?: string, "itemSeparator"?: string } }] } | null, "subScripts": [{ "id": string, "title": string, "description"?: string, "script": string }], "reportConfig"?: { "enabled": boolean, "depth": "quick"|"advanced", "mode": "static"|"ai", "format": "inline"|"file", "sourceFile"?: string, "aiPrompt"?: string } | null }',
		"   - If the user asks for a report, set `reportConfig` with a concise, direct-to-the-point `aiPrompt` (no long text; mention a compact Mermaid diagram only for `advanced` when helpful). If the user wants screenshots/images or URLs in the report, save images inside the workspace (e.g. `reports/screenshots/*.png`) and echo their relative paths and relevant URLs to stdout so the Markdown report embeds them automatically.",
		"   - Use `visibleWhen` for conditional fields (hidden fields are not validated or exported).",
		"   - Use `autocomplete` (single) or `multiselect` (multiple, comma-separated by default) for searchable option lists.",
		"   - Use `pairs` for origin→destination or key→value combinations (outputs JSON array or delimited pairs).",
		"3. Start every script with `#!/usr/bin/env bash` and `set -euo pipefail`.",
		"4. Never hardcode secrets or personal credentials in `script` or `envText`. Leave sensitive keys blank in `envText` with a comment.",
		'5. Reference `.env` and `paramsSchema` values strictly as environment variables (`"$KEY"`), never by raw string replacement.',
		"6. If a parameter selects which sub-script to run, declare `subScriptField` in `paramsSchema` and include matching entries in `subScripts` (every sub-script automatically inherits the parent `.env`).",
		"7. Use `defaultValue: null` for optional fields without a default.",
		`Target environment: ${request.environment} (${request.environment === "sandbox" ? "isolated Docker sandbox container" : "user's host machine — add extra safety checks"}).`,
		`Target scope: ${request.scope}.`,
		`Preferred tag: ${request.tag || "automation"}.`,
	];

	if (request.existingDraft && request.feedback) {
		return [
			...baseInstructions,
			"",
			"Refine the existing draft below according to the user's feedback while keeping everything else intact:",
			`Current title: ${request.existingDraft.title}`,
			`Current summary: ${request.existingDraft.summary}`,
			`Current script.sh:\n${request.existingDraft.script}`,
			`Current .env:\n${request.existingDraft.envText}`,
			`Current params.json:\n${JSON.stringify(request.existingDraft.paramsSchema, null, 2)}`,
			`Current subScripts:\n${JSON.stringify(request.existingDraft.subScripts, null, 2)}`,
			"",
			`User improvement feedback:\n${request.feedback}`,
		].join("\n");
	}

	return [
		...baseInstructions,
		"",
		`Title: ${request.title}`,
		`User instruction:\n${request.instruction}`,
	].join("\n");
}

function extractJsonObject(raw: string): string | null {
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
	const candidate = (fenced?.[1] ?? raw).trim();
	const start = candidate.indexOf("{");
	const end = candidate.lastIndexOf("}");
	if (start === -1 || end === -1 || end <= start) return null;
	return candidate.slice(start, end + 1);
}

export function parseRunGenerationResponse(
	raw: string,
	fallback: Pick<RunGenerationRequest, "title" | "tag">,
): ParsedRunGeneration {
	const jsonText = extractJsonObject(raw);
	if (!jsonText) {
		throw new RunGenerationParseError(
			"The AI response did not contain a valid JSON definition.",
			raw,
		);
	}
	let parsed: Partial<ParsedRunGeneration>;
	try {
		parsed = JSON.parse(jsonText) as Partial<ParsedRunGeneration>;
	} catch (error) {
		throw new RunGenerationParseError(
			`Invalid JSON from AI: ${error instanceof Error ? error.message : String(error)}`,
			raw,
		);
	}
	const script = typeof parsed.script === "string" ? parsed.script.trim() : "";
	if (!script) {
		throw new RunGenerationParseError("The AI response did not include a script.sh body.", raw);
	}
	const paramsSchema =
		parsed.paramsSchema &&
		typeof parsed.paramsSchema === "object" &&
		Array.isArray(parsed.paramsSchema.fields)
			? (parsed.paramsSchema as RunParamsSchema)
			: null;
	const subScripts = Array.isArray(parsed.subScripts)
		? parsed.subScripts.filter(
				(item): item is RunSubScript =>
					Boolean(item) &&
					typeof item.id === "string" &&
					typeof item.title === "string" &&
					typeof item.script === "string",
			)
		: [];
	const rawReport = parsed.reportConfig;
	const reportConfig: RunReportConfig | null =
		rawReport && typeof rawReport === "object" && typeof rawReport.enabled === "boolean"
			? {
					enabled: rawReport.enabled,
					depth: rawReport.depth === "advanced" ? "advanced" : "quick",
					mode: rawReport.mode === "ai" ? "ai" : "static",
					format: rawReport.format === "file" ? "file" : "inline",
					...(typeof rawReport.sourceFile === "string" && rawReport.sourceFile.trim()
						? { sourceFile: rawReport.sourceFile.trim() }
						: {}),
					...(typeof rawReport.aiPrompt === "string" && rawReport.aiPrompt.trim()
						? { aiPrompt: rawReport.aiPrompt.trim() }
						: {}),
					...(typeof rawReport.model === "string" && rawReport.model.trim()
						? { model: rawReport.model.trim() }
						: {}),
					...(typeof rawReport.thinking === "string" && rawReport.thinking.trim()
						? { thinking: rawReport.thinking.trim() }
						: {}),
					...(rawReport.acpSelection &&
					typeof rawReport.acpSelection === "object" &&
					typeof rawReport.acpSelection.clientId === "string"
						? { acpSelection: rawReport.acpSelection }
						: {}),
				}
			: null;
	return {
		title:
			typeof parsed.title === "string" && parsed.title.trim()
				? parsed.title.trim()
				: fallback.title,
		summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
		tag:
			typeof parsed.tag === "string" && parsed.tag.trim()
				? parsed.tag.trim()
				: fallback.tag || "automation",
		script: script.endsWith("\n") ? script : `${script}\n`,
		envText:
			typeof parsed.envText === "string"
				? parsed.envText
				: "# Key=value variables (non-sensitive defaults only)\n",
		paramsSchema,
		subScripts,
		...(reportConfig ? { reportConfig } : {}),
	};
}
