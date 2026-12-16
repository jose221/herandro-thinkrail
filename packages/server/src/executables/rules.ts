import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
	FileExecutableInput,
	FileExecutablePlacement,
	FileExecutableRule,
} from "@thinkrail/contracts";
import { CodedError } from "@thinkrail/shared/codedError";
import { writeWorktreeFile } from "../fs";
import { loadWorkspaces } from "../persistence";

export const FILE_EXECUTABLES_REL_PATH = ".thinkrail/executables.json";

const MAX_REGEX_LENGTH = 300;
const MAX_COMMAND_LENGTH = 4_000;
const MAX_RULES = 200;
const MAX_ARGS = 100;

export function builtinFileExecutableRules(now = 0): FileExecutableRule[] {
	const rule = (
		id: string,
		name: string,
		extension: string,
		command: string,
		description: string,
	): FileExecutableRule => ({
		id,
		name,
		description,
		extension,
		command,
		placement: "default",
		enabled: true,
		source: "builtin",
		createdAt: now,
		updatedAt: now,
	});
	return [
		rule(
			"builtin-js",
			"Node.js script",
			".js",
			"node {{file}}",
			"Runs JavaScript files with the host or sandbox Node.js.",
		),
		rule(
			"builtin-mjs",
			"Node.js module",
			".mjs",
			"node {{file}}",
			"Runs ES module JavaScript files.",
		),
		rule(
			"builtin-cjs",
			"CommonJS script",
			".cjs",
			"node {{file}}",
			"Runs CommonJS JavaScript files.",
		),
		rule(
			"builtin-ts",
			"TypeScript script",
			".ts",
			"bun run {{file}}",
			"Runs TypeScript with Bun (falls back to tsx/node in the sandbox image when available).",
		),
		rule(
			"builtin-mts",
			"TypeScript module",
			".mts",
			"bun run {{file}}",
			"Runs ESM TypeScript files.",
		),
		rule(
			"builtin-cts",
			"TypeScript CommonJS",
			".cts",
			"bun run {{file}}",
			"Runs CommonJS TypeScript files.",
		),
		rule(
			"builtin-py",
			"Python script",
			".py",
			"{{python}} {{file}}",
			"Uses the workspace virtualenv when present, otherwise python3.",
		),
		rule(
			"builtin-sh",
			"Shell script",
			".sh",
			"bash {{file}}",
			"Runs POSIX shell scripts with bash.",
		),
		rule("builtin-bash", "Bash script", ".bash", "bash {{file}}", "Runs Bash scripts."),
		rule("builtin-zsh", "Zsh script", ".zsh", "zsh {{file}}", "Runs Zsh scripts."),
		rule("builtin-rb", "Ruby script", ".rb", "ruby {{file}}", "Runs Ruby scripts."),
		rule("builtin-php", "PHP script", ".php", "php {{file}}", "Runs PHP CLI scripts."),
		rule("builtin-pl", "Perl script", ".pl", "perl {{file}}", "Runs Perl scripts."),
		rule("builtin-lua", "Lua script", ".lua", "lua {{file}}", "Runs Lua scripts."),
		rule("builtin-go", "Go file", ".go", "go run {{file}}", "Runs a single Go file."),
		rule(
			"builtin-rs",
			"Rust file",
			".rs",
			"rustc {{file}} -o {{dir}}/.thinkrail-{{stem}} && {{dir}}/.thinkrail-{{stem}}",
			"Compiles and runs a standalone Rust file.",
		),
	];
}

export function normalizeExtension(raw: string): string {
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed) return "";
	return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

function normalizeRegex(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	if (trimmed.length > MAX_REGEX_LENGTH) {
		throw new CodedError("FILE_EXECUTABLE_INVALID", "Regex is too long.");
	}
	try {
		const compiled = new RegExp(trimmed);
		if (compiled.test("".padEnd(1))) compiled.exec("");
	} catch {
		throw new CodedError("FILE_EXECUTABLE_INVALID", "Regex is not valid.");
	}
	return trimmed;
}

export type FileExecutableRuleInputPatch = {
	[K in keyof FileExecutableInput]?: FileExecutableInput[K] | undefined;
};

