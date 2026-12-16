import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import type {
	DebugAdapterAvailability,
	DebugAdapterKind,
	DebugConfiguration,
	DebugRequestKind,
} from "@thinkrail/contracts";
import { writeWorktreeFile } from "../fs";
import { loadWorkspaces } from "../persistence";
import {
	allAutoTargetConfigs,
	detectFrameworkWorkspaceConfigs,
	findDotnetProjectFiles,
	resolveWorkspacePython,
} from "./autoDetect";

export { findDotnetProjectFiles, resolveWorkspacePython };

export const DEBUG_CONFIG_REL_PATH = ".thinkrail/debug.json";
const VSCODE_LAUNCH_REL_PATH = ".vscode/launch.json";

const VALID_ADAPTERS = new Set<DebugAdapterKind>([
	"node",
	"bun",
	"typescript",
	"python",
	"go",
	"rust",
	"dotnet",
	"php",
	"java",
	"ruby",
	"lldb",
	"dap",
	"shell",
]);

function workspaceRoot(workspaceId: string): string {
	const ws = loadWorkspaces().find((candidate) => candidate.id === workspaceId);
	if (!ws) throw new Error(`Unknown workspace: ${workspaceId}`);
	return ws.worktreePath;
}

function normalizeAdapterKind(raw: unknown): DebugAdapterKind {
	if (typeof raw === "string") {
		const lower = raw.toLowerCase();
		if (VALID_ADAPTERS.has(lower as DebugAdapterKind)) return lower as DebugAdapterKind;
		if (lower === "ts" || lower === "tsx") return "typescript";
		if (lower === "pwa-node" || lower === "javascript" || lower === "js") return "node";
		if (lower === "debugpy" || lower === "python3" || lower === "py") return "python";
		if (lower === "delve" || lower === "dlv") return "go";
		if (
			lower === "coreclr" ||
			lower === "csharp" ||
			lower === "cs" ||
			lower === "netcoredbg" ||
			lower === "netcore" ||
			lower === "fsharp"
		) {
			return "dotnet";
		}
		if (lower === "xdebug" || lower === "dbgp") return "php";
		if (lower === "kotlin" || lower === "jvm") return "java";
		if (lower === "rdbg" || lower === "rails") return "ruby";
		if (lower === "codelldb" || lower === "lldb-dap") return "lldb";
	}
	return "node";
}

function normalizeRequestKind(raw: unknown): DebugRequestKind {
	return raw === "attach" ? "attach" : "launch";
}

function stringArray(raw: unknown): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const items = raw.filter((entry): entry is string => typeof entry === "string");
	return items.length > 0 ? items : undefined;
}

function stringRecord(raw: unknown): Record<string, string> | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw)) {
		if (typeof v === "string") out[k] = v;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function slugify(value: string): string {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
}

export function normalizeDebugConfiguration(
	raw: unknown,
	index: number,
): DebugConfiguration | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	const name =
		typeof obj.name === "string" && obj.name.trim().length > 0
			? obj.name.trim()
			: `Configuration ${index + 1}`;
	const id =
		typeof obj.id === "string" && obj.id.trim().length > 0
			? obj.id.trim()
			: `cfg-${index + 1}-${slugify(name)}`;
	const args = stringArray(obj.args);
	const env = stringRecord(obj.env);
	const adapterArgs = stringArray(obj.adapterArgs);
	const compounds = stringArray(obj.compounds);
	return {
		id,
		name,
		type: normalizeAdapterKind(obj.type),
		request: normalizeRequestKind(obj.request),
		...(typeof obj.program === "string" && obj.program.trim()
			? { program: obj.program.trim() }
			: {}),
		...(typeof obj.command === "string" && obj.command.trim()
			? { command: obj.command.trim() }
			: {}),
		...(args ? { args } : {}),
		...(typeof obj.cwd === "string" && obj.cwd.trim() ? { cwd: obj.cwd.trim() } : {}),
		...(env ? { env } : {}),
		...(typeof obj.port === "number" && Number.isInteger(obj.port) && obj.port > 0
			? { port: obj.port }
			: {}),
		...(typeof obj.host === "string" && obj.host.trim() ? { host: obj.host.trim() } : {}),
		...(obj.stopOnEntry === true ? { stopOnEntry: true } : {}),
		...(typeof obj.adapterCommand === "string" && obj.adapterCommand.trim()
			? { adapterCommand: obj.adapterCommand.trim() }
			: {}),
		...(adapterArgs ? { adapterArgs } : {}),
		...(compounds ? { compounds } : {}),
	};
}

function parseConfigurationsJson(rawText: string): DebugConfiguration[] {
	try {
		const cleaned = rawText
			.replace(/^\uFEFF/, "")
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.replace(/^\s*\/\/.*$/gm, "")
			.replace(/,\s*([}\]])/g, "$1");
		const parsed: unknown = JSON.parse(cleaned);
		const list = Array.isArray(parsed)
			? parsed
			: parsed &&
					typeof parsed === "object" &&
					Array.isArray((parsed as { configurations?: unknown }).configurations)
				? (parsed as { configurations: unknown[] }).configurations
				: [];
		const configs: DebugConfiguration[] = [];
		const seenIds = new Set<string>();
		for (let i = 0; i < list.length; i++) {
			const normalized = normalizeDebugConfiguration(list[i], i);
			if (!normalized) continue;
			let id = normalized.id;
			while (seenIds.has(id)) id = `${id}-${i}`;
			seenIds.add(id);
			configs.push({ ...normalized, id });
		}
		return configs;
	} catch {
		return [];
	}
}

function whichBinary(name: string): string | null {
	return Bun.which(name, { PATH: process.env.PATH ?? "" });
}

export function detectWorkspaceDebugConfigs(worktreeRoot: string): DebugConfiguration[] {
	return detectFrameworkWorkspaceConfigs(worktreeRoot);
}

/** Configurations launched by `all: true`: saved non-compound entries first, else auto targets. */
export function workspaceAllDebugConfigs(workspaceId: string): DebugConfiguration[] {
	const saved = readSavedWorkspaceDebugConfigs(workspaceId).filter((c) => !c.compounds);
	if (saved.length > 0) return saved;
	const root = workspaceRoot(workspaceId);
	return allAutoTargetConfigs(detectWorkspaceDebugConfigs(root));
}

export function readSavedWorkspaceDebugConfigs(workspaceId: string): DebugConfiguration[] {
	const root = workspaceRoot(workspaceId);
	const thinkrailFile = join(root, DEBUG_CONFIG_REL_PATH);
	if (existsSync(thinkrailFile)) {
		return parseConfigurationsJson(readFileSync(thinkrailFile, "utf8"));
	}
	const vscodeFile = join(root, VSCODE_LAUNCH_REL_PATH);
	if (existsSync(vscodeFile)) {
		return parseConfigurationsJson(readFileSync(vscodeFile, "utf8"));
	}
	return [];
}

export function loadWorkspaceDebugConfigs(workspaceId: string): DebugConfiguration[] {
	const root = workspaceRoot(workspaceId);
	const saved = readSavedWorkspaceDebugConfigs(workspaceId);
	const detected = detectWorkspaceDebugConfigs(root);
	if (detected.length === 0) return saved;
	const existingIds = new Set(saved.map((c) => c.id));
	const existingNames = new Set(saved.map((c) => c.name.toLowerCase()));
	const merged = [...saved];
	for (const candidate of detected) {
		if (existingIds.has(candidate.id) || existingNames.has(candidate.name.toLowerCase())) {
			continue;
		}
		merged.push(candidate);
	}
	return merged;
}

function normalizeSavedList(configs: readonly DebugConfiguration[]): DebugConfiguration[] {
	const normalized: DebugConfiguration[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < configs.length; i++) {
		const item = normalizeDebugConfiguration(configs[i], i);
		if (!item) continue;
		let id = item.id;
		while (seen.has(id)) id = `${id}-${i}`;
		seen.add(id);
		normalized.push({ ...item, id });
	}
	return normalized;
}

export function writeSavedWorkspaceDebugConfigs(
	workspaceId: string,
	configs: readonly DebugConfiguration[],
): DebugConfiguration[] {
	const normalized = normalizeSavedList(configs);
	const payload = `${JSON.stringify({ version: 1, configurations: normalized }, null, "\t")}\n`;
	writeWorktreeFile(workspaceId, DEBUG_CONFIG_REL_PATH, payload, { force: true });
	return normalized;
}

export function saveWorkspaceDebugConfigs(
	workspaceId: string,
	configs: readonly DebugConfiguration[],
): DebugConfiguration[] {
	writeSavedWorkspaceDebugConfigs(workspaceId, configs);
	return loadWorkspaceDebugConfigs(workspaceId);
}

export interface DebugConfigInput {
	id?: string;
	name: string;
	type?: DebugAdapterKind;
	request?: DebugRequestKind;
	program?: string;
	command?: string;
	args?: string[];
	cwd?: string;
	env?: Record<string, string>;
	port?: number;
	host?: string;
	stopOnEntry?: boolean;
	adapterCommand?: string;
	adapterArgs?: string[];
	compounds?: string[];
}

function uniqueConfigId(base: string, taken: Set<string>): string {
	const slug = slugify(base) || "config";
	let candidate = slug;
	let suffix = 2;
	while (taken.has(candidate)) {
		candidate = `${slug}-${suffix}`;
		suffix++;
	}
	return candidate;
}