export function normalizeRuleInput(
	input: FileExecutableRuleInputPatch,
	current?: FileExecutableRule,
): Omit<FileExecutableRule, "createdAt" | "updatedAt"> {
	const name = (input.name ?? current?.name ?? "").trim();
	if (!name) throw new CodedError("FILE_EXECUTABLE_INVALID", "Rule name is required.");
	if (name.length > 200) throw new CodedError("FILE_EXECUTABLE_INVALID", "Rule name is too long.");
	const hasExplicitMatch =
		(input.extension !== undefined && input.extension.trim() !== "") ||
		(input.regex !== undefined && input.regex.trim() !== "");
	const extension = hasExplicitMatch
		? normalizeExtension(input.extension ?? "")
		: (current?.extension ?? "");
	const regex = hasExplicitMatch ? normalizeRegex(input.regex ?? "") : (current?.regex ?? "");
	if (!extension && !regex) {
		throw new CodedError(
			"FILE_EXECUTABLE_INVALID",
			"A rule needs either an extension or a path regex.",
		);
	}
	if (extension && !/^\.[a-z0-9][a-z0-9.+-]{0,31}$/.test(extension)) {
		throw new CodedError("FILE_EXECUTABLE_INVALID", "Extension must look like .ext");
	}
	const command = (input.command ?? current?.command ?? "").trim();
	if (!command) throw new CodedError("FILE_EXECUTABLE_INVALID", "Command is required.");
	if (command.length > MAX_COMMAND_LENGTH) {
		throw new CodedError("FILE_EXECUTABLE_INVALID", "Command is too long.");
	}
	const args = (input.args ?? current?.args ?? []).map((entry) => String(entry));
	if (args.length > MAX_ARGS)
		throw new CodedError("FILE_EXECUTABLE_INVALID", "Too many arguments.");
	const cwd = input.cwd !== undefined ? input.cwd.trim() : (current?.cwd ?? "");
	const env = input.env ?? current?.env;
	const placement: FileExecutablePlacement = input.placement ?? current?.placement ?? "default";
	if (placement !== "default" && placement !== "sandbox" && placement !== "host") {
		throw new CodedError("FILE_EXECUTABLE_INVALID", "Unknown placement.");
	}
	const description = (input.description ?? current?.description ?? "").trim();
	return {
		id: current?.id ?? "",
		name,
		...(description ? { description } : {}),
		...(extension ? { extension } : {}),
		...(regex ? { regex } : {}),
		command,
		...(args.length > 0 ? { args } : {}),
		...(cwd ? { cwd } : {}),
		...(env && Object.keys(env).length > 0 ? { env } : {}),
		placement,
		enabled: input.enabled ?? current?.enabled ?? true,
		source: input.source ?? current?.source ?? "user",
	};
}

function slugify(value: string): string {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 48);
}

export function uniqueRuleId(base: string, taken: Set<string>): string {
	const slug = slugify(base) || "rule";
	let candidate = slug;
	let suffix = 2;
	while (taken.has(candidate)) {
		candidate = `${slug}-${suffix}`;
		suffix++;
	}
	return candidate;
}

interface StoredFile {
	version?: number;
	rules?: unknown;
}

function workspaceRoot(workspaceId: string): string {
	const ws = loadWorkspaces().find((candidate) => candidate.id === workspaceId);
	if (!ws) throw new Error(`Unknown workspace: ${workspaceId}`);
	return ws.worktreePath;
}

export function readSavedFileExecutableRules(workspaceId: string): FileExecutableRule[] {
	const root = workspaceRoot(workspaceId);
	const file = join(root, FILE_EXECUTABLES_REL_PATH);
	if (!existsSync(file)) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return [];
	}
	const list =
		parsed && typeof parsed === "object" && Array.isArray((parsed as StoredFile).rules)
			? ((parsed as StoredFile).rules as unknown[])
			: Array.isArray(parsed)
				? (parsed as unknown[])
				: [];
	const rules: FileExecutableRule[] = [];
	for (const item of list) {
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const raw = item as Record<string, unknown>;
		const env =
			raw.env && typeof raw.env === "object" && !Array.isArray(raw.env)
				? Object.fromEntries(
						Object.entries(raw.env).filter(
							(pair): pair is [string, string] => typeof pair[1] === "string",
						),
					)
				: undefined;
		const source =
			raw.source === "builtin" ||
			raw.source === "user" ||
			raw.source === "ai" ||
			raw.source === "prompt"
				? raw.source
				: "user";
		try {
			const normalized = normalizeRuleInput(
				{
					name: typeof raw.name === "string" ? raw.name : "",
					command: typeof raw.command === "string" ? raw.command : "",
					...(typeof raw.description === "string" ? { description: raw.description } : {}),
					...(typeof raw.extension === "string" ? { extension: raw.extension } : {}),
					...(typeof raw.regex === "string" ? { regex: raw.regex } : {}),
					...(Array.isArray(raw.args) ? { args: raw.args.map(String) } : {}),
					...(typeof raw.cwd === "string" ? { cwd: raw.cwd } : {}),
					...(env ? { env } : {}),
					...(raw.placement === "default" || raw.placement === "sandbox" || raw.placement === "host"
						? { placement: raw.placement }
						: {}),
					enabled: raw.enabled !== false,
					source,
				},
				undefined,
			);
			const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : normalized.id;
			rules.push({
				...normalized,
				id,
				createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
				updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
			});
		} catch {}
	}
	return rules;
}