export function createWorkspaceDebugConfig(
	workspaceId: string,
	input: DebugConfigInput,
): { config: DebugConfiguration; saved: DebugConfiguration[] } {
	const saved = readSavedWorkspaceDebugConfigs(workspaceId);
	const takenIds = new Set(saved.map((c) => c.id));
	const takenNames = new Set(saved.map((c) => c.name.toLowerCase()));
	const name = input.name.trim();
	if (!name) throw new Error("Debug configuration requires a non-empty name.");
	if (takenNames.has(name.toLowerCase())) {
		throw new Error(`A saved debug configuration named "${name}" already exists.`);
	}
	const id = input.id?.trim() ? input.id.trim() : uniqueConfigId(name, takenIds);
	if (takenIds.has(id)) {
		throw new Error(`A saved debug configuration with id "${id}" already exists.`);
	}
	const normalized = normalizeDebugConfiguration({ ...input, id, name }, saved.length);
	if (!normalized) throw new Error("Invalid debug configuration.");
	const next = writeSavedWorkspaceDebugConfigs(workspaceId, [
		...saved,
		{ ...normalized, id, name },
	]);
	return { config: next[next.length - 1] as DebugConfiguration, saved: next };
}

export function updateWorkspaceDebugConfig(
	workspaceId: string,
	configId: string,
	patch: Partial<DebugConfigInput>,
): { config: DebugConfiguration; saved: DebugConfiguration[] } {
	const saved = readSavedWorkspaceDebugConfigs(workspaceId);
	const index = saved.findIndex((candidate) => candidate.id === configId);
	if (index < 0) {
		if (detectWorkspaceDebugConfigs(workspaceRoot(workspaceId)).some((c) => c.id === configId)) {
			throw new Error(
				`"${configId}" is auto-detected and cannot be edited; create or edit a saved configuration instead.`,
			);
		}
		throw new Error(`Unknown debug configuration: ${configId}`);
	}
	const current = saved[index] as DebugConfiguration;
	const merged: Record<string, unknown> = { ...current };
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) continue;
		merged[key] = value;
	}
	const nextName = typeof patch.name === "string" ? patch.name.trim() : current.name;
	if (!nextName) throw new Error("Debug configuration requires a non-empty name.");
	const duplicateName = saved.some(
		(candidate, i) => i !== index && candidate.name.toLowerCase() === nextName.toLowerCase(),
	);
	if (duplicateName) {
		throw new Error(`A saved debug configuration named "${nextName}" already exists.`);
	}
	merged.name = nextName;
	merged.id = configId;
	const normalized = normalizeDebugConfiguration(merged, index);
	if (!normalized) throw new Error("Invalid debug configuration.");
	const next = saved.map((candidate, i) =>
		i === index ? { ...normalized, id: configId } : candidate,
	);
	const written = writeSavedWorkspaceDebugConfigs(workspaceId, next);
	return { config: written[index] as DebugConfiguration, saved: written };
}

export function deleteWorkspaceDebugConfig(
	workspaceId: string,
	configId: string,
): { deleted: DebugConfiguration; saved: DebugConfiguration[] } {
	const saved = readSavedWorkspaceDebugConfigs(workspaceId);
	const index = saved.findIndex((candidate) => candidate.id === configId);
	if (index < 0) {
		if (detectWorkspaceDebugConfigs(workspaceRoot(workspaceId)).some((c) => c.id === configId)) {
			throw new Error(
				`"${configId}" is auto-detected and is not stored in ${DEBUG_CONFIG_REL_PATH}; nothing to delete.`,
			);
		}
		throw new Error(`Unknown debug configuration: ${configId}`);
	}
	const deleted = saved[index] as DebugConfiguration;
	const written = writeSavedWorkspaceDebugConfigs(
		workspaceId,
		saved.filter((candidate) => candidate.id !== configId),
	);
	return { deleted, saved: written };
}

export function detectDebugAdapters(worktreeRoot?: string): DebugAdapterAvailability[] {
	const bun = whichBinary("bun");
	const node = whichBinary("node");
	const tsx = whichBinary("tsx");
	const python = resolveWorkspacePython(worktreeRoot);
	const dotnet = whichBinary("dotnet");
	const netcoredbg = whichBinary("netcoredbg");
	const php = whichBinary("php");
	const dlv = whichBinary("dlv");
	const go = whichBinary("go");
	const lldbDap = whichBinary("lldb-dap") ?? whichBinary("lldb-vscode") ?? whichBinary("codelldb");
	const cargo = whichBinary("cargo");
	const java = whichBinary("java");
	const rdbg = whichBinary("rdbg");
	const ruby = whichBinary("ruby");
	const sh = whichBinary("bash") ?? whichBinary("sh");
	const tsRuntime = bun ?? tsx ?? node;

	return [
		{
			type: "typescript",
			available: tsRuntime !== null,
			...(tsRuntime ? { binaryPath: tsRuntime } : {}),
			installHint: "Runs & debugs TypeScript via Bun, tsx, or Node.js (>= 22.19) V8 Inspector.",
		},
		{
			type: "bun",
			available: bun !== null,
			...(bun ? { binaryPath: bun } : {}),
			installHint: "Install Bun (https://bun.sh) for built-in TypeScript/JavaScript debugging.",
		},
		{
			type: "node",
			available: node !== null,
			...(node ? { binaryPath: node } : {}),
			installHint: "Install Node.js (>= 20) for built-in V8 Inspector debugging.",
		},
		{
			type: "dotnet",
			available: dotnet !== null || netcoredbg !== null,
			...(netcoredbg ? { binaryPath: netcoredbg } : dotnet ? { binaryPath: dotnet } : {}),
			installHint: netcoredbg
				? "Ready (.NET SDK + netcoredbg DAP)."
				: dotnet
					? "Run ready via dotnet SDK; install netcoredbg for breakpoints & stepping."
					: "Install .NET SDK (https://dot.net) and netcoredbg (DAP).",
		},
		{
			type: "php",
			available: php !== null,
			...(php ? { binaryPath: php } : {}),
			installHint: "Built-in Xdebug (DBGp) driver: install PHP + Xdebug 3 (pecl install xdebug).",
		},
		{
			type: "python",
			available: python !== null,
			...(python ? { binaryPath: python } : {}),
			installHint:
				"Auto-detects .venv/venv; install debugpy (`pip install debugpy`) for debugging.",
		},
		{
			type: "go",
			available: dlv !== null || go !== null,
			...(dlv ? { binaryPath: dlv } : go ? { binaryPath: go } : {}),
			installHint: dlv
				? "Ready (Delve DAP)."
				: "Install Delve: go install github.com/go-delve/delve/cmd/dlv@latest",
		},
		{
			type: "rust",
			available: cargo !== null && lldbDap !== null,
			...(lldbDap ? { binaryPath: lldbDap } : cargo ? { binaryPath: cargo } : {}),
			installHint: "Install LLVM lldb-dap or CodeLLDB alongside Cargo.",
		},
		{
			type: "java",
			available: java !== null,
			...(java ? { binaryPath: java } : {}),
			installHint: "Runs via JDK/Gradle/Maven; attach any Java DAP adapter via adapterCommand.",
		},
		{
			type: "ruby",
			available: rdbg !== null || ruby !== null,
			...(rdbg ? { binaryPath: rdbg } : ruby ? { binaryPath: ruby } : {}),
			installHint: "Install Ruby debug gem (`gem install debug`) for rdbg DAP.",
		},
		{
			type: "lldb",
			available: lldbDap !== null,
			...(lldbDap ? { binaryPath: lldbDap } : {}),
			installHint: "Install Xcode Command Line Tools (lldb-dap) or CodeLLDB.",
		},
		{
			type: "shell",
			available: sh !== null,
			...(sh ? { binaryPath: sh } : {}),
			installHint: "Runs scripts with bash/sh.",
		},
		{
			type: "dap",
			available: true,
			installHint: "Configure any DAP-compatible adapterCommand in .thinkrail/debug.json.",
		},
	];
}

export function resolveCurrentFileConfig(currentFile: string): DebugConfiguration {
	const ext = extname(currentFile).toLowerCase();
	let type: DebugAdapterKind = "node";
	if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") {
		type = "typescript";
	} else if (ext === ".js" || ext === ".mjs" || ext === ".cjs" || ext === ".jsx") {
		type = whichBinary("node") ? "node" : "bun";
	} else if (
		ext === ".cs" ||
		ext === ".csx" ||
		ext === ".fs" ||
		ext === ".fsx" ||
		ext === ".csproj" ||
		ext === ".fsproj"
	) {
		type = "dotnet";
	} else if (ext === ".php" || ext === ".phtml") {
		type = "php";
	} else if (ext === ".py") {
		type = "python";
	} else if (ext === ".go") {
		type = "go";
	} else if (ext === ".rs") {
		type = "rust";
	} else if (ext === ".java" || ext === ".kt" || ext === ".kts") {
		type = "java";
	} else if (ext === ".rb") {
		type = "ruby";
	} else if (
		ext === ".c" ||
		ext === ".cpp" ||
		ext === ".cc" ||
		ext === ".cxx" ||
		ext === ".swift"
	) {
		type = "lldb";
	} else if (ext === ".sh" || ext === ".bash" || ext === ".zsh") {
		type = "shell";
	}
	return {
		id: "__current_file__",
		name: `Current File (${currentFile})`,
		type,
		request: "launch",
		program: currentFile,
	};
}