export function writeSavedFileExecutableRules(
	workspaceId: string,
	rules: readonly FileExecutableRule[],
): FileExecutableRule[] {
	if (rules.length > MAX_RULES) {
		throw new CodedError("FILE_EXECUTABLE_INVALID", "Too many executable rules.");
	}
	const payload = `${JSON.stringify({ version: 1, rules }, null, "\t")}\n`;
	writeWorktreeFile(workspaceId, FILE_EXECUTABLES_REL_PATH, payload, { force: true });
	return [...rules];
}

export function ensureRuleId(input: FileExecutableInput, taken: Set<string>): string {
	if (typeof input.id === "string" && input.id.trim()) {
		const id = slugify(input.id) || "rule";
		if (taken.has(id))
			throw new CodedError("FILE_EXECUTABLE_INVALID", `Rule id "${id}" already exists.`);
		return id;
	}
	return uniqueRuleId(input.name, taken);
}

export function extensionOf(path: string): string {
	const base = path.split("/").at(-1) ?? path;
	const dot = base.lastIndexOf(".");
	if (dot <= 0) return "";
	return base.slice(dot).toLowerCase();
}

export function fileStem(path: string): string {
	const base = path.split("/").at(-1) ?? path;
	const dot = base.lastIndexOf(".");
	return dot > 0 ? base.slice(0, dot) : base;
}

export function fileDir(path: string): string {
	const index = path.lastIndexOf("/");
	return index > 0 ? path.slice(0, index) : ".";
}

export function testRuleMatch(rule: FileExecutableRule, path: string): boolean {
	const normalized = path.replaceAll("\\", "/");
	if (!rule.extension && !rule.regex) return false;
	if (rule.extension && extensionOf(normalized) !== normalizeExtension(rule.extension)) {
		return false;
	}
	if (rule.regex) {
		try {
			if (!new RegExp(rule.regex).test(normalized)) return false;
		} catch {
			return false;
		}
	}
	return true;
}

const TOKEN = /\{\{\s*(file|dir|name|stem|ext|absFile|python)\s*\}\}/g;

export function quoteShellToken(value: string): string {
	if (!value) return "''";
	if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function quoteShellArg(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function resolvePythonCommand(worktreeRoot: string): string {
	for (const candidate of [
		join(worktreeRoot, ".venv", "bin", "python"),
		join(worktreeRoot, "venv", "bin", "python"),
		join(worktreeRoot, ".venv", "Scripts", "python.exe"),
		join(worktreeRoot, "venv", "Scripts", "python.exe"),
	]) {
		if (existsSync(candidate)) return candidate;
	}
	return "python3";
}

export function renderTemplate(
	template: string,
	context: {
		file: string;
		absFile: string;
		worktreeRoot: string;
		quote?: boolean;
	},
): string {
	const quote = context.quote !== false;
	const q = (value: string) => (quote ? quoteShellToken(value) : value);
	const dir = fileDir(context.file);
	return template.replace(TOKEN, (_match, token: string) => {
		switch (token) {
			case "file":
				return q(context.file);
			case "dir":
				return q(dir);
			case "name":
				return q(context.file.split("/").at(-1) ?? context.file);
			case "stem":
				return q(fileStem(context.file));
			case "ext":
				return q(extensionOf(context.file));
			case "absFile":
				return q(context.absFile);
			case "python":
				return q(resolvePythonCommand(context.worktreeRoot));
			default:
				return "";
		}
	});
}

export function buildRuleCommand(
	rule: FileExecutableRule,
	context: {
		file: string;
		absFile: string;
		worktreeRoot: string;
	},
): string {
	const rendered = renderTemplate(rule.command, context);
	const args = (rule.args ?? []).map((arg) => renderTemplate(arg, { ...context, quote: false }));
	if (args.length === 0) return rendered;
	return `${rendered} ${args.map(quoteShellArg).join(" ")}`;
}

export function buildRuleCwd(
	rule: FileExecutableRule,
	context: { file: string; absFile: string; worktreeRoot: string },
): string {
	if (!rule.cwd) return context.worktreeRoot;
	const rendered = renderTemplate(rule.cwd, { ...context, quote: false });
	const abs = rendered.startsWith("/") ? rendered : join(context.worktreeRoot, rendered);
	return abs === "" ? context.worktreeRoot : abs;
}
