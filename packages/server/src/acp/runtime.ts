import { type ChildProcessByStdio, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs, constants as fsConstants } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import {
	type AuthMethod,
	type ClientApp,
	type ClientConnection,
	client,
	type InitializeResponse,
	methods,
	ndJsonStream,
	type SessionNotification,
} from "@agentclientprotocol/sdk";
import * as AcpV2 from "@agentclientprotocol/sdk/experimental/v2";
import {
	ACP_START_TIMEOUT_MAX_MS,
	ACP_START_TIMEOUT_MIN_MS,
	type AcpAccountQuota,
	type AcpAuthMethodSummary,
	type AcpAuthStatusEvent,
	type AcpAuthTerminalEvent,
	type AcpAvailableCommand,
	type AcpClientCheckResult,
	type AcpClientConfig,
	type AcpConfigOption,
	type AcpInteractionField,
	type AcpInteractionOption,
	type AcpInteractionReply,
	type AcpInteractionRequest,
	type AcpInteractionValue,
	type AcpPermissionOption,
	type AcpPermissionRequest,
	type AcpPlanEntry,
	type AcpSessionEvent,
	type AcpSessionSnapshot,
	type AcpSessionState,
	type AcpSessionSummary,
	type AcpToolCallSummary,
	type AcpTranscriptEntry,
	type AcpUsage,
	DEFAULT_ACP_START_TIMEOUT_MS,
	type ExtUiRequest,
	IMAGE_MAX_BASE64_BYTES,
	type ImageContent,
	isAcpClientConfig,
	normalizeSessionTitle,
} from "@thinkrail/contracts";
import { type IPty, spawn as spawnPty } from "bun-pty";
import { logger } from "../log";
import { loadAcpSessionData, saveAcpSessionData } from "../persistence";
import { resolveExecutable } from "./executable";
import { type ClaudeAuthProbeResult, resolveClaudeCliExecutable } from "./store";

const ACP_V1 = 1;
const ACP_V2 = 2;
const ACP_AUTH_TIMEOUT_MS = 10 * 60 * 1000;
const ACP_AUTH_TERMINAL_TIMEOUT_MS = 15 * 60 * 1000;
const ACP_AUTH_TERMINAL_OUTPUT_LIMIT = 8 * 1024 * 1024;
const ACP_AUTH_TERMINAL_INPUT_LIMIT = 32 * 1024;
const ACP_AUTH_TERMINAL_LIMIT = 4;
const ACP_AUTH_METHOD_LIMIT = 16;
const ACP_ARGUMENT_LIMIT = 128;
const ACP_ENVIRONMENT_LIMIT = 64;
const ACP_CONFIG_ID_LIMIT = 128;
const ACP_CONFIG_NAME_LIMIT = 256;
const ACP_CONFIG_VALUE_LIMIT = 256;
const ACP_CONFIG_DESCRIPTION_LIMIT = 1024;
const ACP_CONFIG_CHOICE_NAME_LIMIT = 256;
const ACP_CONFIG_CHOICE_VALUE_LIMIT = 256;
const ACP_MESSAGE_LIMIT = 800;
const ACP_TRANSCRIPT_CHAR_LIMIT = 1_000_000;
const ACP_ENTRY_CHAR_LIMIT = 100_000;
const ACP_PENDING_MESSAGE_LIMIT = 128;
const ACP_MODE_LIMIT = 100;
const ACP_MODE_ID_LIMIT = 128;
const ACP_MODE_NAME_LIMIT = 256;
const ACP_PLAN_ENTRY_LIMIT = 100;
const ACP_PLAN_TEXT_LIMIT = 10_000;
const ACP_AVAILABLE_COMMAND_LIMIT = 100;
const ACP_COMMAND_NAME_LIMIT = 128;
const ACP_COMMAND_DESCRIPTION_LIMIT = 2_048;
const ACP_COMMAND_HINT_LIMIT = 2_048;
const ACP_CONFIG_OPTION_LIMIT = 32;
const ACP_MODEL_OPTION_VALUES_LIMIT = 100;
const ACP_IMAGE_CHAR_LIMIT = IMAGE_MAX_BASE64_BYTES;
const ACP_READ_FILE_BYTE_LIMIT = 2 * 1024 * 1024;
const ACP_WRITE_FILE_BYTE_LIMIT = 2 * 1024 * 1024;
const ACP_TERMINAL_COUNT_LIMIT = 10;
const ACP_TERMINAL_OUTPUT_LIMIT = 1024 * 1024;
const ACP_PERMISSION_TIMEOUT_MS = 5 * 60 * 1000;
const ACP_INTERACTION_TIMEOUT_MS = 5 * 60 * 1000;
const ACP_INTERACTION_ID_LIMIT = 128;
const ACP_INTERACTION_TITLE_LIMIT = 2_000;
const ACP_INTERACTION_DESCRIPTION_LIMIT = 4_000;
const ACP_INTERACTION_OPTION_LIMIT = 64;
const ACP_INTERACTION_FIELD_LIMIT = 32;
const ACP_INTERACTION_VALUE_LIMIT = 100_000;
const ACP_SESSION_LIMIT = 500;
const ACP_PERSIST_DEBOUNCE_MS = 100;
const ACP_PERSIST_RETRY_MS = 500;

type ChildProcess = ChildProcessByStdio<
	import("node:stream").Writable,
	import("node:stream").Readable,
	import("node:stream").Readable
>;
type TerminalChild = ChildProcessByStdio<
	null,
	import("node:stream").Readable,
	import("node:stream").Readable
>;
type ManagedChild = {
	exitCode: number | null;
	signalCode: NodeJS.Signals | null;
	kill: (signal?: NodeJS.Signals | number) => boolean;
};

type AcpProtocolVersion = typeof ACP_V1 | typeof ACP_V2;

type WireConnection =
	| { version: typeof ACP_V1; child: ChildProcess; connection: ClientConnection }
	| { version: typeof ACP_V2; child: ChildProcess; connection: AcpV2.ClientConnection };

const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, "g");

function isLoopbackHost(hostname: string): boolean {
	return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function extractSafeAuthUrlAndCode(raw: string): { url?: string; code?: string } {
	const cleaned = raw.replace(ANSI_ESCAPE_RE, "");
	let url: string | undefined;
	for (const match of cleaned.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) {
		const candidate = (match[0] ?? "").replace(/[.,;:!?]+$/, "");
		try {
			const parsed = new URL(candidate);
			if (
				parsed.protocol === "https:" ||
				(parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))
			) {
				url = parsed.toString();
				break;
			}
		} catch {
			// Skip malformed URL candidates.
		}
	}
	const codeMatch =
		/(?:code|codigo|código)[:\s]+([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/i.exec(cleaned) ??
		/[?&]user_code=([A-Z0-9-]{4,16})/i.exec(cleaned);
	const code = codeMatch?.[1]?.toUpperCase();
	return {
		...(url ? { url } : {}),
		...(code ? { code } : {}),
	};
}

function extractUrlFromAuthResult(result: unknown): string | undefined {
	if (!result || typeof result !== "object") return undefined;
	const rec = result as Record<string, unknown>;
	const candidates = [
		rec.url,
		rec.authUrl,
		rec.loginUrl,
		rec.verificationUri,
		rec.verification_uri,
		rec.verificationUriComplete,
		rec.verification_uri_complete,
		rec._meta && typeof rec._meta === "object"
			? (rec._meta as Record<string, unknown>).url
			: undefined,
	];
	for (const candidate of candidates) {
		if (typeof candidate === "string") {
			const extracted = extractSafeAuthUrlAndCode(candidate);
			if (extracted.url) return extracted.url;
		}
	}
	return undefined;
}

interface AcpInitialization {
	protocolVersion: number;
	authMethods: RuntimeAuthMethod[];
	canResumeSession: boolean;
	canLogout: boolean;
	supportsHttpMcp: boolean;
	supportsSseMcp: boolean;
	agentTitle?: string;
	agentVersion?: string;
	accountLabel?: string;
	accountPlan?: string;
	accountQuotas?: AcpAccountQuota[];
}

const CLI_ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

function stripAnsi(text: string): string {
	return text.replace(CLI_ANSI_ESCAPE_RE, "").replace(/\r/g, "");
}

function isAgyCli(command: string): boolean {
	const name = basename(command).toLowerCase();
	return name === "agy" || name === "agy.exe";
}

function isClaudeAcpCommand(command: string): boolean {
	return basename(command).toLowerCase().includes("claude");
}

export function parseAntigravityLoginStatus(output: string): {
	authenticated: boolean;
	accountLabel?: string;
	accountPlan?: string;
} {
	const clean = stripAnsi(output);
	const match = /Signed in as\s+([^\s(]+)\s*(?:\(([^)]+)\))?/i.exec(clean);
	if (!match?.[1]) return { authenticated: false };
	const plan = match[2]?.trim();
	return {
		authenticated: true,
		accountLabel: match[1].trim(),
		...(plan ? { accountPlan: plan } : {}),
	};
}

export function parseAntigravityUsage(output: string): AcpAccountQuota[] {
	const clean = stripAnsi(output);
	const quotas: AcpAccountQuota[] = [];
	for (const rawLine of clean.split("\n")) {
		const line = rawLine.trim();
		if (!line || /^quota:?$/i.test(line)) continue;
		const match = /^(.+?)(?:\t+|\s{2,})(.+?)(?:\t+|\s{2,})(\d+%)(?:(?:\t+|\s{2,})(.+))?$/.exec(
			line,
		);
		if (!match?.[1] || !match[2] || !match[3]) continue;
		const resetsAt = match[4]?.trim();
		quotas.push({
			label: match[1].trim(),
			window: match[2].trim(),
			remaining: match[3].trim(),
			...(resetsAt ? { resetsAt } : {}),
		});
	}
	return quotas;
}

async function execCliText(
	command: string,
	args: readonly string[],
	timeoutMs: number,
): Promise<{ code: number; stdout: string }> {
	return new Promise((resolvePromise) => {
		let settled = false;
		let stdout = "";
		let child:
			| ChildProcessByStdio<null, import("node:stream").Readable, import("node:stream").Readable>
			| undefined;
		const finish = (code: number) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolvePromise({ code, stdout });
		};
		const timer = setTimeout(() => {
			try {
				child?.kill("SIGKILL");
			} catch {}
			finish(-1);
		}, timeoutMs);
		try {
			child = spawn(command, [...args], {
				stdio: ["ignore", "pipe", "pipe"],
				windowsHide: true,
			});
			child.stdout.setEncoding("utf8");
			child.stdout.on("data", (chunk: string) => {
				if (stdout.length < 32_768) stdout += chunk;
			});
			child.on("error", () => finish(-1));
			child.on("close", (code) => finish(code ?? -1));
		} catch {
			finish(-1);
		}
	});
}

async function probeAntigravityCli(command: string): Promise<{
	authenticated?: boolean;
	accountLabel?: string;
	accountPlan?: string;
	accountQuotas?: AcpAccountQuota[];
} | null> {
	if (!isAgyCli(command)) return null;
	const statusRes = await execCliText(command, ["login", "--status"], 4_000);
	const status =
		statusRes.code === 0 ? parseAntigravityLoginStatus(statusRes.stdout) : { authenticated: false };
	if (!status.authenticated) {
		return { authenticated: false };
	}
	const usageRes = await execCliText(command, ["usage"], 6_000);
	const quotas = usageRes.code === 0 ? parseAntigravityUsage(usageRes.stdout) : [];
	return {
		authenticated: true,
		...(status.accountLabel ? { accountLabel: status.accountLabel } : {}),
		...(status.accountPlan ? { accountPlan: status.accountPlan } : {}),
		...(quotas.length > 0 ? { accountQuotas: quotas } : {}),
	};
}

export function parseClaudeAuthStatus(output: string): {
	authenticated: boolean;
	accountLabel?: string;
	accountPlan?: string;
} | null {
	try {
		const parsed: unknown = JSON.parse(stripAnsi(output).trim());
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
		const rec = parsed as Record<string, unknown>;
		if (rec.loggedIn !== true) return { authenticated: false };
		const email = typeof rec.email === "string" && rec.email.trim() ? rec.email.trim() : undefined;
		const orgName =
			typeof rec.orgName === "string" && rec.orgName.trim() ? rec.orgName.trim() : undefined;
		const sub =
			typeof rec.subscriptionType === "string" && rec.subscriptionType.trim()
				? rec.subscriptionType.trim()
				: undefined;
		const accountLabel = email ?? orgName;
		return {
			authenticated: true,
			...(accountLabel ? { accountLabel } : {}),
			...(sub ? { accountPlan: sub } : {}),
		};
	} catch {
		return null;
	}
}

export async function probeClaudeCliStatus(): Promise<{
	authenticated: boolean;
	accountLabel?: string;
	accountPlan?: string;
} | null> {
	const cli = resolveClaudeCliExecutable();
	if (!cli) return null;
	const res = await execCliText(
		cli.command,
		[...cli.argsPrefix, "auth", "status", "--json"],
		4_000,
	);
	if (res.code !== 0 && !res.stdout.trim()) return null;
	return parseClaudeAuthStatus(res.stdout);
}

function extractAccountLabel(value: unknown): string | undefined {
	if (!value || typeof value !== "object") return undefined;
	const rec = value as Record<string, unknown>;
	for (const key of ["email", "account", "user", "username", "login"]) {
		const v = rec[key];
		if (typeof v === "string" && v.trim()) return v.trim();
		if (v && typeof v === "object") {
			const nested = (v as Record<string, unknown>).email ?? (v as Record<string, unknown>).name;
			if (typeof nested === "string" && nested.trim()) return nested.trim();
		}
	}
	if (rec._meta && typeof rec._meta === "object") {
		const meta = rec._meta as Record<string, unknown>;
		for (const inner of Object.values(meta)) {
			const found = extractAccountLabel(inner);
			if (found) return found;
		}
	}
	return undefined;
}

function extractAccountPlan(value: unknown): string | undefined {
	if (!value || typeof value !== "object") return undefined;
	const rec = value as Record<string, unknown>;
	for (const key of ["accountPlan", "plan", "subscriptionType", "tier", "membership"]) {
		const v = rec[key];
		if (typeof v === "string" && v.trim()) return cleanAuthLabel(v, 64) ?? undefined;
		if (v && typeof v === "object") {
			const nested = (v as Record<string, unknown>).name ?? (v as Record<string, unknown>).label;
			if (typeof nested === "string" && nested.trim()) {
				return cleanAuthLabel(nested, 64) ?? undefined;
			}
		}
	}
	if (rec._meta && typeof rec._meta === "object") {
		const meta = rec._meta as Record<string, unknown>;
		for (const inner of Object.values(meta)) {
			const found = extractAccountPlan(inner);
			if (found) return found;
		}
	}
	return undefined;
}

function extractAccountQuotas(value: unknown): AcpAccountQuota[] {
	if (!value || typeof value !== "object") return [];
	const rec = value as Record<string, unknown>;
	const rawList = Array.isArray(rec.accountQuotas)
		? rec.accountQuotas
		: Array.isArray(rec.quotas)
			? rec.quotas
			: null;
	if (rawList) {
		const parsed: AcpAccountQuota[] = [];
		for (const item of rawList.slice(0, 16)) {
			if (!item || typeof item !== "object") continue;
			const q = item as Record<string, unknown>;
			const label = cleanAuthLabel(q.label, 80);
			const window = cleanAuthLabel(q.window, 80);
			const remaining = cleanAuthLabel(q.remaining, 40);
			const resetsAt = cleanAuthLabel(q.resetsAt, 64);
			if (label && window && remaining) {
				parsed.push({ label, window, remaining, ...(resetsAt ? { resetsAt } : {}) });
			}
		}
		if (parsed.length > 0) return parsed;
	}
	if (rec._meta && typeof rec._meta === "object") {
		const meta = rec._meta as Record<string, unknown>;
		for (const inner of Object.values(meta)) {
			const found = extractAccountQuotas(inner);
			if (found.length > 0) return found;
		}
	}
	return [];
}

export function extractAccountMetadata(value: unknown): {
	accountLabel?: string;
	accountPlan?: string;
	accountQuotas?: AcpAccountQuota[];
} {
	const accountLabel = extractAccountLabel(value);
	const accountPlan = extractAccountPlan(value);
	const accountQuotas = extractAccountQuotas(value);
	return {
		...(accountLabel ? { accountLabel } : {}),
		...(accountPlan ? { accountPlan } : {}),
		...(accountQuotas.length > 0 ? { accountQuotas } : {}),
	};
}

function isAcpAuthRequiredError(error: unknown): boolean {
	if (!error || typeof error !== "object") return false;
	const code = (error as { code?: unknown }).code;
	if (code === -32000) return true;
	const message = error instanceof Error ? error.message : String(error);
	return /auth|login|sign.?in|unauthoriz|credential/i.test(message);
}

type ConnectedAcp = WireConnection & { initialized: AcpInitialization };

interface RuntimeAuthMethod {
	id: string;
	name: string;
	description?: string | null;
	type?: "agent" | "terminal";
	args?: string[];
	env?: Record<string, string> | Array<{ name: string; value: string }>;
	launchDataValid?: boolean;
}

type PermissionOutcome = { outcome: "cancelled" } | { outcome: "selected"; optionId: string };

interface NormalizedSessionSetup {
	sessionId: string;
	modes: Array<{ id: string; name: string }>;
	currentMode: string | null;
	configOptions: AcpConfigOption[];
	booleanConfigOptionIds: string[];
	availableCommands: AcpAvailableCommand[];
}

interface V2PromptTurn {
	sawActivity: boolean;
	resolve: () => void;
	promise: Promise<void>;
}

interface StoredAcpSession {
	snapshot: AcpSessionSnapshot;
	agentSessionId: string;
	clientSignature: string;
	canLoadSession: boolean;
}

interface StoredAcpData {
	version: 1;
	sessions: StoredAcpSession[];
}

interface PendingPermission {
	sessionId: string;
	requestId: string;
	toolCallId: string;
	title: string;
	options: AcpPermissionOption[];
	resolve: (outcome: PermissionOutcome) => void;
	timer: ReturnType<typeof setTimeout>;
	abortSignal?: AbortSignal;
	abortListener?: () => void;
}

type PendingPermissionInput = Pick<
	PendingPermission,
	"requestId" | "toolCallId" | "title" | "options"
>;

type InteractionOutcome =
	{ action: "submit"; values?: Record<string, AcpInteractionValue> } | { action: "cancel" };

interface PendingInteraction {
	sessionId: string;
	request: AcpInteractionRequest;
	resolve: (outcome: InteractionOutcome) => void;
	timer: ReturnType<typeof setTimeout>;
	abortEntries: Array<{ signal: AbortSignal; listener: () => void }>;
}

interface TerminalProcess {
	child: TerminalChild;
	output: string;
	truncated: boolean;
	outputByteLimit: number;
	exitStatus: { exitCode: number | null; signal: string | null } | null;
	exited: Promise<void>;
}

interface LiveAcpSession {
	connection: ConnectedAcp;
	agentSessionId: string;
	promptRunning: boolean;
	v2PromptTurn: V2PromptTurn | null;
	v2StateUpdateReceived: boolean;
	booleanConfigOptionIds: Set<string>;
	closing: boolean;
	pendingPermission: PendingPermission | null;
	pendingInteraction: PendingInteraction | null;
	terminals: Map<string, TerminalProcess>;
	pendingMessages: Map<string, AcpTranscriptEntry>;
}

interface PendingAcpConnection {
	clientId: string;
	clientKey: string;
	connection: WireConnection | null;
	cancelled: boolean;
	cancelledPromise: Promise<never>;
	rejectCancelled: () => void;
	settled: Promise<void>;
	resolveSettled: () => void;
}

interface AuthTerminal {
	id: string;
	clientId: string;
	clientKey: string;
	configSignature: string;
	pty: IPty;
	outputBytes: number;
	cancelled: boolean;
	timer: ReturnType<typeof setTimeout>;
	exited: Promise<void>;
	resolveExited: () => void;
	killTimer?: ReturnType<typeof setTimeout>;
	skipConfigCheck?: boolean;
}

export interface AcpMcpHttpServer {
	type: "http";
	name: string;
	url: string;
	headers: Array<{ name: string; value: string }>;
}

export interface AcpMcpSseServer {
	type: "sse";
	name: string;
	url: string;
	headers: Array<{ name: string; value: string }>;
}

export interface AcpMcpStdioServer {
	type: "stdio";
	name: string;
	command: string;
	args: string[];
	env: Array<{ name: string; value: string }>;
}

export type AcpMcpServerConfig = AcpMcpHttpServer | AcpMcpSseServer | AcpMcpStdioServer;

export interface AcpSessionManagerOptions {
	getClient: (id: string) => AcpClientConfig | undefined;
	getStartTimeout?: () => number;
	resolveWorkspaceCwd: (workspaceId: string) => string;
	resolveMcpServers?: (workspaceId: string, cwd: string, sessionId: string) => AcpMcpServerConfig[];
	publish: (event: AcpSessionEvent) => void;
	publishAuthTerminal: (clientKey: string, event: AcpAuthTerminalEvent) => boolean;
	publishAuthEvent?: (clientKey: string, event: AcpAuthStatusEvent) => void;
	probeClaudeAuth?: () => Promise<ClaudeAuthProbeResult | null>;
	clientVersion: string;
}

const log = logger("acp");

class UnsupportedAcpProtocolError extends Error {}

class AcpTimeoutError extends Error {
	readonly timeoutMs: number;
	constructor(timeoutMs: number) {
		super(`ACP request timed out after ${timeoutMs} ms.`);
		this.name = "AcpTimeoutError";
		this.timeoutMs = timeoutMs;
	}
}

class AcpExecutableUnavailableError extends Error {
	constructor() {
		super("ACP executable is unavailable.");
		this.name = "AcpExecutableUnavailableError";
	}
}

function normalizeAcpStartTimeout(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_ACP_START_TIMEOUT_MS;
	return Math.min(ACP_START_TIMEOUT_MAX_MS, Math.max(ACP_START_TIMEOUT_MIN_MS, Math.trunc(value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emptySnapshot(summary: AcpSessionSummary): AcpSessionSnapshot {
	return {
		summary,
		messages: [],
		toolCalls: [],
		plan: [],
		modes: [],
		currentMode: null,
		configOptions: [],
		availableCommands: [],
		usage: null,
		permission: null,
		interaction: null,
	};
}

function normalizeAcpArguments(value: unknown): string[] | null {
	if (!Array.isArray(value) || value.length > ACP_ARGUMENT_LIMIT) return null;
	const normalized: string[] = [];
	let totalBytes = 0;
	for (const argument of value) {
		if (typeof argument !== "string" || argument.length > 4096 || argument.includes("\0")) {
			return null;
		}
		totalBytes += Buffer.byteLength(argument, "utf8");
		if (totalBytes > 32_768) return null;
		normalized.push(argument);
	}
	return normalized;
}

function normalizeAcpEnvironment(value: unknown): Record<string, string> | null {
	let entries: Array<[unknown, unknown]>;
	if (Array.isArray(value)) {
		if (value.length > ACP_ENVIRONMENT_LIMIT) return null;
		entries = value.map((entry): [unknown, unknown] =>
			isRecord(entry) ? [entry.name, entry.value] : [undefined, undefined],
		);
	} else if (isRecord(value)) {
		entries = Object.entries(value);
		if (entries.length > ACP_ENVIRONMENT_LIMIT) return null;
	} else {
		return null;
	}
	const env = Object.create(null) as Record<string, string>;
	const seenNames = new Set<string>();
	let totalBytes = 0;
	for (const [rawName, rawValue] of entries) {
		if (typeof rawName !== "string" || typeof rawValue !== "string") return null;
		const nameKey = process.platform === "win32" ? rawName.toUpperCase() : rawName;
		if (
			!/^[A-Za-z_][A-Za-z0-9_]*$/.test(rawName) ||
			rawName.length > 128 ||
			rawValue.length > 8192 ||
			rawValue.includes("\0") ||
			seenNames.has(nameKey)
		) {
			return null;
		}
		seenNames.add(nameKey);
		totalBytes += Buffer.byteLength(rawName, "utf8") + Buffer.byteLength(rawValue, "utf8");
		if (totalBytes > 32_768) return null;
		Object.defineProperty(env, rawName, {
			value: rawValue,
			enumerable: true,
			configurable: true,
			writable: true,
		});
	}
	return env;
}

function normalizeConfigOption(
	option: {
		id: string;
		name: string;
		type: "select" | "boolean";
		currentValue: string | boolean;
		options?:
			| Array<{ value: string; name: string }>
			| Array<{ group: string; name: string; options: Array<{ value: string; name: string }> }>;
		description?: string | null;
		category?: string | null;
	},
	maxOptions = ACP_MODEL_OPTION_VALUES_LIMIT,
): AcpConfigOption | null {
	if (
		!boundedString(option.id, ACP_CONFIG_ID_LIMIT) ||
		!boundedString(option.name, ACP_CONFIG_NAME_LIMIT) ||
		!boundedString(String(option.currentValue), ACP_CONFIG_VALUE_LIMIT)
	) {
		return null;
	}
	const values =
		option.type === "boolean"
			? [
					{ value: "true", name: "On" },
					{ value: "false", name: "Off" },
				]
			: (option.options ?? []);
	const options: Array<{ value: string; name: string }> = [];
	for (const entry of values) {
		const choices = "group" in entry ? entry.options : [entry];
		for (const choice of choices) {
			if (options.length >= maxOptions) break;
			if (
				!boundedString(choice.value, ACP_CONFIG_CHOICE_VALUE_LIMIT) ||
				!boundedString(choice.name, ACP_CONFIG_CHOICE_NAME_LIMIT)
			) {
				continue;
			}
			options.push({ value: choice.value, name: choice.name });
		}
		if (options.length >= maxOptions) break;
	}
	return {
		id: option.id,
		name: option.name,
		currentValue: String(option.currentValue),
		options,
		...(boundedString(option.description, ACP_CONFIG_DESCRIPTION_LIMIT)
			? { description: option.description }
			: {}),
		...(typeof option.category === "string" && option.category.length <= 128
			? { category: option.category }
			: {}),
	};
}

function normalizeV1ConfigOptions(
	values: Parameters<typeof normalizeConfigOption>[0][] | null | undefined,
): AcpConfigOption[] {
	return (values ?? []).slice(0, ACP_CONFIG_OPTION_LIMIT).flatMap((option) => {
		const normalized = normalizeConfigOption(option);
		return normalized ? [normalized] : [];
	});
}

function normalizeV2ConfigOptions(options: unknown): {
	configOptions: AcpConfigOption[];
	booleanConfigOptionIds: string[];
} {
	const rawOptions = Array.isArray(options) ? options.slice(0, ACP_CONFIG_OPTION_LIMIT) : [];
	const configOptions: AcpConfigOption[] = [];
	const booleanConfigOptionIds: string[] = [];
	for (const rawOption of rawOptions) {
		if (!isRecord(rawOption)) continue;
		const { configId, name, type, currentValue } = rawOption;
		if (
			typeof configId !== "string" ||
			typeof name !== "string" ||
			!boundedString(configId, ACP_CONFIG_ID_LIMIT) ||
			!boundedString(name, ACP_CONFIG_NAME_LIMIT) ||
			!boundedString(String(currentValue), ACP_CONFIG_VALUE_LIMIT) ||
			(type !== "select" && type !== "boolean") ||
			(typeof currentValue !== "string" && typeof currentValue !== "boolean")
		) {
			continue;
		}
		const choices: AcpConfigOption["options"] = [];
		if (type === "select" && Array.isArray(rawOption.options)) {
			for (const rawEntry of rawOption.options) {
				const group =
					isRecord(rawEntry) && Array.isArray(rawEntry.options) ? rawEntry.options : [rawEntry];
				for (const rawChoice of group) {
					if (choices.length >= ACP_MODEL_OPTION_VALUES_LIMIT) break;
					if (
						isRecord(rawChoice) &&
						boundedString(rawChoice.value, ACP_CONFIG_CHOICE_VALUE_LIMIT) &&
						boundedString(rawChoice.name, ACP_CONFIG_CHOICE_NAME_LIMIT)
					) {
						choices.push({ value: rawChoice.value, name: rawChoice.name });
					}
				}
				if (choices.length >= ACP_MODEL_OPTION_VALUES_LIMIT) break;
			}
		}
		const option = normalizeConfigOption({
			id: configId,
			name,
			type,
			currentValue,
			options: choices,
			...(typeof rawOption.description === "string" &&
			rawOption.description.length <= ACP_CONFIG_DESCRIPTION_LIMIT
				? { description: rawOption.description }
				: {}),
			...(typeof rawOption.category === "string" && rawOption.category.length <= 128
				? { category: rawOption.category }
				: {}),
		});
		if (!option) continue;
		configOptions.push(option);
		if (type === "boolean") booleanConfigOptionIds.push(configId);
	}
	return {
		configOptions,
		booleanConfigOptionIds,
	};
}

function normalizeV2SessionSetup(
	sessionId: string,
	setup: {
		configOptions?: unknown;
		availableCommands?: unknown;
	},
): NormalizedSessionSetup {
	const { configOptions, booleanConfigOptionIds } = normalizeV2ConfigOptions(setup.configOptions);
	const modeOption = configOptions.find((option) => option.category === "mode");
	return {
		sessionId,
		modes: modeOption?.options.map(({ value, name }) => ({ id: value, name })) ?? [],
		currentMode: modeOption?.currentValue ?? null,
		configOptions,
		booleanConfigOptionIds,
		availableCommands: normalizeV2AvailableCommands(setup.availableCommands),
	};
}

function normalizeV2AvailableCommands(commands: unknown): AcpAvailableCommand[] {
	return normalizeAcpAvailableCommands(commands);
}

function normalizeAcpPlanEntries(entries: unknown): AcpPlanEntry[] {
	if (!Array.isArray(entries)) return [];
	const normalized: AcpPlanEntry[] = [];
	for (const entry of entries.slice(0, ACP_PLAN_ENTRY_LIMIT)) {
		if (
			!isRecord(entry) ||
			!boundedString(entry.content, ACP_PLAN_TEXT_LIMIT) ||
			!["pending", "in_progress", "completed"].includes(String(entry.status)) ||
			!["high", "medium", "low"].includes(String(entry.priority))
		) {
			continue;
		}
		normalized.push({
			content: entry.content,
			status: entry.status as AcpPlanEntry["status"],
			priority: entry.priority as AcpPlanEntry["priority"],
		});
	}
	return normalized;
}

function normalizeAcpAvailableCommands(commands: unknown): AcpAvailableCommand[] {
	if (!Array.isArray(commands)) return [];
	const normalized: AcpAvailableCommand[] = [];
	for (const command of commands.slice(0, ACP_AVAILABLE_COMMAND_LIMIT)) {
		if (
			!isRecord(command) ||
			!boundedString(command.name, ACP_COMMAND_NAME_LIMIT) ||
			!boundedString(command.description, ACP_COMMAND_DESCRIPTION_LIMIT)
		) {
			continue;
		}
		const input = isRecord(command.input) ? command.input : null;
		const inputHint =
			typeof command.inputHint === "string"
				? command.inputHint
				: input && (input.type === undefined || input.type === "text")
					? input.hint
					: undefined;
		normalized.push({
			name: command.name,
			description: command.description,
			...(boundedString(inputHint, ACP_COMMAND_HINT_LIMIT) ? { inputHint } : {}),
		});
	}
	return normalized;
}

function normalizeV1SessionSetup(setup: {
	sessionId: string;
	modes?: { currentModeId: string; availableModes: Array<{ id: string; name: string }> } | null;
	configOptions?: Parameters<typeof normalizeConfigOption>[0][] | null;
}): NormalizedSessionSetup {
	const currentMode = setup.modes?.currentModeId;
	return {
		sessionId: setup.sessionId,
		modes: normalizeAcpModes(setup.modes?.availableModes),
		currentMode: boundedString(currentMode, ACP_MODE_ID_LIMIT) ? currentMode : null,
		configOptions: normalizeV1ConfigOptions(setup.configOptions),
		booleanConfigOptionIds: [],
		availableCommands: [],
	};
}

function normalizeAcpModes(value: unknown): Array<{ id: string; name: string }> {
	if (!Array.isArray(value)) return [];
	const modes: Array<{ id: string; name: string }> = [];
	for (const mode of value.slice(0, ACP_MODE_LIMIT)) {
		if (
			isRecord(mode) &&
			boundedString(mode.id, ACP_MODE_ID_LIMIT) &&
			boundedString(mode.name, ACP_MODE_NAME_LIMIT)
		) {
			modes.push({ id: mode.id, name: mode.name });
		}
	}
	return modes;
}

function normalizeStoredConfigOption(value: unknown): AcpConfigOption | null {
	if (
		!isRecord(value) ||
		!boundedString(value.id, ACP_CONFIG_ID_LIMIT) ||
		!boundedString(value.name, ACP_CONFIG_NAME_LIMIT) ||
		!boundedString(value.currentValue, ACP_CONFIG_VALUE_LIMIT) ||
		!Array.isArray(value.options)
	) {
		return null;
	}
	const options: AcpConfigOption["options"] = [];
	for (const option of value.options.slice(0, ACP_MODEL_OPTION_VALUES_LIMIT)) {
		if (
			isRecord(option) &&
			boundedString(option.value, ACP_CONFIG_CHOICE_VALUE_LIMIT) &&
			boundedString(option.name, ACP_CONFIG_CHOICE_NAME_LIMIT)
		) {
			options.push({ value: option.value, name: option.name });
		}
	}
	return {
		id: value.id,
		name: value.name,
		currentValue: value.currentValue,
		options,
		...(boundedString(value.description, ACP_CONFIG_DESCRIPTION_LIMIT)
			? { description: value.description }
			: {}),
		...(boundedString(value.category, 128) ? { category: value.category } : {}),
	};
}

const ACP_SUGGEST_NEXT_STEPS_RE = /(?:^|__|\/|\.|:)suggest_next_steps$/i;

export function isSuggestNextStepsToolName(name: string | undefined): boolean {
	if (!name) return false;
	return ACP_SUGGEST_NEXT_STEPS_RE.test(name.trim());
}

function normalizeSuggestionList(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const seen = new Set<string>();
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== "string") continue;
		const trimmed = item.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		out.push(trimmed.slice(0, 240));
		if (out.length >= 4) break;
	}
	return out.length > 0 ? out : undefined;
}

export function extractAcpSuggestions(value: unknown): string[] | undefined {
	if (!value) return undefined;
	if (Array.isArray(value)) return normalizeSuggestionList(value);
	if (typeof value === "string") {
		try {
			const parsed: unknown = JSON.parse(value);
			return extractAcpSuggestions(parsed);
		} catch {
			return undefined;
		}
	}
	if (!isRecord(value)) return undefined;
	const direct =
		normalizeSuggestionList(value.suggestions) ??
		normalizeSuggestionList(value.steps) ??
		normalizeSuggestionList(value.items);
	if (direct) return direct;
	if (value.details) {
		const nested = extractAcpSuggestions(value.details);
		if (nested) return nested;
	}
	if (Array.isArray(value.content)) {
		for (const item of value.content) {
			if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
				const parsed = extractAcpSuggestions(item.text);
				if (parsed) return parsed;
			}
		}
	}
	return undefined;
}

function normalizeAcpToolCall(value: unknown): AcpToolCallSummary | null {
	if (
		!isRecord(value) ||
		!boundedString(value.id, 256) ||
		!boundedString(value.title, 1000) ||
		!boundedString(value.kind, 64) ||
		!["pending", "in-progress", "completed", "failed"].includes(String(value.status))
	) {
		return null;
	}
	const suggestions = normalizeSuggestionList(value.suggestions);
	return {
		id: value.id,
		title: value.title,
		kind: value.kind,
		status: value.status as AcpToolCallSummary["status"],
		...(boundedString(value.afterMessageId, 256) ? { afterMessageId: value.afterMessageId } : {}),
		...(boundedString(value.toolName, 128) ? { toolName: value.toolName } : {}),
		...(suggestions ? { suggestions } : {}),
	};
}

function sessionSignature(config: AcpClientConfig): string {
	return JSON.stringify([config.command, config.args]);
}

function transcriptTextLength(messages: AcpTranscriptEntry[]): number {
	return messages.reduce((total, message) => total + transcriptEntryTextLength(message), 0);
}

function transcriptEntryTextLength(message: AcpTranscriptEntry): number {
	return (
		message.text.length +
		(message.images?.reduce((total, image) => total + image.data.length, 0) ?? 0)
	);
}

function boundedString(value: unknown, maxLength: number): value is string {
	return typeof value === "string" && value.length <= maxLength;
}

function hasControlCharacter(value: string): boolean {
	for (const character of value) {
		const code = character.charCodeAt(0);
		if (code < 32 || code === 127) return true;
	}
	return false;
}

function clampInteractionText(value: unknown, maxLength: number): string {
	if (typeof value !== "string") return "";
	return value.slice(0, maxLength);
}

function normalizeInteractionOptions(values: unknown): AcpInteractionOption[] {
	if (!Array.isArray(values)) return [];
	const options: AcpInteractionOption[] = [];
	for (const entry of values.slice(0, ACP_INTERACTION_OPTION_LIMIT)) {
		if (typeof entry === "string") {
			const value = clampInteractionText(entry, ACP_INTERACTION_TITLE_LIMIT);
			if (value) options.push({ value, label: value });
		} else if (
			isRecord(entry) &&
			typeof entry.const === "string" &&
			typeof entry.title === "string"
		) {
			const value = clampInteractionText(entry.const, ACP_INTERACTION_TITLE_LIMIT);
			if (value) {
				options.push({
					value,
					label: clampInteractionText(entry.title, ACP_INTERACTION_TITLE_LIMIT) || value,
				});
			}
		}
	}
	return options;
}

function normalizeElicitationFields(requestedSchema: unknown): AcpInteractionField[] {
	if (!isRecord(requestedSchema) || !isRecord(requestedSchema.properties)) return [];
	const required = new Set(
		Array.isArray(requestedSchema.required)
			? requestedSchema.required.filter((value): value is string => typeof value === "string")
			: [],
	);
	const fields: AcpInteractionField[] = [];
	for (const [name, raw] of Object.entries(requestedSchema.properties)) {
		if (fields.length >= ACP_INTERACTION_FIELD_LIMIT) break;
		if (!boundedString(name, ACP_INTERACTION_ID_LIMIT) || hasControlCharacter(name)) continue;
		if (!isRecord(raw) || typeof raw.type !== "string") continue;
		const label = clampInteractionText(
			typeof raw.title === "string" && raw.title ? raw.title : name,
			ACP_INTERACTION_TITLE_LIMIT,
		);
		const description =
			typeof raw.description === "string" && raw.description
				? clampInteractionText(raw.description, ACP_INTERACTION_DESCRIPTION_LIMIT)
				: undefined;
		const base = {
			name,
			label,
			...(required.has(name) ? { required: true } : {}),
			...(description ? { description } : {}),
		};
		if (raw.type === "string") {
			const options =
				normalizeInteractionOptions(raw.oneOf).length > 0
					? normalizeInteractionOptions(raw.oneOf)
					: normalizeInteractionOptions(raw.enum);
			if (options.length > 0) {
				fields.push({
					...base,
					type: "select",
					options,
					...(typeof raw.default === "string" &&
					options.some((option) => option.value === raw.default)
						? { default: raw.default }
						: {}),
				});
			} else {
				fields.push({
					...base,
					type: "text",
					...(typeof raw.default === "string"
						? { default: clampInteractionText(raw.default, ACP_INTERACTION_VALUE_LIMIT) }
						: {}),
				});
			}
		} else if (raw.type === "number" || raw.type === "integer") {
			fields.push({
				...base,
				type: raw.type,
				...(typeof raw.minimum === "number" && Number.isFinite(raw.minimum)
					? { minimum: raw.minimum }
					: {}),
				...(typeof raw.maximum === "number" && Number.isFinite(raw.maximum)
					? { maximum: raw.maximum }
					: {}),
				...(typeof raw.default === "number" && Number.isFinite(raw.default)
					? { default: raw.default }
					: {}),
			});
		} else if (raw.type === "boolean") {
			fields.push({
				...base,
				type: "boolean",
				...(typeof raw.default === "boolean" ? { default: raw.default } : {}),
			});
		} else if (raw.type === "array" && isRecord(raw.items)) {
			const options =
				normalizeInteractionOptions(raw.items.anyOf).length > 0
					? normalizeInteractionOptions(raw.items.anyOf)
					: normalizeInteractionOptions(raw.items.enum);
			if (options.length === 0) continue;
			const defaults = Array.isArray(raw.default)
				? raw.default.filter(
						(value): value is string =>
							typeof value === "string" && options.some((option) => option.value === value),
					)
				: [];
			fields.push({
				...base,
				type: "multiselect",
				options,
				...(defaults.length > 0 ? { default: defaults } : {}),
			});
		}
	}
	return fields;
}

function interactionFromDialogRequest(
	request: Extract<ExtUiRequest, { kind: "select" | "confirm" | "input" | "editor" }>,
): AcpInteractionRequest {
	const common = {
		requestId: randomUUID(),
		...(request.toolCallId
			? { toolCallId: clampInteractionText(request.toolCallId, ACP_INTERACTION_ID_LIMIT) }
			: {}),
		title: clampInteractionText(request.title, ACP_INTERACTION_TITLE_LIMIT),
	};
	switch (request.kind) {
		case "select":
			return {
				...common,
				kind: "select",
				options: request.options
					.slice(0, ACP_INTERACTION_OPTION_LIMIT)
					.map((option) => clampInteractionText(option, ACP_INTERACTION_TITLE_LIMIT)),
			};
		case "confirm":
			return {
				...common,
				kind: "confirm",
				message: clampInteractionText(request.message, ACP_INTERACTION_DESCRIPTION_LIMIT),
			};
		case "input":
			return {
				...common,
				kind: "input",
				...(request.placeholder !== undefined
					? {
							placeholder: clampInteractionText(
								request.placeholder,
								ACP_INTERACTION_DESCRIPTION_LIMIT,
							),
						}
					: {}),
			};
		case "editor":
			return {
				...common,
				kind: "editor",
				...(request.prefill !== undefined
					? {
							prefill: clampInteractionText(request.prefill, ACP_INTERACTION_VALUE_LIMIT),
						}
					: {}),
			};
	}
}

function isExecutableUnavailable(error: Error): boolean {
	const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
	return ["EACCES", "ENOENT", "ENOTDIR"].includes(code ?? "");
}

function cleanAuthLabel(value: unknown, maxLength: number): string | null {
	if (typeof value !== "string") return null;
	let cleaned = "";
	for (const character of value) {
		cleaned += hasControlCharacter(character) ? " " : character;
	}
	const label = cleaned.replace(/\s+/g, " ").trim();
	return label ? label.slice(0, maxLength) : null;
}

function normalizeV1AuthMethod(method: AuthMethod): RuntimeAuthMethod {
	return {
		id: method.id,
		name: method.name,
		...(method.description ? { description: method.description } : {}),
		...("type" in method && method.type === "terminal"
			? {
					type: "terminal" as const,
					...(method.args ? { args: method.args } : {}),
					...(method.env ? { env: method.env } : {}),
				}
			: { type: "agent" as const }),
	};
}

function normalizeV2AuthMethods(methods: unknown): RuntimeAuthMethod[] {
	if (!Array.isArray(methods)) return [];
	const normalized: RuntimeAuthMethod[] = [];
	for (const rawMethod of methods) {
		if (
			!isRecord(rawMethod) ||
			typeof rawMethod.methodId !== "string" ||
			typeof rawMethod.name !== "string" ||
			(rawMethod.type !== "terminal" && rawMethod.type !== "agent")
		) {
			continue;
		}
		const terminal = rawMethod.type === "terminal";
		const method: RuntimeAuthMethod = {
			id: rawMethod.methodId,
			name: rawMethod.name,
			...(typeof rawMethod.description === "string" ? { description: rawMethod.description } : {}),
			type: terminal ? "terminal" : "agent",
		};
		if (terminal) {
			let launchDataValid = true;
			if (rawMethod.args !== undefined) {
				if (
					Array.isArray(rawMethod.args) &&
					rawMethod.args.every((arg) => typeof arg === "string")
				) {
					method.args = rawMethod.args;
				} else launchDataValid = false;
			}
			if (rawMethod.env !== undefined) {
				const env: Array<{ name: string; value: string }> = [];
				if (!Array.isArray(rawMethod.env)) {
					launchDataValid = false;
				} else {
					for (const entry of rawMethod.env) {
						if (
							!isRecord(entry) ||
							typeof entry.name !== "string" ||
							typeof entry.value !== "string"
						) {
							launchDataValid = false;
							break;
						}
						env.push({ name: entry.name, value: entry.value });
					}
				}
				if (launchDataValid) method.env = env;
			}
			method.launchDataValid = launchDataValid;
		}
		normalized.push(method);
	}
	return normalized;
}

function authMethodSummaries(methods: RuntimeAuthMethod[]): AcpAuthMethodSummary[] {
	const summaries: AcpAuthMethodSummary[] = [];
	const seenIds = new Set<string>();
	for (const method of methods) {
		const id =
			typeof method.id === "string" &&
			method.id.length > 0 &&
			method.id.length <= 256 &&
			!hasControlCharacter(method.id)
				? method.id
				: null;
		const name = cleanAuthLabel(method.name, 160);
		if (!id || !name || seenIds.has(id)) continue;
		seenIds.add(id);
		const description = cleanAuthLabel(method.description, 512);
		summaries.push({
			id,
			name,
			type: method.type === "terminal" ? "terminal" : "agent",
			...(description ? { description } : {}),
		});
		if (summaries.length === ACP_AUTH_METHOD_LIMIT) break;
	}
	return summaries;
}

function normalizeStoredSession(value: unknown): StoredAcpSession | null {
	if (!isRecord(value) || !isRecord(value.snapshot) || !isRecord(value.snapshot.summary))
		return null;
	const snapshot = value.snapshot;
	const summary = snapshot.summary as Record<string, unknown>;
	if (
		!boundedString(summary.id, 128) ||
		!summary.id.startsWith("acp_") ||
		!boundedString(summary.workspaceId, 256) ||
		!boundedString(summary.clientId, 64) ||
		!boundedString(summary.clientName, 80) ||
		!boundedString(summary.title, 80) ||
		!["idle", "running", "needs-input", "failed", "interrupted"].includes(String(summary.state)) ||
		typeof summary.resumable !== "boolean" ||
		typeof summary.createdAt !== "number" ||
		typeof summary.updatedAt !== "number" ||
		!Array.isArray(snapshot.messages) ||
		!Array.isArray(snapshot.toolCalls) ||
		!Array.isArray(snapshot.plan) ||
		!Array.isArray(snapshot.modes) ||
		!Array.isArray(snapshot.configOptions) ||
		!Array.isArray(snapshot.availableCommands)
	) {
		return null;
	}
	const messages: AcpTranscriptEntry[] = [];
	for (const entry of snapshot.messages.slice(-ACP_MESSAGE_LIMIT)) {
		if (
			!isRecord(entry) ||
			!boundedString(entry.id, 128) ||
			!["user", "assistant", "thought", "notice"].includes(String(entry.role)) ||
			!boundedString(entry.text, ACP_ENTRY_CHAR_LIMIT) ||
			typeof entry.createdAt !== "number"
		) {
			return null;
		}
		const images: Array<{ mimeType: string; data: string }> = [];
		let entryLength = entry.text.length;
		if (Array.isArray(entry.images)) {
			for (const image of entry.images.slice(0, 8)) {
				if (
					isRecord(image) &&
					typeof image.mimeType === "string" &&
					image.mimeType.startsWith("image/") &&
					typeof image.data === "string" &&
					image.data.length <= ACP_IMAGE_CHAR_LIMIT &&
					entryLength + image.data.length <= ACP_TRANSCRIPT_CHAR_LIMIT
				) {
					images.push({ mimeType: image.mimeType, data: image.data });
					entryLength += image.data.length;
				}
			}
		}
		messages.push({
			id: entry.id,
			role: entry.role as AcpTranscriptEntry["role"],
			text: entry.text,
			...(images?.length ? { images } : {}),
			createdAt: entry.createdAt,
		});
	}
	while (
		messages.length > ACP_MESSAGE_LIMIT ||
		(messages.length > 1 && transcriptTextLength(messages) > ACP_TRANSCRIPT_CHAR_LIMIT)
	) {
		messages.shift();
	}
	const toolCalls: AcpToolCallSummary[] = [];
	for (const tool of snapshot.toolCalls.slice(-500)) {
		const normalized = normalizeAcpToolCall(tool);
		if (!normalized) return null;
		toolCalls.push(normalized);
	}
	const normalizedSummary: AcpSessionSummary = {
		id: summary.id,
		workspaceId: summary.workspaceId,
		clientId: summary.clientId,
		clientName: summary.clientName,
		title: summary.title,
		state: summary.state as AcpSessionState,
		resumable: summary.resumable,
		createdAt: summary.createdAt,
		updatedAt: summary.updatedAt,
	};
	const normalizedSnapshot: AcpSessionSnapshot = {
		...emptySnapshot(normalizedSummary),
		messages,
		toolCalls,
		plan: normalizeAcpPlanEntries(snapshot.plan),
		modes: normalizeAcpModes(snapshot.modes),
		currentMode: boundedString(snapshot.currentMode, ACP_MODE_ID_LIMIT)
			? snapshot.currentMode
			: null,
		configOptions: snapshot.configOptions.slice(0, ACP_CONFIG_OPTION_LIMIT).flatMap((option) => {
			const normalized = normalizeStoredConfigOption(option);
			return normalized ? [normalized] : [];
		}),
		availableCommands: normalizeAcpAvailableCommands(snapshot.availableCommands),
		usage:
			isRecord(snapshot.usage) &&
			typeof snapshot.usage.used === "number" &&
			Number.isFinite(snapshot.usage.used) &&
			typeof snapshot.usage.size === "number" &&
			Number.isFinite(snapshot.usage.size)
				? {
						used: snapshot.usage.used,
						size: snapshot.usage.size,
						...(isRecord(snapshot.usage.cost) &&
						typeof snapshot.usage.cost.amount === "number" &&
						Number.isFinite(snapshot.usage.cost.amount) &&
						boundedString(snapshot.usage.cost.currency, 16)
							? {
									cost: {
										amount: snapshot.usage.cost.amount,
										currency: snapshot.usage.cost.currency,
									},
								}
							: {}),
					}
				: null,
		permission: null,
		interaction: null,
	};
	if (
		!boundedString(value.agentSessionId, 512) ||
		!boundedString(value.clientSignature, 2048) ||
		typeof value.canLoadSession !== "boolean"
	) {
		return null;
	}
	normalizedSnapshot.summary.state = "interrupted";
	normalizedSnapshot.summary.resumable = value.canLoadSession;
	return {
		snapshot: normalizedSnapshot,
		agentSessionId: value.agentSessionId,
		clientSignature: value.clientSignature,
		canLoadSession: value.canLoadSession,
	};
}

function containedPath(root: string, candidate: string): boolean {
	const rel = relative(root, candidate);
	return (
		rel === "" ||
		(rel !== ".." &&
			!rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) &&
			!isAbsolute(rel))
	);
}

export async function resolveAcpWorktreePath(
	root: string,
	value: string,
	mustExist: boolean,
): Promise<string> {
	if (typeof value !== "string" || value.length === 0) throw new Error("ACP file path is invalid");
	const absoluteRoot = await fs.realpath(root);
	const candidate = resolve(isAbsolute(value) ? value : resolve(absoluteRoot, value));
	if (!containedPath(absoluteRoot, candidate))
		throw new Error("ACP file path is outside this workspace");
	if (mustExist) {
		const realCandidate = await fs.realpath(candidate);
		if (!containedPath(absoluteRoot, realCandidate))
			throw new Error("ACP file path is outside this workspace");
		return realCandidate;
	}
	const realParent = await fs.realpath(dirname(candidate));
	if (!containedPath(absoluteRoot, realParent))
		throw new Error("ACP file path is outside this workspace");
	const writePath = resolve(realParent, basename(candidate));
	try {
		const realCandidate = await fs.realpath(writePath);
		if (!containedPath(absoluteRoot, realCandidate))
			throw new Error("ACP file path is outside this workspace");
		return realCandidate;
	} catch (realpathError) {
		if ((realpathError as NodeJS.ErrnoException).code !== "ENOENT") throw realpathError;
		try {
			if ((await fs.lstat(writePath)).isSymbolicLink()) {
				throw new Error("ACP file path cannot be resolved safely");
			}
		} catch (lstatError) {
			if ((lstatError as NodeJS.ErrnoException).code !== "ENOENT") throw lstatError;
		}
	}
	return writePath;
}

export async function writeAcpWorktreeFile(
	root: string,
	approvedPath: string,
	content: string,
): Promise<void> {
	const safePath = await resolveAcpWorktreePath(root, approvedPath, false);
	if (safePath !== approvedPath)
		throw new Error("ACP file path changed before it could be written.");

	let existing: Awaited<ReturnType<typeof fs.lstat>> | null = null;
	try {
		existing = await fs.lstat(approvedPath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	if (existing && (!existing.isFile() || existing.isSymbolicLink())) {
		throw new Error("ACP file path changed before it could be written.");
	}

	const noFollow = fsConstants.O_NOFOLLOW ?? 0;
	const flags =
		fsConstants.O_WRONLY | noFollow | (existing ? 0 : fsConstants.O_CREAT | fsConstants.O_EXCL);
	const handle = await fs.open(approvedPath, flags, 0o666);
	try {
		const currentPath = await resolveAcpWorktreePath(root, approvedPath, false);
		if (currentPath !== approvedPath) {
			throw new Error("ACP file path changed before it could be written.");
		}
		const [openedFile, pathFile] = await Promise.all([handle.stat(), fs.stat(currentPath)]);
		if (
			!openedFile.isFile() ||
			openedFile.nlink !== 1 ||
			openedFile.dev !== pathFile.dev ||
			openedFile.ino !== pathFile.ino
		) {
			throw new Error("ACP file path changed before it could be written.");
		}
		await handle.truncate(0);
		await handle.writeFile(content, { encoding: "utf8" });
	} finally {
		await handle.close();
	}
}

function appendBounded(
	current: string,
	addition: string,
	limit: number,
): { text: string; truncated: boolean } {
	const combined = current + addition;
	if (Buffer.byteLength(combined, "utf8") <= limit) return { text: combined, truncated: false };
	const bytes = Buffer.from(combined, "utf8").subarray(-limit);
	let text = bytes.toString("utf8");
	if (text.startsWith("\uFFFD")) text = text.slice(1);
	return { text, truncated: true };
}

function waitForChildClose(closed: Promise<unknown>, timeoutMs: number): Promise<void> {
	return new Promise((resolvePromise) => {
		let timer: ReturnType<typeof setTimeout>;
		const finish = () => {
			clearTimeout(timer);
			resolvePromise();
		};
		timer = setTimeout(finish, timeoutMs);
		void closed.then(finish);
	});
}

async function terminateChildProcess(child: ManagedChild, closed: Promise<unknown>): Promise<void> {
	const isRunning = () =>
		typeof child.exitCode !== "number" && typeof child.signalCode !== "string";
	if (isRunning()) child.kill("SIGTERM");
	await waitForChildClose(closed, 1000);
	if (isRunning()) {
		child.kill("SIGKILL");
		await waitForChildClose(closed, 1000);
	}
}

function readableWebStream(stream: import("node:stream").Readable): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			stream.on("data", (chunk: Buffer) => {
				controller.enqueue(chunk);
				stream.pause();
			});
			stream.on("end", () => controller.close());
			stream.on("error", (error) => controller.error(error));
		},
		pull() {
			stream.resume();
		},
		cancel() {
			stream.destroy();
		},
	});
}

function mapToolStatus(status: string | null | undefined): AcpToolCallSummary["status"] {
	switch (status) {
		case "pending":
			return "pending";
		case "in_progress":
			return "in-progress";
		case "completed":
			return "completed";
		case "failed":
			return "failed";
		default:
			return "in-progress";
	}
}

function permissionIsGranted(outcome: PermissionOutcome, options: AcpPermissionOption[]): boolean {
	if (outcome.outcome !== "selected") return false;
	const option = options.find((candidate) => candidate.optionId === outcome.optionId);
	return option?.kind === "allow_once" || option?.kind === "allow_always";
}

export class AcpSessionManager {
	private readonly records = new Map<string, StoredAcpSession>();
	private readonly live = new Map<string, LiveAcpSession>();
	private readonly pendingSuggestions = new Map<string, string[]>();
	private readonly resumes = new Map<string, Promise<AcpSessionSnapshot>>();
	private readonly removingWorkspaces = new Set<string>();
	private readonly workspaceRemovals = new Map<string, Promise<void>>();
	private readonly workspaceOperations = new Map<string, Set<Promise<void>>>();
	private readonly protocolVersions = new Map<string, AcpProtocolVersion | null>();
	private readonly authenticationByClient = new Map<string, PendingAcpConnection>();
	private readonly authTerminalStarts = new Map<string, PendingAcpConnection>();
	private readonly authTerminals = new Map<string, AuthTerminal>();
	private readonly activeAuthClients = new Set<string>();
	private readonly closingConnections = new WeakMap<WireConnection, Promise<void>>();
	private readonly options: AcpSessionManagerOptions;
	private persistTimer: ReturnType<typeof setTimeout> | null = null;
	private persistWrite: Promise<void> | null = null;
	private persistRequested = false;

	constructor(options: AcpSessionManagerOptions) {
		this.options = options;
		const stored = loadAcpSessionData();
		if (!isRecord(stored) || stored.version !== 1 || !Array.isArray(stored.sessions)) return;
		for (const raw of stored.sessions.slice(-ACP_SESSION_LIMIT)) {
			const record = normalizeStoredSession(raw);
			if (record) this.records.set(record.snapshot.summary.id, record);
		}
	}

	private startTimeoutMs(): number {
		return normalizeAcpStartTimeout(
			this.options.getStartTimeout?.() ?? DEFAULT_ACP_START_TIMEOUT_MS,
		);
	}

	list(workspaceId: string): AcpSessionSummary[] {
		if (this.removingWorkspaces.has(workspaceId)) return [];
		return [...this.records.values()]
			.map((record) => record.snapshot.summary)
			.filter((summary) => summary.workspaceId === workspaceId)
			.sort((left, right) => right.updatedAt - left.updatedAt)
			.map((summary) => ({ ...summary }));
	}

	get(workspaceId: string, sessionId: string): AcpSessionSnapshot {
		return structuredClone(this.getRecord(workspaceId, sessionId).snapshot);
	}

	workspaceIdOfSession(sessionId: string): string | undefined {
		return this.records.get(sessionId)?.snapshot.summary.workspaceId;
	}

	async checkClient(clientId: string): Promise<AcpClientCheckResult> {
		const config = this.getConfiguredClient(clientId);
		let executableUnavailable = false;
		let connection: ConnectedAcp | undefined;
		try {
			const isClaude = isClaudeAcpCommand(config.command);
			const [conn, cliProbe, claudeCliProbe, claudeProbe] = await Promise.all([
				this.connectClient(config, process.cwd(), undefined, (error) => {
					executableUnavailable ||= isExecutableUnavailable(error);
				}),
				probeAntigravityCli(config.command),
				isClaude ? probeClaudeCliStatus().catch(() => null) : Promise.resolve(null),
				isClaude
					? (this.options.probeClaudeAuth?.().catch(() => null) ?? Promise.resolve(null))
					: Promise.resolve(null),
			]);
			connection = conn;
			let authenticated: boolean | undefined = cliProbe?.authenticated;
			let accountLabel =
				cliProbe?.accountLabel ??
				claudeCliProbe?.accountLabel ??
				connection.initialized.accountLabel;
			let accountPlan =
				cliProbe?.accountPlan ??
				claudeCliProbe?.accountPlan ??
				claudeProbe?.plan ??
				connection.initialized.accountPlan;
			let accountQuotas = cliProbe?.accountQuotas ?? connection.initialized.accountQuotas;
			if (authenticated === undefined && claudeCliProbe !== null) {
				authenticated = claudeCliProbe.authenticated;
			}
			if (authenticated === undefined && claudeProbe !== null) {
				authenticated = claudeProbe.authenticated;
			}
			if (authenticated === undefined) {
				if (connection.initialized.authMethods.length === 0) {
					authenticated = true;
				} else {
					try {
						const probeSession =
							connection.version === ACP_V1
								? await this.requestWithTimeout(
										connection.connection.agent.request(methods.agent.session.new, {
											cwd: process.cwd(),
											mcpServers: [],
										}),
										4000,
									)
								: await this.requestWithTimeout(
										connection.connection.agent.request(AcpV2.methods.agent.session.new, {
											cwd: process.cwd(),
											mcpServers: [],
										}),
										4000,
									);
						authenticated = true;
						const sessionMeta = extractAccountMetadata(probeSession);
						accountLabel = accountLabel ?? sessionMeta.accountLabel;
						accountPlan = accountPlan ?? sessionMeta.accountPlan;
						if (!accountQuotas || accountQuotas.length === 0) {
							accountQuotas = sessionMeta.accountQuotas;
						}
					} catch (probeError) {
						if (isAcpAuthRequiredError(probeError)) {
							authenticated = false;
						}
					}
				}
			}
			return {
				available: true,
				authMethods: authMethodSummaries(connection.initialized.authMethods),
				canLogout: connection.initialized.canLogout || isAgyCli(config.command),
				mcpHttpSupported: connection.initialized.supportsHttpMcp,
				...(authenticated !== undefined ? { authenticated } : {}),
				...(accountLabel ? { accountLabel } : {}),
				...(accountPlan ? { accountPlan } : {}),
				...(accountQuotas && accountQuotas.length > 0 ? { accountQuotas } : {}),
				...(connection.initialized.agentTitle
					? { agentTitle: connection.initialized.agentTitle }
					: {}),
				...(connection.initialized.agentVersion
					? { agentVersion: connection.initialized.agentVersion }
					: {}),
			};
		} catch (error) {
			if (error instanceof UnsupportedAcpProtocolError) {
				return { available: false, issue: "protocol" };
			}
			if (error instanceof AcpTimeoutError) {
				return { available: false, issue: "timeout" };
			}
			if (error instanceof AcpExecutableUnavailableError || executableUnavailable) {
				return { available: false, issue: "executable" };
			}
			log.warn("ACP client handshake failed", error);
			return { available: false, issue: "handshake" };
		} finally {
			if (connection) await this.closeChild(connection);
		}
	}

	async authenticateClient(
		clientId: string,
		methodId: string,
		clientKey: string,
	): Promise<{ ok: true }> {
		const config = this.requireEnabledClient(clientId);
		this.assertAuthMethodId(methodId);
		this.claimAuthClient(clientId);
		let connection: ConnectedAcp | undefined;
		let rejectCancelled!: () => void;
		const cancelledPromise = new Promise<never>((_resolve, reject) => {
			rejectCancelled = () => reject(new Error("ACP connection start was cancelled."));
		});
		let resolveSettled!: () => void;
		const settled = new Promise<void>((resolve) => {
			resolveSettled = resolve;
		});
		const pending: PendingAcpConnection = {
			clientId,
			clientKey,
			connection: null,
			cancelled: false,
			cancelledPromise,
			rejectCancelled,
			settled,
			resolveSettled,
		};
		this.authenticationByClient.set(clientId, pending);
		let lastEmittedUrl = "";
		let stderrBuffer = "";
		const handleAuthStderr = (chunk: string) => {
			stderrBuffer = `${stderrBuffer}${chunk}`.slice(-4096);
			const found = extractSafeAuthUrlAndCode(stderrBuffer);
			if (found.url && found.url !== lastEmittedUrl) {
				lastEmittedUrl = found.url;
				this.options.publishAuthEvent?.(clientKey, {
					type: "url",
					clientId,
					url: found.url,
					...(found.code ? { code: found.code } : {}),
				});
			}
		};
		this.options.publishAuthEvent?.(clientKey, {
			type: "status",
			clientId,
			step: "connecting",
		});
		try {
			connection = await Promise.race([
				this.connectClient(
					config,
					process.cwd(),
					undefined,
					undefined,
					(wire) => {
						pending.connection = wire;
					},
					() => pending.cancelled,
					pending.cancelledPromise,
					handleAuthStderr,
				),
				pending.cancelledPromise,
			]);
			pending.connection = connection;
			const method = this.findAuthMethod(connection.initialized.authMethods, methodId);
			if (method.type === "terminal") {
				throw new Error("This method requires terminal authentication.");
			}
			this.assertCurrentAuthClient(config);
			this.options.publishAuthEvent?.(clientKey, {
				type: "status",
				clientId,
				step: "waiting-browser",
			});
			const authResult = await this.requestWithTimeout(
				this.authenticateAgent(connection, methodId),
				ACP_AUTH_TIMEOUT_MS,
				pending.cancelledPromise,
			);
			const returnedUrl = extractUrlFromAuthResult(authResult);
			if (returnedUrl && returnedUrl !== lastEmittedUrl) {
				this.options.publishAuthEvent?.(clientKey, {
					type: "url",
					clientId,
					url: returnedUrl,
				});
			}
			this.assertCurrentAuthClient(config);
			return { ok: true };
		} catch (error) {
			log.warn("ACP client authentication failed", error);
			throw new Error("ACP sign-in failed. Return to Settings and try again.");
		} finally {
			try {
				if (this.authenticationByClient.get(clientId) === pending) {
					this.authenticationByClient.delete(clientId);
				}
				if (connection) await this.closeChild(connection);
				else if (pending.connection) await this.closeChild(pending.connection);
			} finally {
				this.activeAuthClients.delete(clientId);
				pending.resolveSettled();
			}
		}
	}

	async logoutClient(
		clientId: string,
		_clientKey: string,
	): Promise<{ ok: boolean; supported: boolean }> {
		const config = this.requireEnabledClient(clientId);
		this.claimAuthClient(clientId);
		let connection: ConnectedAcp | undefined;
		try {
			connection = await this.connectClient(config, process.cwd());
			if (connection.version === ACP_V2) {
				if (!connection.initialized.canLogout) {
					return { ok: false, supported: false };
				}
				await this.requestWithTimeout(
					connection.connection.agent.request(AcpV2.methods.agent.auth.logout, {}),
					this.startTimeoutMs(),
				);
				return { ok: true, supported: true };
			}
			if (!connection.initialized.canLogout) {
				try {
					await this.requestWithTimeout(
						connection.connection.agent.request(methods.agent.logout, {}),
						this.startTimeoutMs(),
					);
					return { ok: true, supported: true };
				} catch {
					if (isAgyCli(config.command)) {
						const res = await execCliText(config.command, ["logout"], 10_000);
						if (res.code === 0) return { ok: true, supported: true };
					}
					return { ok: false, supported: false };
				}
			}
			await this.requestWithTimeout(
				connection.connection.agent.request(methods.agent.logout, {}),
				this.startTimeoutMs(),
			);
			return { ok: true, supported: true };
		} catch (error) {
			if (isAgyCli(config.command)) {
				const res = await execCliText(config.command, ["logout"], 10_000);
				if (res.code === 0) return { ok: true, supported: true };
			}
			log.warn("ACP client logout failed", error);
			throw new Error("ACP sign-out failed. Try again or sign out using the agent CLI.");
		} finally {
			try {
				if (connection) await this.closeChild(connection);
			} finally {
				this.activeAuthClients.delete(clientId);
			}
		}
	}

	cancelClientAuthentication(clientId: string, clientKey: string): { ok: true } {
		const pending = this.authenticationByClient.get(clientId);
		if (pending?.clientKey === clientKey) this.cancelPendingAcpConnection(pending);
		return { ok: true };
	}

	cleanupClient(clientKey: string): void {
		for (const pending of this.authenticationByClient.values()) {
			if (pending.clientKey === clientKey) this.cancelPendingAcpConnection(pending);
		}
		for (const start of this.authTerminalStarts.values()) {
			if (start.clientKey === clientKey) this.cancelPendingAcpConnection(start);
		}
		for (const terminal of this.authTerminals.values()) {
			if (terminal.clientKey === clientKey) this.stopAuthTerminal(terminal.id, clientKey);
		}
	}

	async startAuthTerminal(
		params: {
			workspaceId?: string;
			clientId: string;
			methodId: string;
			cols: number;
			rows: number;
		},
		clientKey: string,
	): Promise<{ id: string }> {
		const config = this.requireEnabledClient(params.clientId);
		this.assertAuthMethodId(params.methodId);
		this.assertGridDimension(params.cols);
		this.assertGridDimension(params.rows);
		if (this.authTerminals.size + this.authTerminalStarts.size >= ACP_AUTH_TERMINAL_LIMIT) {
			throw new Error("Too many ACP sign-in terminals are active.");
		}
		this.claimAuthClient(params.clientId);
		let connection: ConnectedAcp | undefined;
		let rejectCancelled!: () => void;
		const cancelledPromise = new Promise<never>((_resolve, reject) => {
			rejectCancelled = () => reject(new Error("ACP connection start was cancelled."));
		});
		let resolveSettled!: () => void;
		const settled = new Promise<void>((resolve) => {
			resolveSettled = resolve;
		});
		const start: PendingAcpConnection = {
			clientId: params.clientId,
			clientKey,
			connection: null,
			cancelled: false,
			cancelledPromise,
			rejectCancelled,
			settled,
			resolveSettled,
		};
		this.authTerminalStarts.set(params.clientId, start);
		let started = false;
		try {
			const cwd = params.workspaceId
				? this.options.resolveWorkspaceCwd(params.workspaceId)
				: process.cwd();
			connection = await Promise.race([
				this.connectClient(
					config,
					cwd,
					undefined,
					undefined,
					(wire) => {
						start.connection = wire;
					},
					() => start.cancelled || this.authTerminalStarts.get(params.clientId) !== start,
					start.cancelledPromise,
				),
				start.cancelledPromise,
			]);
			start.connection = connection;
			this.assertAuthTerminalStartActive(start);
			const method = this.findAuthMethod(connection.initialized.authMethods, params.methodId);
			if (method.type !== "terminal") {
				throw new Error("This method does not use terminal authentication.");
			}
			const launch = this.validateTerminalAuthLaunch(method);
			this.assertCurrentAuthClient(config);
			await this.closeChild(connection);
			connection = undefined;
			this.assertAuthTerminalStartActive(start);
			this.assertCurrentAuthClient(config);
			const id = randomUUID();
			const env = Object.fromEntries(
				Object.entries(process.env).filter(
					(entry): entry is [string, string] => typeof entry[1] === "string",
				),
			);
			Object.assign(env, launch.env);
			const pty = spawnPty(config.command, [...config.args, ...launch.args], {
				name: "xterm-256color",
				cwd,
				cols: params.cols,
				rows: params.rows,
				env,
			});
			let resolveExited!: () => void;
			const exited = new Promise<void>((resolve) => {
				resolveExited = resolve;
			});
			const terminal: AuthTerminal = {
				id,
				clientId: params.clientId,
				clientKey,
				configSignature: sessionSignature(config),
				pty,
				outputBytes: 0,
				cancelled: false,
				timer: setTimeout(() => this.stopAuthTerminal(id, clientKey), ACP_AUTH_TERMINAL_TIMEOUT_MS),
				exited,
				resolveExited,
			};
			terminal.timer.unref?.();
			this.authTerminals.set(id, terminal);
			pty.onData((data) => this.publishAuthTerminalData(terminal, data));
			pty.onExit(({ exitCode }) => this.finishAuthTerminal(terminal, exitCode === 0));
			started = true;
			return { id };
		} catch {
			if (!start.cancelled) log.warn("ACP terminal sign-in could not start");
			throw new Error("ACP terminal sign-in could not start. Return to Settings and retry.");
		} finally {
			try {
				if (connection) await this.closeChild(connection);
				else if (start.connection) await this.closeChild(start.connection);
			} finally {
				if (this.authTerminalStarts.get(params.clientId) === start) {
					this.authTerminalStarts.delete(params.clientId);
				}
				start.resolveSettled();
				if (!started) this.activeAuthClients.delete(params.clientId);
			}
		}
	}

	startClaudeAuthTerminal(
		params: { cols: number; rows: number },
		clientKey: string,
	): { id: string } {
		this.assertGridDimension(params.cols);
		this.assertGridDimension(params.rows);
		if (this.authTerminals.size + this.authTerminalStarts.size >= ACP_AUTH_TERMINAL_LIMIT) {
			throw new Error("Too many ACP sign-in terminals are active.");
		}
		const cli = resolveClaudeCliExecutable();
		if (!cli) {
			throw new Error("Claude Code CLI is not installed on this machine.");
		}
		const id = randomUUID();
		const env = Object.fromEntries(
			Object.entries(process.env).filter(
				(entry): entry is [string, string] => typeof entry[1] === "string",
			),
		);
		const pty = spawnPty(cli.command, [...cli.argsPrefix, "auth", "login"], {
			name: "xterm-256color",
			cwd: process.cwd(),
			cols: params.cols,
			rows: params.rows,
			env,
		});
		let resolveExited!: () => void;
		const exited = new Promise<void>((resolve) => {
			resolveExited = resolve;
		});
		const terminal: AuthTerminal = {
			id,
			clientId: "__claude-cli__",
			clientKey,
			configSignature: "__claude-cli__",
			pty,
			outputBytes: 0,
			cancelled: false,
			timer: setTimeout(() => this.stopAuthTerminal(id, clientKey), ACP_AUTH_TERMINAL_TIMEOUT_MS),
			exited,
			resolveExited,
			skipConfigCheck: true,
		};
		terminal.timer.unref?.();
		this.authTerminals.set(id, terminal);
		pty.onData((data) => this.publishAuthTerminalData(terminal, data));
		pty.onExit(({ exitCode }) => this.finishAuthTerminal(terminal, exitCode === 0));
		return { id };
	}

	writeAuthTerminal(id: string, data: string, clientKey: string): { ok: true } {
		const inputBytes = typeof data === "string" ? Buffer.byteLength(data, "utf8") : 0;
		if (typeof data !== "string" || inputBytes > ACP_AUTH_TERMINAL_INPUT_LIMIT) {
			throw new Error("ACP sign-in terminal input is invalid.");
		}
		const terminal = this.getAuthTerminal(id, clientKey);
		this.assertAuthTerminalConfig(terminal);
		terminal.pty.write(data);
		return { ok: true };
	}

	resizeAuthTerminal(id: string, cols: number, rows: number, clientKey: string): { ok: true } {
		this.assertGridDimension(cols);
		this.assertGridDimension(rows);
		const terminal = this.getAuthTerminal(id, clientKey);
		this.assertAuthTerminalConfig(terminal);
		terminal.pty.resize(cols, rows);
		return { ok: true };
	}

	stopAuthTerminal(id: string, clientKey: string): { ok: true } {
		const terminal = this.authTerminals.get(id);
		if (!terminal || terminal.clientKey !== clientKey) return { ok: true };
		terminal.cancelled = true;
		clearTimeout(terminal.timer);
		terminal.pty.kill("SIGTERM");
		terminal.killTimer ??= setTimeout(() => {
			if (this.authTerminals.get(id) === terminal) terminal.pty.kill("SIGKILL");
		}, 1000);
		terminal.killTimer.unref?.();
		return { ok: true };
	}

	cancelAuthTerminalStart(clientId: string, clientKey: string): { ok: true } {
		const start = this.authTerminalStarts.get(clientId);
		if (start?.clientKey === clientKey) this.cancelPendingAcpConnection(start);
		for (const terminal of this.authTerminals.values()) {
			if (terminal.clientId === clientId && terminal.clientKey === clientKey) {
				this.stopAuthTerminal(terminal.id, clientKey);
			}
		}
		return { ok: true };
	}

	async listClientModels(
		workspaceId: string | undefined,
		clientId: string,
		fallbackCwd?: string,
	): Promise<AcpConfigOption[]> {
		const discover = async (cwd: string): Promise<AcpConfigOption[]> => {
			const config = this.getConfiguredClient(clientId);
			if (!config.enabled) {
				throw new Error("Enable this ACP client in Settings before listing its models.");
			}
			const timeoutMs = this.startTimeoutMs();
			let connection: ConnectedAcp | undefined;
			try {
				connection = await this.connectClient(config, cwd);
				const created = await this.createAgentSession(connection, cwd, timeoutMs);
				return created.configOptions
					.filter((option) => option.category === "model" || option.category === "thought_level")
					.slice(0, ACP_CONFIG_OPTION_LIMIT)
					.map((option) => ({
						...option,
						options: option.options.slice(0, ACP_MODEL_OPTION_VALUES_LIMIT),
					}))
					.filter((option) => option.options.length > 0);
			} catch (error) {
				log.warn("ACP model catalog discovery failed", error);
				throw new Error(
					`Could not list models from ${config.name}. Check that its ACP adapter is installed and configured.`,
				);
			} finally {
				if (connection) await this.closeChild(connection);
			}
		};
		if (workspaceId === undefined) return discover(fallbackCwd ?? process.cwd());
		return this.runWorkspaceOperation(workspaceId, () =>
			discover(this.options.resolveWorkspaceCwd(workspaceId)),
		);
	}

	async create(workspaceId: string, clientId: string): Promise<AcpSessionSnapshot> {
		return this.runWorkspaceOperation(workspaceId, async () => {
			const config = this.getConfiguredClient(clientId);
			if (!config.enabled)
				throw new Error("Enable this ACP client in Settings before starting a chat.");
			this.ensureSessionCapacity();
			const cwd = this.options.resolveWorkspaceCwd(workspaceId);
			const timeoutMs = this.startTimeoutMs();
			const now = Date.now();
			const sessionId = `acp_${randomUUID()}`;
			const summary: AcpSessionSummary = {
				id: sessionId,
				workspaceId,
				clientId: config.id,
				clientName: config.name,
				title: config.name,
				state: "running",
				resumable: false,
				createdAt: now,
				updatedAt: now,
			};
			const record: StoredAcpSession = {
				snapshot: emptySnapshot(summary),
				agentSessionId: "",
				clientSignature: sessionSignature(config),
				canLoadSession: false,
			};
			this.records.set(sessionId, record);
			try {
				const { live, initialized } = await this.openSession(record, config, cwd);
				const mcpServers =
					this.options.resolveMcpServers?.(
						record.snapshot.summary.workspaceId,
						cwd,
						record.snapshot.summary.id,
					) ?? [];
				const created = await this.createAgentSession(live.connection, cwd, timeoutMs, mcpServers);
				live.agentSessionId = created.sessionId;
				record.agentSessionId = created.sessionId;
				record.canLoadSession = initialized.canResumeSession;
				record.snapshot.summary.resumable = record.canLoadSession;
				live.booleanConfigOptionIds = new Set(created.booleanConfigOptionIds);
				this.applySessionSetup(record, created);
				record.snapshot.summary.state = "idle";
				record.snapshot.summary.updatedAt = Date.now();
				this.persist();
				const { publish } = this.options;
				publish({ type: "created", session: { ...record.snapshot.summary } });
				this.publishState(record);
				return structuredClone(record.snapshot);
			} catch (error) {
				const current = this.live.get(sessionId);
				if (current) await this.closeLive(sessionId, current);
				this.records.delete(sessionId);
				this.persist();
				if (error instanceof Error && error.message.startsWith("Authenticate with")) throw error;
				if (error instanceof UnsupportedAcpProtocolError) throw error;
				if (error instanceof AcpTimeoutError) {
					throw new Error(
						`Could not start ${config.name} within ${Math.round(error.timeoutMs / 1000)} seconds. Increase the ACP start timeout in Settings → ACP or check the adapter.`,
					);
				}
				if (error instanceof AcpExecutableUnavailableError) {
					throw new Error(
						`Could not start ${config.name}. Check that its ACP adapter is installed and available on the ThinkRail host PATH.`,
					);
				}
				log.warn("ACP session creation failed", error);
				throw new Error(
					`Could not start ${config.name}. Check that its ACP adapter is installed and configured.`,
				);
			}
		});
	}

	async resume(workspaceId: string, sessionId: string): Promise<AcpSessionSnapshot> {
		return this.runWorkspaceOperation(workspaceId, async () => {
			const record = this.getRecord(workspaceId, sessionId);
			const pending = this.resumes.get(sessionId);
			if (pending) return structuredClone(await pending);
			if (this.live.has(sessionId)) return structuredClone(record.snapshot);
			const resume = this.resumeRecord(record);
			this.resumes.set(sessionId, resume);
			try {
				return structuredClone(await resume);
			} finally {
				if (this.resumes.get(sessionId) === resume) this.resumes.delete(sessionId);
			}
		});
	}

	private async resumeRecord(record: StoredAcpSession): Promise<AcpSessionSnapshot> {
		const sessionId = record.snapshot.summary.id;
		if (!record.canLoadSession || !record.agentSessionId) {
			throw new Error(
				"This ACP agent does not support restoring its session. The saved transcript is still available.",
			);
		}
		const config = this.getConfiguredClient(record.snapshot.summary.clientId);
		if (!config.enabled)
			throw new Error("Enable this ACP client in Settings before resuming the chat.");
		if (sessionSignature(config) !== record.clientSignature) {
			throw new Error(
				"This ACP launch command changed. Start a new chat to use the updated configuration.",
			);
		}
		const cwd = this.options.resolveWorkspaceCwd(record.snapshot.summary.workspaceId);
		const timeoutMs = this.startTimeoutMs();
		const { live, initialized } = await this.openSession(record, config, cwd);
		try {
			if (!initialized.canResumeSession) {
				throw new Error("This ACP agent no longer supports session restoration.");
			}
			live.v2StateUpdateReceived = false;
			const mcpServers =
				this.options.resolveMcpServers?.(
					record.snapshot.summary.workspaceId,
					cwd,
					record.snapshot.summary.id,
				) ?? [];
			const loaded = await this.resumeAgentSession(
				live.connection,
				cwd,
				record.agentSessionId,
				timeoutMs,
				mcpServers,
			);
			live.booleanConfigOptionIds = new Set(loaded.booleanConfigOptionIds);
			this.applySessionSetup(record, loaded);
			if (live.connection.version === ACP_V1 || !live.v2StateUpdateReceived) {
				record.snapshot.summary.state = "idle";
			}
			record.snapshot.summary.resumable = true;
			record.snapshot.summary.updatedAt = Date.now();
			this.persist();
			this.publishState(record);
			return structuredClone(record.snapshot);
		} catch {
			await this.closeLive(sessionId, live);
			record.snapshot.summary.state = "interrupted";
			this.persist();
			throw new Error(
				"The ACP agent could not restore this session. Its saved transcript is still available.",
			);
		}
	}

	async prompt(
		workspaceId: string,
		sessionId: string,
		text: string,
		images: ImageContent[] = [],
	): Promise<{ ok: true }> {
		const record = this.getRecord(workspaceId, sessionId);
		const live = this.requireLive(sessionId);
		if (live.promptRunning || record.snapshot.summary.state === "running") {
			throw new Error("This ACP chat is already responding.");
		}
		if (typeof text !== "string" || text.length > 100_000)
			throw new Error("ACP prompt text is too long.");
		if (
			!Array.isArray(images) ||
			images.length > 8 ||
			images.some(
				(image) =>
					!image ||
					typeof image.mimeType !== "string" ||
					!image.mimeType.startsWith("image/") ||
					typeof image.data !== "string" ||
					image.data.length > IMAGE_MAX_BASE64_BYTES,
			)
		) {
			throw new Error("One or more ACP images are invalid or too large.");
		}
		if (!text.trim() && images.length === 0) throw new Error("Enter a message before sending.");
		const messageLength =
			text.length + images.reduce((total, image) => total + image.data.length, 0);
		if (messageLength > ACP_TRANSCRIPT_CHAR_LIMIT) {
			throw new Error("The ACP message exceeds the transcript size limit.");
		}
		const content = [
			...(text.trim() ? [{ type: "text" as const, text }] : []),
			...images.map((image) => ({
				type: "image" as const,
				mimeType: image.mimeType,
				data: image.data,
			})),
		];
		const userEntry: AcpTranscriptEntry = {
			id: randomUUID(),
			role: "user",
			text,
			createdAt: Date.now(),
			...(images.length
				? { images: images.map(({ mimeType, data }) => ({ mimeType, data })) }
				: {}),
		};
		this.addMessage(record, userEntry);
		this.pendingSuggestions.delete(sessionId);
		live.promptRunning = true;
		this.setState(record, "running");
		void this.executePrompt(record, live, content).catch(() => {
			if (this.live.get(sessionId) !== live) return;
			live.promptRunning = false;
			this.flushPendingMessages(record, live);
			this.setState(record, "failed");
			this.emit({
				type: "error",
				sessionId,
				message: "The ACP agent could not complete this request.",
			});
			log.warn("ACP prompt failed");
		});
		return { ok: true };
	}

	async cancel(workspaceId: string, sessionId: string): Promise<{ ok: true }> {
		this.getRecord(workspaceId, sessionId);
		const live = this.requireLive(sessionId);
		if (live.pendingPermission) {
			this.resolvePermission(live, { outcome: "cancelled" });
		}
		if (live.pendingInteraction) {
			this.resolveInteraction(live, { action: "cancel" });
		}
		await this.cancelAgentSession(live.connection, live.agentSessionId);
		return { ok: true };
	}

	async replyPermission(
		workspaceId: string,
		sessionId: string,
		requestId: string,
		optionId: string,
	): Promise<{ ok: true }> {
		this.getRecord(workspaceId, sessionId);
		const live = this.requireLive(sessionId);
		const pending = live.pendingPermission;
		if (!pending || pending.requestId !== requestId)
			throw new Error("This ACP permission request is no longer active.");
		const selected = pending.options.find((option) => option.optionId === optionId);
		if (!selected) throw new Error("Choose one of the available ACP permission options.");
		this.resolvePermission(live, { outcome: "selected", optionId });
		return { ok: true };
	}

	requestToolDialog(
		sessionId: string,
		request: Extract<ExtUiRequest, { kind: "select" | "confirm" | "input" | "editor" }>,
		signal?: AbortSignal,
	): Promise<string | boolean | null> | null {
		const record = this.records.get(sessionId);
		const live = this.live.get(sessionId);
		if (!record || !live || live.closing) return null;
		const signals = [live.connection.connection.signal];
		if (signal && signal !== signals[0]) signals.push(signal);
		return this.waitForInteraction(
			record,
			live,
			interactionFromDialogRequest(request),
			signals,
		).then((outcome) => {
			if (outcome.action !== "submit") return request.kind === "confirm" ? false : null;
			const value = outcome.values?.value;
			if (request.kind === "confirm") return value === true;
			return typeof value === "string" ? value : null;
		});
	}

	async replyInteraction(
		workspaceId: string,
		sessionId: string,
		reply: AcpInteractionReply,
	): Promise<{ ok: true }> {
		this.getRecord(workspaceId, sessionId);
		const live = this.requireLive(sessionId);
		const pending = live.pendingInteraction;
		if (!pending || pending.request.requestId !== reply.requestId) {
			throw new Error("This ACP interaction is no longer active.");
		}
		if (reply.action === "cancel") {
			this.resolveInteraction(live, { action: "cancel" });
			return { ok: true };
		}
		const values = this.normalizeInteractionReply(pending.request, reply.values);
		this.resolveInteraction(live, { action: "submit", values });
		return { ok: true };
	}

	async setMode(workspaceId: string, sessionId: string, modeId: string): Promise<{ ok: true }> {
		const record = this.getRecord(workspaceId, sessionId);
		const live = this.requireLive(sessionId);
		if (!record.snapshot.modes.some((mode) => mode.id === modeId)) {
			throw new Error("That ACP mode is not available in this session.");
		}
		if (live.connection.version === ACP_V1) {
			await live.connection.connection.agent.request(methods.agent.session.setMode, {
				sessionId: live.agentSessionId,
				modeId,
			});
		} else {
			const modeOption = record.snapshot.configOptions.find(
				(option) =>
					option.category === "mode" && option.options.some((choice) => choice.value === modeId),
			);
			if (!modeOption) throw new Error("That ACP mode is not available in this session.");
			const updated = await this.setAgentConfigOption(live, modeOption.id, modeId);
			live.booleanConfigOptionIds = new Set(updated.booleanConfigOptionIds);
			this.applyConfigOptions(record, updated.configOptions, live.connection.version);
		}
		record.snapshot.currentMode = modeId;
		this.persist();
		this.emit({ type: "mode", sessionId, mode: modeId });
		return { ok: true };
	}

	async setConfigOption(
		workspaceId: string,
		sessionId: string,
		configId: string,
		value: string,
	): Promise<{ ok: true }> {
		const record = this.getRecord(workspaceId, sessionId);
		const live = this.requireLive(sessionId);
		const configOption = record.snapshot.configOptions.find((option) => option.id === configId);
		if (!configOption?.options.some((option) => option.value === value)) {
			throw new Error("That ACP configuration value is not available.");
		}
		const updated = await this.setAgentConfigOption(live, configId, value);
		live.booleanConfigOptionIds = new Set(updated.booleanConfigOptionIds);
		this.applyConfigOptions(record, updated.configOptions, live.connection.version);
		this.persist();
		this.emitConfigOptions(record);
		return { ok: true };
	}

	renameSession(
		sessionId: string,
		rawTitle: string,
		options: { onlyIfUnnamed?: boolean } = {},
	): boolean {
		const title = normalizeSessionTitle(rawTitle);
		if (!title) return false;
		const record = this.records.get(sessionId);
		if (!record) return false;
		const current = record.snapshot.summary.title.trim();
		const isDefaultTitle = current.length === 0 || current === record.snapshot.summary.clientName;
		if (options.onlyIfUnnamed && !isDefaultTitle) return false;
		record.snapshot.summary.title = title;
		record.snapshot.summary.updatedAt = Date.now();
		this.persist();
		this.emit({ type: "title", sessionId, title });
		return true;
	}

	recordSuggestions(sessionId: string, suggestions: string[]): void {
		const normalized = normalizeSuggestionList(suggestions);
		if (!normalized) return;
		const record = this.records.get(sessionId);
		if (!record) return;
		let lastUserIndex = -1;
		for (let i = record.snapshot.messages.length - 1; i >= 0; i -= 1) {
			if (record.snapshot.messages[i]?.role === "user") {
				lastUserIndex = i;
				break;
			}
		}
		const messageIndex = new Map<string, number>();
		record.snapshot.messages.forEach((entry, idx) => {
			messageIndex.set(entry.id, idx);
		});
		for (let i = record.snapshot.toolCalls.length - 1; i >= 0; i -= 1) {
			const call = record.snapshot.toolCalls[i];
			if (!call) continue;
			const anchorIdx = call.afterMessageId ? (messageIndex.get(call.afterMessageId) ?? -1) : -1;
			if (lastUserIndex >= 0 && anchorIdx < lastUserIndex) break;
			if (isSuggestNextStepsToolName(call.toolName) || isSuggestNextStepsToolName(call.title)) {
				const updated: AcpToolCallSummary = {
					...call,
					toolName: call.toolName ?? "suggest_next_steps",
					suggestions: normalized,
				};
				record.snapshot.toolCalls[i] = updated;
				this.pendingSuggestions.delete(sessionId);
				this.persist();
				this.emit({ type: "toolCall", sessionId, toolCall: updated });
				return;
			}
		}
		this.pendingSuggestions.set(sessionId, normalized);
	}

	private flushPendingSuggestions(record: StoredAcpSession): void {
		const sessionId = record.snapshot.summary.id;
		const suggestions = this.pendingSuggestions.get(sessionId);
		if (!suggestions?.length) return;
		this.pendingSuggestions.delete(sessionId);
		const toolCall = normalizeAcpToolCall({
			id: `suggest-next-steps-${randomUUID()}`,
			title: "suggest_next_steps",
			kind: "think",
			toolName: "suggest_next_steps",
			status: "completed",
			suggestions,
			afterMessageId: record.snapshot.messages.at(-1)?.id,
		});
		if (!toolCall) return;
		record.snapshot.toolCalls.push(toolCall);
		record.snapshot.toolCalls = record.snapshot.toolCalls.slice(-500);
		this.persist();
		this.emit({ type: "toolCall", sessionId, toolCall });
	}

	async delete(workspaceId: string, sessionId: string): Promise<{ ok: true }> {
		const record = this.getRecord(workspaceId, sessionId);
		const live = this.live.get(sessionId);
		if (live) {
			try {
				await this.closeAgentSession(live.connection, live.agentSessionId);
			} catch {}
			await this.closeLive(sessionId, live);
		}
		this.pendingSuggestions.delete(sessionId);
		this.records.delete(sessionId);
		this.persist();
		this.emit({ type: "deleted", sessionId: record.snapshot.summary.id });
		return { ok: true };
	}

	async runOneShotPrompt(
		workspaceId: string,
		options: {
			clientId: string;
			prompt: string;
			images?: Array<{ type: "image"; mimeType: string; data: string }> | undefined;
			model?: { configId: string; value: string } | undefined;
			effort?: { configId: string; value: string } | undefined;
			timeoutMs?: number | undefined;
			allowTools?: boolean | undefined;
			onStep?: ((step: string) => void) | undefined;
			throwOnError?: boolean | undefined;
		},
	): Promise<string | null> {
		if (!options.prompt.trim()) {
			if (options.throwOnError) throw new Error("Prompt is empty.");
			return null;
		}
		let config: AcpClientConfig;
		try {
			config = this.getConfiguredClient(options.clientId);
		} catch (error) {
			if (options.throwOnError) {
				throw error instanceof Error
					? error
					: new Error(`ACP client "${options.clientId}" is not configured.`);
			}
			return null;
		}
		if (!config.enabled) {
			if (options.throwOnError) {
				throw new Error(`ACP client "${config.name || options.clientId}" is disabled.`);
			}
			return null;
		}
		const cwd = this.options.resolveWorkspaceCwd(workspaceId);
		const startTimeout = this.startTimeoutMs();
		const turnTimeoutMs = options.timeoutMs ?? 45_000;
		const chunks: string[] = [];
		let activeAgentSessionId: string | null = null;
		let v2PromptActive = false;
		let v2SawActivity = false;
		let v2FailedMessage: string | null = null;
		let resolveV2Turn: (() => void) | null = null;
		const v2TurnDone = new Promise<void>((resolve) => {
			resolveV2Turn = resolve;
		});

		const selectAllowPermission = (
			rawOptions: unknown,
		): { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } } => {
			if (!options.allowTools || !Array.isArray(rawOptions)) {
				return { outcome: { outcome: "cancelled" as const } };
			}
			const list = rawOptions as Array<{ optionId?: string; kind?: string }>;
			const preferred =
				list.find((item) => item?.kind === "allow_always" && typeof item.optionId === "string") ??
				list.find((item) => item?.kind === "allow_once" && typeof item.optionId === "string");
			if (preferred?.optionId) {
				return { outcome: { outcome: "selected" as const, optionId: preferred.optionId } };
			}
			return { outcome: { outcome: "cancelled" as const } };
		};

		const reportToolStep = (update: Record<string, unknown>) => {
			if (!options.onStep) return;
			const kind = update.sessionUpdate;
			if (kind === "tool_call" || kind === "tool_call_update") {
				const title =
					typeof update.title === "string" && update.title.trim()
						? update.title.trim()
						: typeof update.toolName === "string" && update.toolName.trim()
							? update.toolName.trim()
							: typeof update.kind === "string" && update.kind.trim()
								? update.kind.trim()
								: "tool";
				options.onStep(`tool: ${title}`);
			} else if (kind === "agent_thought_chunk") {
				options.onStep("Thinking...");
			}
		};

		const appV1 = client();
		appV1.onNotification(methods.client.session.update, ({ params }) => {
			if (!activeAgentSessionId || params.sessionId !== activeAgentSessionId) return;
			const update = params.update as Record<string, unknown> & {
				sessionUpdate?: string;
				content?: { type?: string; text?: string };
			};
			if (
				update?.sessionUpdate === "agent_message_chunk" &&
				update.content?.type === "text" &&
				typeof update.content.text === "string"
			) {
				chunks.push(update.content.text);
			} else if (update) {
				reportToolStep(update);
			}
		});
		appV1.onRequest(methods.client.session.requestPermission, ({ params }) =>
			selectAllowPermission((params as { options?: unknown } | undefined)?.options),
		);
		appV1.onRequest(methods.client.elicitation.create, () => ({ action: "cancel" as const }));

		const appV2 = AcpV2.client();
		appV2.onNotification(AcpV2.methods.client.session.update, ({ params }) => {
			if (!isRecord(params) || !activeAgentSessionId || params.sessionId !== activeAgentSessionId) {
				return;
			}
			const update = isRecord(params.update) ? params.update : null;
			if (!update || typeof update.sessionUpdate !== "string") return;
			if (update.sessionUpdate === "agent_message_chunk" && isRecord(update.content)) {
				if (update.content.type === "text" && typeof update.content.text === "string") {
					chunks.push(update.content.text);
					v2SawActivity = true;
				}
			} else if (update.sessionUpdate === "agent_message") {
				if (Array.isArray(update.content)) {
					v2SawActivity = true;
					const parts: string[] = [];
					for (const item of update.content) {
						if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
							parts.push(item.text);
						}
					}
					if (parts.length > 0 && chunks.length === 0) chunks.push(parts.join(""));
				} else if (
					isRecord(update.content) &&
					update.content.type === "text" &&
					typeof update.content.text === "string"
				) {
					v2SawActivity = true;
					if (chunks.length === 0) chunks.push(update.content.text);
				}
			} else if (update.sessionUpdate === "state_update" && v2PromptActive) {
				if (update.state === "running" || update.state === "requires_action") {
					v2SawActivity = true;
				} else if (update.state === "failed") {
					if (typeof update.error === "string" && update.error.trim()) {
						v2FailedMessage = update.error.trim();
					}
					resolveV2Turn?.();
				} else if ((update.state === "idle" && v2SawActivity) || update.state === "interrupted") {
					resolveV2Turn?.();
				}
			} else {
				reportToolStep(update);
			}
		});
		appV2.onRequest(AcpV2.methods.client.session.requestPermission, ({ params }) =>
			selectAllowPermission((params as { options?: unknown } | undefined)?.options),
		);
		appV2.onRequest(AcpV2.methods.client.elicitation.create, () => ({
			action: "cancel" as const,
		}));

		let connection: ConnectedAcp | undefined;
		try {
			options.onStep?.(`Starting ${config.name || options.clientId}...`);
			connection = await this.connectClient(config, cwd, { v1: appV1, v2: appV2 });
			const created = await this.createAgentSession(connection, cwd, startTimeout);
			activeAgentSessionId = created.sessionId;
			let activeOptions = created.configOptions;
			const booleanIds = new Set(created.booleanConfigOptionIds);
			const setConfig = async (configId: string, value: string): Promise<void> => {
				if (connection?.version === ACP_V1) {
					const updated = await connection.connection.agent.request(
						methods.agent.session.setConfigOption,
						{ sessionId: created.sessionId, configId, value },
					);
					activeOptions = normalizeV1ConfigOptions(updated.configOptions);
					return;
				}
				if (!connection) return;
				const params = booleanIds.has(configId)
					? {
							sessionId: created.sessionId,
							configId,
							type: "boolean" as const,
							value: value === "true",
						}
					: { sessionId: created.sessionId, configId, type: "id" as const, value };
				const updated = await connection.connection.agent.request(
					AcpV2.methods.agent.session.setConfigOption,
					params,
				);
				activeOptions = normalizeV2ConfigOptions(updated.configOptions).configOptions;
			};

			if (options.model) {
				const modelOpt = activeOptions.find(
					(candidate) =>
						candidate.id === options.model?.configId &&
						candidate.category === "model" &&
						candidate.options.some((choice) => choice.value === options.model?.value),
				);
				if (modelOpt && modelOpt.currentValue !== options.model.value) {
					await setConfig(options.model.configId, options.model.value);
				}
			}
			if (options.effort) {
				const effortOpt = activeOptions.find(
					(candidate) =>
						candidate.id === options.effort?.configId &&
						candidate.category === "thought_level" &&
						candidate.options.some((choice) => choice.value === options.effort?.value),
				);
				if (effortOpt && effortOpt.currentValue !== options.effort.value) {
					await setConfig(options.effort.configId, options.effort.value);
				}
			}

			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeoutPromise = new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error("ACP one-shot timed out.")), turnTimeoutMs);
			});
			try {
				await Promise.race([
					(async () => {
						if (!connection) return;
						v2PromptActive = true;
						const content: Array<
							{ type: "text"; text: string } | { type: "image"; mimeType: string; data: string }
						> = [{ type: "text", text: options.prompt }, ...(options.images ?? [])];
						await this.promptAgentSession(connection, created.sessionId, content);
						if (connection.version === ACP_V2) await v2TurnDone;
					})(),
					timeoutPromise,
				]);
			} finally {
				if (timer) clearTimeout(timer);
			}
			const result = chunks.join("").trim();
			if (result.length > 0) return result;
			if (options.throwOnError) {
				throw new Error(
					v2FailedMessage ||
						`ACP client "${config.name || options.clientId}" returned an empty response.`,
				);
			}
			return null;
		} catch (error) {
			log.warn("ACP one-shot prompt failed", error);
			if (options.throwOnError) {
				throw error instanceof Error ? error : new Error(String(error));
			}
			return null;
		} finally {
			if (connection && activeAgentSessionId) {
				await this.closeAgentSession(connection, activeAgentSessionId).catch(() => {});
			}
			if (connection) await this.closeChild(connection);
		}
	}

	removeWorkspace(workspaceId: string): Promise<void> {
		const pending = this.workspaceRemovals.get(workspaceId);
		if (pending) return pending;
		this.removingWorkspaces.add(workspaceId);
		const removal = this.finishWorkspaceRemoval(workspaceId).finally(() => {
			this.workspaceRemovals.delete(workspaceId);
			this.removingWorkspaces.delete(workspaceId);
		});
		this.workspaceRemovals.set(workspaceId, removal);
		return removal;
	}

	private async finishWorkspaceRemoval(workspaceId: string): Promise<void> {
		await Promise.all(this.workspaceOperations.get(workspaceId) ?? []);
		const records = [...this.records.values()].filter(
			(record) => record.snapshot.summary.workspaceId === workspaceId,
		);
		await Promise.all(
			records.map(async (record) => {
				const sessionId = record.snapshot.summary.id;
				const live = this.live.get(sessionId);
				if (live) {
					try {
						await this.closeLive(sessionId, live);
					} catch {
						log.warn("ACP child shutdown failed during workspace removal");
					}
				}
				this.records.delete(sessionId);
				this.emit({ type: "deleted", sessionId });
			}),
		);
		this.persist();
	}

	async closeAll(): Promise<void> {
		const terminals = [...this.authTerminals.values()];
		for (const terminal of terminals) {
			this.stopAuthTerminal(terminal.id, terminal.clientKey);
		}
		const authentications = [...this.authenticationByClient.values()];
		for (const pending of authentications) this.cancelPendingAcpConnection(pending);
		const terminalStarts = [...this.authTerminalStarts.values()];
		for (const start of terminalStarts) this.cancelPendingAcpConnection(start);
		const liveSessions = [...this.live.entries()];
		await Promise.all([
			...terminals.map((terminal) => terminal.exited),
			...authentications.map((pending) => pending.settled),
			...terminalStarts.map((start) => start.settled),
			...liveSessions.map(async ([sessionId, live]) => {
				const record = this.records.get(sessionId);
				if (record) {
					this.flushPendingMessages(record, live);
					record.snapshot.summary.state = "interrupted";
					record.snapshot.summary.updatedAt = Date.now();
				}
				await this.closeLive(sessionId, live);
			}),
		]);
		if (liveSessions.length > 0) this.persist();
		if (this.persistRequested || this.persistWrite) await this.flushPersist();
	}

	private getConfiguredClient(clientId: string): AcpClientConfig {
		const config = this.options.getClient(clientId);
		if (!config || !isAcpClientConfig(config))
			throw new Error("This ACP client is not configured.");
		return { ...config, args: [...config.args] };
	}

	private requireEnabledClient(clientId: string): AcpClientConfig {
		if (typeof clientId !== "string" || clientId.length > 64) {
			throw new Error("This ACP client is not available.");
		}
		const config = this.getConfiguredClient(clientId);
		if (!config.enabled) throw new Error("Enable this ACP client in Settings before signing in.");
		return config;
	}

	private claimAuthClient(clientId: string): void {
		if (this.activeAuthClients.has(clientId)) {
			throw new Error("An ACP sign-in is already active for this client.");
		}
		this.activeAuthClients.add(clientId);
	}

	private cancelPendingAcpConnection(pending: PendingAcpConnection): void {
		if (!pending.cancelled) {
			pending.cancelled = true;
			pending.rejectCancelled();
		}
		if (pending.connection) void this.closeChild(pending.connection).catch(() => {});
	}

	private assertAuthTerminalStartActive(start: PendingAcpConnection): void {
		if (start.cancelled || this.authTerminalStarts.get(start.clientId) !== start) {
			throw new Error("ACP sign-in terminal start was cancelled.");
		}
	}

	private assertCurrentAuthClient(config: AcpClientConfig): void {
		const current = this.getConfiguredClient(config.id);
		if (!current.enabled || sessionSignature(current) !== sessionSignature(config)) {
			throw new Error("ACP client configuration changed during sign-in.");
		}
	}

	private assertAuthMethodId(methodId: string): void {
		if (
			typeof methodId !== "string" ||
			methodId.length === 0 ||
			methodId.length > 256 ||
			hasControlCharacter(methodId)
		) {
			throw new Error("ACP authentication method is invalid.");
		}
	}

	private findAuthMethod(methods: RuntimeAuthMethod[], methodId: string): RuntimeAuthMethod {
		const method = methods.find((candidate) => candidate.id === methodId);
		if (!method) throw new Error("ACP authentication method is no longer available.");
		return method;
	}

	private validateTerminalAuthLaunch(method: RuntimeAuthMethod): {
		args: string[];
		env: Record<string, string>;
	} {
		if (method.launchDataValid === false) {
			throw new Error("ACP terminal sign-in configuration is invalid.");
		}
		const args = normalizeAcpArguments(method.args ?? []);
		if (!args) {
			throw new Error("ACP terminal sign-in arguments are invalid.");
		}
		const env = normalizeAcpEnvironment(method.env ?? {});
		if (!env) throw new Error("ACP terminal sign-in environment is invalid.");
		return { args: [...args], env };
	}

	private assertGridDimension(value: number): void {
		if (!Number.isInteger(value) || value < 1 || value > 32_767) {
			throw new Error("Invalid ACP sign-in terminal size.");
		}
	}

	private getAuthTerminal(id: string, clientKey: string): AuthTerminal {
		const terminal = this.authTerminals.get(id);
		if (!terminal || terminal.clientKey !== clientKey) {
			throw new Error("ACP sign-in terminal is no longer available.");
		}
		return terminal;
	}

	private assertAuthTerminalConfig(terminal: AuthTerminal): void {
		if (terminal.skipConfigCheck) return;
		try {
			const current = this.requireEnabledClient(terminal.clientId);
			if (sessionSignature(current) === terminal.configSignature) return;
		} catch {}
		this.stopAuthTerminal(terminal.id, terminal.clientKey);
		throw new Error("ACP sign-in terminal is no longer available.");
	}

	private publishAuthTerminalData(terminal: AuthTerminal, data: string): void {
		if (this.authTerminals.get(terminal.id) !== terminal || terminal.cancelled) return;
		try {
			this.assertAuthTerminalConfig(terminal);
		} catch {
			return;
		}
		terminal.outputBytes += Buffer.byteLength(data, "utf8");
		if (terminal.outputBytes > ACP_AUTH_TERMINAL_OUTPUT_LIMIT) {
			this.stopAuthTerminal(terminal.id, terminal.clientKey);
			return;
		}
		try {
			const delivered = this.options.publishAuthTerminal(terminal.clientKey, {
				type: "data",
				id: terminal.id,
				data,
			});
			if (!delivered) this.stopAuthTerminal(terminal.id, terminal.clientKey);
		} catch {
			this.stopAuthTerminal(terminal.id, terminal.clientKey);
		}
	}

	private finishAuthTerminal(terminal: AuthTerminal, success: boolean): void {
		if (this.authTerminals.get(terminal.id) !== terminal) return;
		this.authTerminals.delete(terminal.id);
		clearTimeout(terminal.timer);
		if (terminal.killTimer) clearTimeout(terminal.killTimer);
		this.activeAuthClients.delete(terminal.clientId);
		terminal.resolveExited();
		try {
			this.options.publishAuthTerminal(terminal.clientKey, {
				type: "exit",
				id: terminal.id,
				success: success && !terminal.cancelled,
			});
		} catch {
			log.warn("ACP terminal sign-in exit could not be delivered");
		}
	}

	private getRecord(workspaceId: string, sessionId: string): StoredAcpSession {
		const record = this.records.get(sessionId);
		if (
			this.removingWorkspaces.has(workspaceId) ||
			!record ||
			record.snapshot.summary.workspaceId !== workspaceId
		) {
			throw new Error("This ACP chat is not available in the selected workspace.");
		}
		return record;
	}

	private async runWorkspaceOperation<T>(
		workspaceId: string,
		operation: () => Promise<T>,
	): Promise<T> {
		if (this.removingWorkspaces.has(workspaceId)) {
			throw new Error("This workspace is being removed.");
		}
		let resolve!: () => void;
		const completion = new Promise<void>((done) => {
			resolve = done;
		});
		let operations = this.workspaceOperations.get(workspaceId);
		if (!operations) {
			operations = new Set();
			this.workspaceOperations.set(workspaceId, operations);
		}
		operations.add(completion);
		try {
			return await operation();
		} finally {
			operations.delete(completion);
			if (operations.size === 0) this.workspaceOperations.delete(workspaceId);
			resolve();
		}
	}

	private requireLive(sessionId: string): LiveAcpSession {
		const live = this.live.get(sessionId);
		if (!live || live.closing) throw new Error("Resume this ACP chat before sending a message.");
		return live;
	}

	private ensureSessionCapacity(): void {
		let evicted = false;
		while (this.records.size >= ACP_SESSION_LIMIT) {
			const oldest = [...this.records.values()]
				.filter((record) => !this.live.has(record.snapshot.summary.id))
				.sort(
					(left, right) => left.snapshot.summary.updatedAt - right.snapshot.summary.updatedAt,
				)[0];
			if (!oldest) {
				throw new Error("Close an existing ACP chat before starting another.");
			}
			this.records.delete(oldest.snapshot.summary.id);
			evicted = true;
		}
		if (evicted) this.persist();
	}

	private persist(): void {
		while (this.records.size > ACP_SESSION_LIMIT) {
			const oldest = [...this.records.values()]
				.filter((record) => !this.live.has(record.snapshot.summary.id))
				.sort(
					(left, right) => left.snapshot.summary.updatedAt - right.snapshot.summary.updatedAt,
				)[0];
			if (!oldest) break;
			this.records.delete(oldest.snapshot.summary.id);
		}
		this.persistRequested = true;
		if (this.persistTimer) return;
		this.persistTimer = setTimeout(() => {
			this.persistTimer = null;
			void this.flushPersist();
		}, ACP_PERSIST_DEBOUNCE_MS);
	}

	private async flushPersist(retry = false): Promise<void> {
		if (this.persistTimer) {
			clearTimeout(this.persistTimer);
			this.persistTimer = null;
		}
		if (this.persistWrite) {
			await this.persistWrite;
			if (this.persistRequested) await this.flushPersist(retry);
			return;
		}
		if (!this.persistRequested) return;
		this.persistRequested = false;
		const data: StoredAcpData = {
			version: 1,
			sessions: [...this.records.values()],
		};
		const write = saveAcpSessionData(data);
		this.persistWrite = write;
		let failed = false;
		try {
			await write;
		} catch {
			failed = true;
			this.persistRequested = true;
			log.warn("ACP sessions could not be persisted");
			if (!retry && !this.persistTimer) {
				this.persistTimer = setTimeout(() => {
					this.persistTimer = null;
					void this.flushPersist(true);
				}, ACP_PERSIST_RETRY_MS);
			}
		} finally {
			if (this.persistWrite === write) this.persistWrite = null;
		}
		if (!failed && this.persistRequested && !this.persistTimer) await this.flushPersist();
	}

	private emit(event: AcpSessionEvent): void {
		try {
			const { publish } = this.options;
			publish(event);
		} catch {
			log.warn("ACP event publication failed");
		}
	}

	private publishState(record: StoredAcpSession): void {
		this.emit({
			type: "state",
			sessionId: record.snapshot.summary.id,
			state: record.snapshot.summary.state,
		});
	}

	private setState(record: StoredAcpSession, state: AcpSessionState): void {
		record.snapshot.summary.state = state;
		record.snapshot.summary.updatedAt = Date.now();
		this.persist();
		this.publishState(record);
	}

	private addMessage(record: StoredAcpSession, entry: AcpTranscriptEntry): void {
		if (
			!boundedString(entry.id, 128) ||
			!boundedString(entry.text, ACP_ENTRY_CHAR_LIMIT) ||
			transcriptEntryTextLength(entry) > ACP_TRANSCRIPT_CHAR_LIMIT
		) {
			return;
		}
		const existingIndex = record.snapshot.messages.findIndex((message) => message.id === entry.id);
		if (existingIndex < 0) record.snapshot.messages.push(entry);
		else record.snapshot.messages[existingIndex] = entry;
		while (
			record.snapshot.messages.length > ACP_MESSAGE_LIMIT ||
			(record.snapshot.messages.length > 1 &&
				transcriptTextLength(record.snapshot.messages) > ACP_TRANSCRIPT_CHAR_LIMIT)
		) {
			record.snapshot.messages.shift();
		}
		record.snapshot.summary.updatedAt = Date.now();
		this.persist();
		this.emit({ type: "message", sessionId: record.snapshot.summary.id, entry });
	}

	private async openSession(
		record: StoredAcpSession,
		config: AcpClientConfig,
		cwd: string,
	): Promise<{ live: LiveAcpSession; initialized: AcpInitialization }> {
		const sessionId = record.snapshot.summary.id;
		const live = {} as LiveAcpSession;
		const appV1 = client();
		appV1.onNotification(methods.client.session.update, ({ params }) => {
			this.handleUpdate(record, live, params);
		});
		appV1.onRequest(methods.client.session.requestPermission, ({ params, requestId, signal }) =>
			this.waitForPermission(
				record,
				live,
				{
					requestId: String(requestId),
					toolCallId: params.toolCall.toolCallId,
					title: params.toolCall.title ?? "ACP tool permission request",
					options: params.options.map((option) => ({
						optionId: option.optionId,
						name: option.name,
						kind: option.kind,
					})),
				},
				signal,
			),
		);
		appV1.onRequest(methods.client.elicitation.create, ({ params, signal }) =>
			this.answerElicitation(record, live, params, signal),
		);
		appV1.onRequest(methods.client.fs.readTextFile, async ({ params }) => {
			this.assertAgentSession(live, params.sessionId);
			const root = this.options.resolveWorkspaceCwd(record.snapshot.summary.workspaceId);
			const filePath = await resolveAcpWorktreePath(root, params.path, true);
			const info = await fs.stat(filePath);
			if (info.size > ACP_READ_FILE_BYTE_LIMIT) throw new Error("ACP file is too large to read.");
			const text = await fs.readFile(filePath, "utf8");
			if (params.line == null && params.limit == null) return { content: text };
			const lines = text.split(/\r?\n/);
			const start = Math.max(0, (params.line ?? 1) - 1);
			const end = params.limit == null ? lines.length : start + Math.max(0, params.limit);
			return { content: lines.slice(start, end).join("\n") };
		});
		appV1.onRequest(methods.client.fs.writeTextFile, async ({ params }) => {
			this.assertAgentSession(live, params.sessionId);
			if (Buffer.byteLength(params.content, "utf8") > ACP_WRITE_FILE_BYTE_LIMIT) {
				throw new Error("ACP file write is too large.");
			}
			const root = this.options.resolveWorkspaceCwd(record.snapshot.summary.workspaceId);
			const filePath = await resolveAcpWorktreePath(root, params.path, false);
			const relativePath = relative(root, filePath) || ".";
			const allowed = await this.requestLocalPermission(
				record,
				live,
				`Allow ${record.snapshot.summary.clientName} to modify ${relativePath}?`,
			);
			if (!allowed) throw new Error("The user denied this ACP file write.");
			const approvedFilePath = await resolveAcpWorktreePath(root, params.path, false);
			if (approvedFilePath !== filePath) {
				throw new Error("ACP file path changed while permission was pending.");
			}
			await writeAcpWorktreeFile(root, approvedFilePath, params.content);
			return {};
		});
		appV1.onRequest(methods.client.terminal.create, ({ params }) =>
			this.createTerminal(record, live, params),
		);
		appV1.onRequest(methods.client.terminal.output, ({ params }) =>
			this.terminalOutput(live, params.sessionId, params.terminalId),
		);
		appV1.onRequest(methods.client.terminal.waitForExit, ({ params }) =>
			this.waitForTerminal(live, params.sessionId, params.terminalId),
		);
		appV1.onRequest(methods.client.terminal.kill, ({ params }) =>
			this.killTerminal(live, params.sessionId, params.terminalId),
		);
		appV1.onRequest(methods.client.terminal.release, ({ params }) =>
			this.releaseTerminal(live, params.sessionId, params.terminalId),
		);

		const appV2 = AcpV2.client();
		appV2.onNotification(AcpV2.methods.client.session.update, ({ params }) => {
			this.handleV2Update(record, live, params);
		});
		appV2.onRequest(
			AcpV2.methods.client.session.requestPermission,
			({ params, requestId, signal }) => {
				const rawSubject: unknown = params.subject;
				const subject = isRecord(rawSubject) ? rawSubject : null;
				const subjectToolCall = isRecord(subject?.toolCall) ? subject.toolCall : null;
				const toolCallId =
					subject?.type === "tool_call" && typeof subjectToolCall?.toolCallId === "string"
						? subjectToolCall.toolCallId
						: subject?.type === "command" && typeof subject.toolCallId === "string"
							? subject.toolCallId
							: `thinkrail-${randomUUID()}`;
				const options: AcpPermissionOption[] = params.options.flatMap((option) => {
					switch (option.kind) {
						case "allow_once":
						case "allow_always":
						case "reject_once":
						case "reject_always":
							return [{ optionId: option.optionId, name: option.name, kind: option.kind }];
						default:
							return [];
					}
				});
				if (options.length === 0) return { outcome: { outcome: "cancelled" } };
				return this.waitForPermission(
					record,
					live,
					{
						requestId: String(requestId ?? randomUUID()),
						toolCallId,
						title: params.title,
						options,
					},
					signal,
				);
			},
		);
		appV2.onRequest(AcpV2.methods.client.elicitation.create, ({ params, signal }) =>
			this.answerElicitation(record, live, params, signal),
		);

		const connected = await this.connectClient(config, cwd, { v1: appV1, v2: appV2 });
		live.connection = connected;
		live.agentSessionId = record.agentSessionId;
		live.promptRunning = false;
		live.v2PromptTurn = null;
		live.v2StateUpdateReceived = false;
		live.booleanConfigOptionIds = new Set();
		live.closing = false;
		live.pendingPermission = null;
		live.pendingInteraction = null;
		live.terminals = new Map();
		live.pendingMessages = new Map();
		this.live.set(sessionId, live);
		void connected.connection.closed
			.then(() => this.handleConnectionClosed(sessionId, record, live))
			.catch(() => log.warn("ACP connection cleanup failed"));
		return { live, initialized: connected.initialized };
	}

	private spawnChild(
		config: AcpClientConfig,
		cwd: string,
		onStderr?: (chunk: string) => void,
	): ChildProcess {
		const executable = resolveExecutable(config.command);
		if (!executable) throw new AcpExecutableUnavailableError();
		try {
			const child = spawn(executable, config.args, {
				cwd,
				env: process.env,
				shell: false,
				windowsHide: true,
				stdio: ["pipe", "pipe", "pipe"],
			});
			child.stderr.setEncoding("utf8");
			child.stderr.on("data", (chunk: string) => {
				onStderr?.(chunk);
			});
			return child;
		} catch (error) {
			if (error instanceof Error && isExecutableUnavailable(error)) {
				throw new AcpExecutableUnavailableError();
			}
			throw error;
		}
	}

	private spawnV1Connection(
		config: AcpClientConfig,
		cwd: string,
		app: ClientApp = client(),
		onChildError?: (error: Error) => void,
		onStderr?: (chunk: string) => void,
	): Extract<WireConnection, { version: typeof ACP_V1 }> {
		const child = this.spawnChild(config, cwd, onStderr);
		const stream = ndJsonStream(Writable.toWeb(child.stdin), readableWebStream(child.stdout));
		const connection = app.connect(stream);
		child.once("error", (error) => {
			onChildError?.(error);
			connection.close();
		});
		return { version: ACP_V1, child, connection };
	}

	private spawnV2Connection(
		config: AcpClientConfig,
		cwd: string,
		app: AcpV2.ClientApp = AcpV2.client(),
		onChildError?: (error: Error) => void,
		onStderr?: (chunk: string) => void,
	): Extract<WireConnection, { version: typeof ACP_V2 }> {
		const child = this.spawnChild(config, cwd, onStderr);
		const stream = AcpV2.ndJsonStream(Writable.toWeb(child.stdin), readableWebStream(child.stdout));
		const connection = app.connect(stream);
		child.once("error", (error) => {
			onChildError?.(error);
			connection.close();
		});
		return { version: ACP_V2, child, connection };
	}

	private spawnConnection(
		config: AcpClientConfig,
		cwd: string,
		version: AcpProtocolVersion,
		apps?: { v1?: ClientApp; v2?: AcpV2.ClientApp },
		onChildError?: (error: Error) => void,
		onStderr?: (chunk: string) => void,
	): WireConnection {
		return version === ACP_V1
			? this.spawnV1Connection(config, cwd, apps?.v1, onChildError, onStderr)
			: this.spawnV2Connection(config, cwd, apps?.v2, onChildError, onStderr);
	}

	private shouldTryNextProtocol(error: unknown, isCancelled?: () => boolean): boolean {
		if (isCancelled?.()) return false;
		return !(
			error instanceof AcpExecutableUnavailableError ||
			error instanceof AcpTimeoutError ||
			error instanceof UnsupportedAcpProtocolError
		);
	}

	private async startConnection(
		config: AcpClientConfig,
		cwd: string,
		version: AcpProtocolVersion,
		apps: { v1?: ClientApp; v2?: AcpV2.ClientApp } | undefined,
		onChildError: ((error: Error) => void) | undefined,
		onConnection: ((connection: WireConnection) => void) | undefined,
		isCancelled: (() => boolean) | undefined,
		cancelledPromise: Promise<never> | undefined,
		timeoutMs: number,
		onStderr?: (chunk: string) => void,
	): Promise<ConnectedAcp> {
		if (isCancelled?.()) throw new Error("ACP connection start was cancelled.");
		let spawnError: Error | undefined;
		const connection = this.spawnConnection(
			config,
			cwd,
			version,
			apps,
			(error) => {
				spawnError = error;
				onChildError?.(error);
			},
			onStderr,
		);
		onConnection?.(connection);
		try {
			if (isCancelled?.()) throw new Error("ACP connection start was cancelled.");
			const initialized = await this.initializeConnection(connection, timeoutMs, cancelledPromise);
			if (isCancelled?.()) throw new Error("ACP connection start was cancelled.");
			return { ...connection, initialized };
		} catch (error) {
			await this.closeChild(connection);
			if (spawnError && isExecutableUnavailable(spawnError)) {
				throw new AcpExecutableUnavailableError();
			}
			throw error;
		}
	}

	private async connectClient(
		config: AcpClientConfig,
		cwd: string,
		apps?: { v1?: ClientApp; v2?: AcpV2.ClientApp },
		onChildError?: (error: Error) => void,
		onConnection?: (connection: WireConnection) => void,
		isCancelled?: () => boolean,
		cancelledPromise?: Promise<never>,
		onStderr?: (chunk: string) => void,
	): Promise<ConnectedAcp> {
		const signature = sessionSignature(config);
		const timeoutMs = this.startTimeoutMs();
		const cached = this.protocolVersions.get(signature);

		if (cached === ACP_V1 || cached === ACP_V2) {
			try {
				const connected = await this.startConnection(
					config,
					cwd,
					cached,
					apps,
					onChildError,
					onConnection,
					isCancelled,
					cancelledPromise,
					timeoutMs,
					onStderr,
				);
				if (connected.initialized.protocolVersion === cached) return connected;
				await this.closeChild(connected);
				this.protocolVersions.delete(signature);
			} catch (error) {
				if (!this.shouldTryNextProtocol(error, isCancelled)) throw error;
				this.protocolVersions.delete(signature);
				log.warn("ACP cached protocol handshake failed; probing again", error);
			}
		}

		let v1Error: unknown;
		try {
			const connected = await this.startConnection(
				config,
				cwd,
				ACP_V1,
				apps,
				onChildError,
				onConnection,
				isCancelled,
				cancelledPromise,
				timeoutMs,
				onStderr,
			);
			if (connected.initialized.protocolVersion === ACP_V1) {
				this.protocolVersions.set(signature, ACP_V1);
				return connected;
			}
			await this.closeChild(connected);
		} catch (error) {
			if (!this.shouldTryNextProtocol(error, isCancelled)) throw error;
			v1Error = error;
		}

		try {
			const connected = await this.startConnection(
				config,
				cwd,
				ACP_V2,
				apps,
				onChildError,
				onConnection,
				isCancelled,
				cancelledPromise,
				timeoutMs,
				onStderr,
			);
			if (connected.initialized.protocolVersion === ACP_V2) {
				this.protocolVersions.set(signature, ACP_V2);
				return connected;
			}
			await this.closeChild(connected);
		} catch (error) {
			if (!this.shouldTryNextProtocol(error, isCancelled)) throw error;
			throw v1Error ?? error;
		}
		throw new UnsupportedAcpProtocolError("ACP v1 or v2 is required.");
	}

	private async initializeConnection(
		connection: WireConnection,
		timeoutMs: number,
		cancelledPromise?: Promise<never>,
	): Promise<AcpInitialization> {
		if (connection.version === ACP_V1) {
			const initialized: InitializeResponse = await this.requestWithTimeout(
				connection.connection.agent.request(methods.agent.initialize, {
					protocolVersion: ACP_V1,
					clientCapabilities: {
						fs: { readTextFile: true, writeTextFile: true },
						terminal: true,
						auth: { terminal: true },
						plan: {},
						session: { configOptions: { boolean: {} }, notices: {} },
						elicitation: { form: {} },
					},
					clientInfo: { name: "ThinkRail", version: this.options.clientVersion },
				}),
				timeoutMs,
				cancelledPromise,
			);
			const agentInfo = initialized.agentInfo as
				| { name?: string; title?: string; version?: string }
				| undefined;
			const agentTitle = agentInfo?.title ?? agentInfo?.name;
			const accountMeta = extractAccountMetadata(initialized);
			const caps = initialized.agentCapabilities as
				| {
						mcpCapabilities?: { http?: boolean; sse?: boolean };
						mcp_capabilities?: { http?: boolean; sse?: boolean };
				  }
				| undefined;
			const supportsHttpMcp = Boolean(caps?.mcpCapabilities?.http ?? caps?.mcp_capabilities?.http);
			const supportsSseMcp = Boolean(caps?.mcpCapabilities?.sse ?? caps?.mcp_capabilities?.sse);
			return {
				protocolVersion: initialized.protocolVersion,
				authMethods: (initialized.authMethods ?? []).map(normalizeV1AuthMethod),
				canResumeSession: initialized.agentCapabilities?.loadSession === true,
				canLogout: initialized.agentCapabilities?.auth?.logout != null,
				supportsHttpMcp,
				supportsSseMcp,
				...(agentTitle ? { agentTitle } : {}),
				...(agentInfo?.version ? { agentVersion: agentInfo.version } : {}),
				...accountMeta,
			};
		}
		const initialized = await this.requestWithTimeout(
			connection.connection.agent.request(AcpV2.methods.agent.initialize, {
				protocolVersion: ACP_V2,
				info: { name: "ThinkRail", version: this.options.clientVersion },
				capabilities: { auth: { terminal: {} }, elicitation: { form: {} } },
			}),
			timeoutMs,
			cancelledPromise,
		);
		const v2AuthMethods = normalizeV2AuthMethods(initialized.authMethods);
		const v2Info = (initialized as { info?: { name?: string; title?: string; version?: string } })
			.info;
		const v2Title = v2Info?.title ?? v2Info?.name;
		const v2Meta = extractAccountMetadata(initialized);
		const v2SessionCapabilities = initialized.capabilities?.session as
			| { mcp?: { http?: unknown; sse?: unknown } | null }
			| null
			| undefined;
		const supportsHttpMcp = v2SessionCapabilities?.mcp?.http != null;
		const supportsSseMcp = v2SessionCapabilities?.mcp?.sse != null;
		return {
			protocolVersion: initialized.protocolVersion,
			authMethods: v2AuthMethods,
			canResumeSession: initialized.capabilities?.session != null,
			canLogout: v2AuthMethods.length > 0,
			supportsHttpMcp,
			supportsSseMcp,
			...(v2Title ? { agentTitle: v2Title } : {}),
			...(v2Info?.version ? { agentVersion: v2Info.version } : {}),
			...v2Meta,
		};
	}

	private async requestWithTimeout<T>(
		promise: Promise<T>,
		timeoutMs: number,
		cancelledPromise?: Promise<never>,
	): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const pending: Promise<T>[] = [
				promise,
				new Promise<never>((_resolve, reject) => {
					timer = setTimeout(() => reject(new AcpTimeoutError(timeoutMs)), timeoutMs);
				}),
			];
			if (cancelledPromise) pending.push(cancelledPromise);
			return await Promise.race(pending);
		} finally {
			if (timer) clearTimeout(timer);
		}
	}

	private toV1McpServers(
		connection: ConnectedAcp,
		mcpServers: AcpMcpServerConfig[],
	): Array<
		| AcpMcpHttpServer
		| AcpMcpSseServer
		| { name: string; command: string; args: string[]; env: Array<{ name: string; value: string }> }
	> {
		const out: Array<
			| AcpMcpHttpServer
			| AcpMcpSseServer
			| {
					name: string;
					command: string;
					args: string[];
					env: Array<{ name: string; value: string }>;
			  }
		> = [];
		for (const server of mcpServers) {
			if (server.type === "http") {
				if (connection.initialized.supportsHttpMcp) out.push(server);
			} else if (server.type === "sse") {
				if (connection.initialized.supportsSseMcp) out.push(server);
			} else {
				out.push({
					name: server.name,
					command: server.command,
					args: server.args,
					env: server.env,
				});
			}
		}
		return out;
	}

	private toV2McpServers(
		connection: ConnectedAcp,
		mcpServers: AcpMcpServerConfig[],
	): Array<AcpMcpHttpServer | AcpMcpStdioServer> {
		const out: Array<AcpMcpHttpServer | AcpMcpStdioServer> = [];
		for (const server of mcpServers) {
			if (server.type === "http") {
				if (connection.initialized.supportsHttpMcp) out.push(server);
			} else if (server.type === "stdio") {
				out.push(server);
			}
		}
		return out;
	}

	private async createAgentSession(
		connection: ConnectedAcp,
		cwd: string,
		timeoutMs: number,
		mcpServers: AcpMcpServerConfig[] = [],
	): Promise<NormalizedSessionSetup> {
		if (connection.version === ACP_V1) {
			const setup = (await this.requestWithTimeout(
				connection.connection.agent.request(methods.agent.session.new, {
					cwd,
					mcpServers: this.toV1McpServers(connection, mcpServers),
				}),
				timeoutMs,
			)) as Parameters<typeof normalizeV1SessionSetup>[0];
			return normalizeV1SessionSetup(setup);
		}
		const setup = await this.requestWithTimeout(
			connection.connection.agent.request(AcpV2.methods.agent.session.new, {
				cwd,
				mcpServers: this.toV2McpServers(connection, mcpServers),
			}),
			timeoutMs,
		);
		return normalizeV2SessionSetup(setup.sessionId, setup);
	}

	private async resumeAgentSession(
		connection: ConnectedAcp,
		cwd: string,
		sessionId: string,
		timeoutMs: number,
		mcpServers: AcpMcpServerConfig[] = [],
	): Promise<NormalizedSessionSetup> {
		if (connection.version === ACP_V1) {
			const setup = (await this.requestWithTimeout(
				connection.connection.agent.request(methods.agent.session.load, {
					cwd,
					sessionId,
					mcpServers: this.toV1McpServers(connection, mcpServers),
				}),
				timeoutMs,
			)) as Omit<Parameters<typeof normalizeV1SessionSetup>[0], "sessionId">;
			return normalizeV1SessionSetup({ ...setup, sessionId });
		}
		const setup = await this.requestWithTimeout(
			connection.connection.agent.request(AcpV2.methods.agent.session.resume, {
				cwd,
				sessionId,
				mcpServers: this.toV2McpServers(connection, mcpServers),
			}),
			timeoutMs,
		);
		return normalizeV2SessionSetup(sessionId, setup);
	}

	private async authenticateAgent(connection: ConnectedAcp, methodId: string): Promise<unknown> {
		if (connection.version === ACP_V1) {
			return connection.connection.agent.request(methods.agent.authenticate, { methodId });
		}
		return connection.connection.agent.request(AcpV2.methods.agent.auth.login, { methodId });
	}

	private async cancelAgentSession(connection: ConnectedAcp, sessionId: string): Promise<void> {
		if (connection.version === ACP_V1) {
			await connection.connection.agent.notify(methods.agent.session.cancel, { sessionId });
			return;
		}
		await connection.connection.agent.notify(AcpV2.methods.agent.session.cancel, { sessionId });
	}

	private async closeAgentSession(connection: ConnectedAcp, sessionId: string): Promise<void> {
		if (connection.version === ACP_V1) {
			await connection.connection.agent.request(methods.agent.session.close, { sessionId });
			return;
		}
		await connection.connection.agent.request(AcpV2.methods.agent.session.close, { sessionId });
	}

	private async setAgentConfigOption(
		live: LiveAcpSession,
		configId: string,
		value: string,
	): Promise<{ configOptions: AcpConfigOption[]; booleanConfigOptionIds: string[] }> {
		if (live.connection.version === ACP_V1) {
			const result = await live.connection.connection.agent.request(
				methods.agent.session.setConfigOption,
				{ sessionId: live.agentSessionId, configId, value },
			);
			return {
				configOptions: normalizeV1ConfigOptions(result.configOptions),
				booleanConfigOptionIds: [],
			};
		}
		const params = live.booleanConfigOptionIds.has(configId)
			? {
					sessionId: live.agentSessionId,
					configId,
					type: "boolean" as const,
					value: value === "true",
				}
			: { sessionId: live.agentSessionId, configId, type: "id" as const, value };
		const result = await live.connection.connection.agent.request(
			AcpV2.methods.agent.session.setConfigOption,
			params,
		);
		return normalizeV2ConfigOptions(result.configOptions);
	}

	private async promptAgentSession(
		connection: ConnectedAcp,
		sessionId: string,
		content: Array<
			{ type: "text"; text: string } | { type: "image"; mimeType: string; data: string }
		>,
	): Promise<void> {
		if (connection.version === ACP_V1) {
			await connection.connection.agent.request(methods.agent.session.prompt, {
				sessionId,
				prompt: content,
			});
			return;
		}
		await connection.connection.agent.request(AcpV2.methods.agent.session.prompt, {
			sessionId,
			prompt: content,
		});
	}

	private applySessionSetup(record: StoredAcpSession, setup: NormalizedSessionSetup): void {
		record.snapshot.modes = setup.modes;
		record.snapshot.currentMode = setup.currentMode;
		record.snapshot.configOptions = setup.configOptions;
		record.snapshot.availableCommands = setup.availableCommands;
		this.persist();
	}

	private applyConfigOptions(
		record: StoredAcpSession,
		configOptions: AcpConfigOption[],
		version: AcpProtocolVersion,
	): void {
		record.snapshot.configOptions = configOptions.slice(0, ACP_CONFIG_OPTION_LIMIT);
		if (version === ACP_V2) {
			const modeOption = record.snapshot.configOptions.find((option) => option.category === "mode");
			record.snapshot.modes =
				modeOption?.options.map(({ value, name }) => ({ id: value, name })) ?? [];
			record.snapshot.currentMode = modeOption?.currentValue ?? null;
		}
	}

	private emitConfigOptions(record: StoredAcpSession): void {
		const sessionId = record.snapshot.summary.id;
		for (const option of record.snapshot.configOptions) {
			this.emit({ type: "configOption", sessionId, option });
		}
		this.emit({
			type: "configOptions",
			sessionId,
			options: record.snapshot.configOptions,
		});
	}

	private async executePrompt(
		record: StoredAcpSession,
		live: LiveAcpSession,
		content: Array<
			{ type: "text"; text: string } | { type: "image"; mimeType: string; data: string }
		>,
	): Promise<void> {
		let turn: V2PromptTurn | null = null;
		try {
			if (live.connection.version === ACP_V2) {
				let resolve!: () => void;
				const promise = new Promise<void>((resolvePromise) => {
					resolve = resolvePromise;
				});
				turn = { sawActivity: false, resolve, promise };
				live.v2PromptTurn = turn;
			}
			await this.promptAgentSession(live.connection, live.agentSessionId, content);
			if (turn) await turn.promise;
			this.flushPendingMessages(record, live);
			this.flushPendingSuggestions(record);
			live.promptRunning = false;
			live.v2PromptTurn = null;
			if (
				this.live.get(record.snapshot.summary.id) === live &&
				record.snapshot.summary.state !== "failed" &&
				record.snapshot.summary.state !== "idle"
			) {
				this.setState(record, "idle");
			}
		} catch {
			if (live.v2PromptTurn === turn) live.v2PromptTurn = null;
			turn?.resolve();
			this.flushPendingMessages(record, live);
			live.promptRunning = false;
			live.v2PromptTurn = null;
			if (this.live.get(record.snapshot.summary.id) === live) this.setState(record, "failed");
			throw new Error("ACP prompt failed.");
		}
	}

	private handleUpdate(
		record: StoredAcpSession,
		live: LiveAcpSession,
		notification: SessionNotification,
	): void {
		const { sessionId, update } = notification;
		if (sessionId !== live.agentSessionId) return;
		const thinkrailSessionId = record.snapshot.summary.id;
		switch (update.sessionUpdate) {
			case "agent_message_chunk":
				if (update.content.type === "text")
					this.appendMessageDelta(record, live, "assistant", update.content.text);
				else if (update.content.type === "image")
					this.appendImage(record, live, "assistant", update.content);
				break;
			case "agent_thought_chunk":
				if (update.content.type === "text")
					this.appendMessageDelta(record, live, "thought", update.content.text);
				else if (update.content.type === "image")
					this.appendImage(record, live, "thought", update.content);
				break;
			case "tool_call":
			case "tool_call_update": {
				const previous = record.snapshot.toolCalls.find((tool) => tool.id === update.toolCallId);
				if (!previous) this.flushPendingMessages(record, live);
				const updateRecord = update as unknown as Record<string, unknown>;
				const title = update.title ?? previous?.title ?? "Agent tool";
				const toolName =
					typeof updateRecord.name === "string" && updateRecord.name.trim()
						? updateRecord.name.trim()
						: (previous?.toolName ??
							(isSuggestNextStepsToolName(title) ? "suggest_next_steps" : undefined));
				const isSuggestTool =
					isSuggestNextStepsToolName(toolName) || isSuggestNextStepsToolName(title);
				const extractedSuggestions = isSuggestTool
					? (extractAcpSuggestions(updateRecord.rawOutput) ??
						extractAcpSuggestions(updateRecord.content) ??
						extractAcpSuggestions(updateRecord.rawInput) ??
						previous?.suggestions ??
						this.pendingSuggestions.get(thinkrailSessionId))
					: previous?.suggestions;
				const status = mapToolStatus(update.status);
				if (isSuggestTool && extractedSuggestions && status === "completed") {
					this.pendingSuggestions.delete(thinkrailSessionId);
				}
				const toolCall = normalizeAcpToolCall({
					id: update.toolCallId,
					title,
					kind: update.kind ?? previous?.kind ?? "other",
					status,
					afterMessageId: previous?.afterMessageId ?? record.snapshot.messages.at(-1)?.id,
					...(toolName ? { toolName } : {}),
					...(extractedSuggestions ? { suggestions: extractedSuggestions } : {}),
				});
				if (!toolCall) break;
				const existing = record.snapshot.toolCalls.findIndex((tool) => tool.id === toolCall.id);
				if (existing < 0) record.snapshot.toolCalls.push(toolCall);
				else record.snapshot.toolCalls[existing] = toolCall;
				record.snapshot.toolCalls = record.snapshot.toolCalls.slice(-500);
				this.persist();
				this.emit({ type: "toolCall", sessionId: thinkrailSessionId, toolCall });
				break;
			}
			case "plan":
				record.snapshot.plan = normalizeAcpPlanEntries(update.entries);
				this.persist();
				this.emit({ type: "plan", sessionId: thinkrailSessionId, entries: record.snapshot.plan });
				break;
			case "plan_update":
				if (update.plan.type === "items") {
					record.snapshot.plan = normalizeAcpPlanEntries(update.plan.entries);
				} else if (update.plan.type === "markdown") {
					record.snapshot.plan = normalizeAcpPlanEntries([
						{
							content: update.plan.content,
							status: "in_progress",
							priority: "medium",
						},
					]);
				}
				this.persist();
				this.emit({ type: "plan", sessionId: thinkrailSessionId, entries: record.snapshot.plan });
				break;
			case "plan_removed":
				record.snapshot.plan = [];
				this.persist();
				this.emit({ type: "plan", sessionId: thinkrailSessionId, entries: [] });
				break;
			case "current_mode_update":
				if (!boundedString(update.currentModeId, ACP_MODE_ID_LIMIT)) break;
				record.snapshot.currentMode = update.currentModeId;
				this.persist();
				this.emit({ type: "mode", sessionId: thinkrailSessionId, mode: update.currentModeId });
				break;
			case "config_option_update":
				record.snapshot.configOptions = normalizeV1ConfigOptions(update.configOptions);
				this.persist();
				this.emitConfigOptions(record);
				break;
			case "available_commands_update":
				record.snapshot.availableCommands = normalizeAcpAvailableCommands(update.availableCommands);
				this.persist();
				this.emit({
					type: "availableCommands",
					sessionId: thinkrailSessionId,
					commands: record.snapshot.availableCommands,
				});
				break;
			case "usage_update": {
				const usage: AcpUsage = {
					used: update.used,
					size: update.size,
					...(update.cost
						? { cost: { amount: update.cost.amount, currency: update.cost.currency } }
						: {}),
				};
				record.snapshot.usage = usage;
				this.persist();
				this.emit({ type: "usage", sessionId: thinkrailSessionId, usage });
				break;
			}
			case "session_info_update": {
				const title = normalizeSessionTitle(update.title);
				if (title) {
					record.snapshot.summary.title = title;
					record.snapshot.summary.updatedAt = Date.now();
					this.persist();
					this.emit({ type: "title", sessionId: thinkrailSessionId, title });
				}
				break;
			}
			case "notice":
				this.addMessage(record, {
					id: randomUUID(),
					role: "notice",
					text: [update.title, update.description].filter(Boolean).join("\n"),
					createdAt: Date.now(),
				});
				break;
			case "user_message_chunk":
			case "compaction_update":
			case "compaction_summary_chunk":
			case "subagent_update":
				break;
			default:
				break;
		}
	}

	private handleV2Update(
		record: StoredAcpSession,
		live: LiveAcpSession,
		notification: unknown,
	): void {
		if (!isRecord(notification) || notification.sessionId !== live.agentSessionId) return;
		const update = isRecord(notification.update) ? notification.update : null;
		if (!update || typeof update.sessionUpdate !== "string") return;
		const thinkrailSessionId = record.snapshot.summary.id;
		switch (update.sessionUpdate) {
			case "agent_message_chunk":
				if (typeof update.messageId !== "string" || !isRecord(update.content)) break;
				if (update.content.type === "text" && typeof update.content.text === "string") {
					this.appendMessageDelta(record, live, "assistant", update.content.text, update.messageId);
				} else if (
					update.content.type === "image" &&
					typeof update.content.mimeType === "string" &&
					typeof update.content.data === "string"
				) {
					this.appendImage(
						record,
						live,
						"assistant",
						{ mimeType: update.content.mimeType, data: update.content.data },
						update.messageId,
					);
				}
				break;
			case "agent_message":
				if (typeof update.messageId === "string") {
					this.upsertV2Message(record, live, "assistant", update.messageId, update.content);
				}
				break;
			case "agent_thought_chunk":
				if (typeof update.messageId !== "string" || !isRecord(update.content)) break;
				if (update.content.type === "text" && typeof update.content.text === "string") {
					this.appendMessageDelta(record, live, "thought", update.content.text, update.messageId);
				} else if (
					update.content.type === "image" &&
					typeof update.content.mimeType === "string" &&
					typeof update.content.data === "string"
				) {
					this.appendImage(
						record,
						live,
						"thought",
						{ mimeType: update.content.mimeType, data: update.content.data },
						update.messageId,
					);
				}
				break;
			case "agent_thought":
				if (typeof update.messageId === "string") {
					this.upsertV2Message(record, live, "thought", update.messageId, update.content);
				}
				break;
			case "tool_call_update": {
				const existing = record.snapshot.toolCalls.find((tool) => tool.id === update.toolCallId);
				if (!existing) this.flushPendingMessages(record, live);
				const title =
					typeof update.title === "string" ? update.title : (existing?.title ?? "Agent tool");
				const toolName =
					typeof update.name === "string" && update.name.trim()
						? update.name.trim()
						: (existing?.toolName ??
							(isSuggestNextStepsToolName(title) ? "suggest_next_steps" : undefined));
				const isSuggestTool =
					isSuggestNextStepsToolName(toolName) || isSuggestNextStepsToolName(title);
				const extractedSuggestions = isSuggestTool
					? (extractAcpSuggestions(update.rawOutput) ??
						extractAcpSuggestions(update.content) ??
						extractAcpSuggestions(update.rawInput) ??
						existing?.suggestions ??
						this.pendingSuggestions.get(thinkrailSessionId))
					: existing?.suggestions;
				const status =
					typeof update.status === "string"
						? mapToolStatus(update.status)
						: (existing?.status ?? "pending");
				if (isSuggestTool && extractedSuggestions && status === "completed") {
					this.pendingSuggestions.delete(thinkrailSessionId);
				}
				const toolCall = normalizeAcpToolCall({
					id: update.toolCallId,
					title,
					kind: typeof update.kind === "string" ? update.kind : (existing?.kind ?? "other"),
					status,
					afterMessageId: existing?.afterMessageId ?? record.snapshot.messages.at(-1)?.id,
					...(toolName ? { toolName } : {}),
					...(extractedSuggestions ? { suggestions: extractedSuggestions } : {}),
				});
				if (!toolCall) break;
				const index = record.snapshot.toolCalls.findIndex((tool) => tool.id === toolCall.id);
				if (index < 0) record.snapshot.toolCalls.push(toolCall);
				else record.snapshot.toolCalls[index] = toolCall;
				record.snapshot.toolCalls = record.snapshot.toolCalls.slice(-500);
				this.persist();
				this.emit({ type: "toolCall", sessionId: thinkrailSessionId, toolCall });
				break;
			}
			case "plan_update": {
				const plan = isRecord(update.plan) ? update.plan : null;
				if (plan?.type === "items" && Array.isArray(plan.entries)) {
					record.snapshot.plan = normalizeAcpPlanEntries(plan.entries);
				} else if (plan?.type === "markdown" && typeof plan.content === "string") {
					record.snapshot.plan = normalizeAcpPlanEntries([
						{ content: plan.content, status: "in_progress", priority: "medium" },
					]);
				} else break;
				this.persist();
				this.emit({ type: "plan", sessionId: thinkrailSessionId, entries: record.snapshot.plan });
				break;
			}
			case "plan_removed":
				record.snapshot.plan = [];
				this.persist();
				this.emit({ type: "plan", sessionId: thinkrailSessionId, entries: [] });
				break;
			case "config_option_update": {
				const normalized = normalizeV2ConfigOptions(update.configOptions);
				live.booleanConfigOptionIds = new Set(normalized.booleanConfigOptionIds);
				const previousMode = record.snapshot.currentMode;
				this.applyConfigOptions(record, normalized.configOptions, ACP_V2);
				this.persist();
				this.emitConfigOptions(record);
				if (record.snapshot.currentMode && record.snapshot.currentMode !== previousMode) {
					this.emit({
						type: "mode",
						sessionId: thinkrailSessionId,
						mode: record.snapshot.currentMode,
					});
				}
				break;
			}
			case "available_commands_update":
				record.snapshot.availableCommands = normalizeV2AvailableCommands(update.availableCommands);
				this.persist();
				this.emit({
					type: "availableCommands",
					sessionId: thinkrailSessionId,
					commands: record.snapshot.availableCommands,
				});
				break;
			case "usage_update": {
				if (typeof update.used !== "number" || typeof update.size !== "number") break;
				const cost = isRecord(update.cost) ? update.cost : null;
				const usage: AcpUsage = {
					used: update.used,
					size: update.size,
					...(cost && typeof cost.amount === "number" && typeof cost.currency === "string"
						? { cost: { amount: cost.amount, currency: cost.currency } }
						: {}),
				};
				record.snapshot.usage = usage;
				this.persist();
				this.emit({ type: "usage", sessionId: thinkrailSessionId, usage });
				break;
			}
			case "session_info_update": {
				const title = typeof update.title === "string" ? normalizeSessionTitle(update.title) : null;
				if (title) {
					record.snapshot.summary.title = title;
					record.snapshot.summary.updatedAt = Date.now();
					this.persist();
					this.emit({ type: "title", sessionId: thinkrailSessionId, title });
				}
				break;
			}
			case "notice":
				if (typeof update.title !== "string") break;
				this.addMessage(record, {
					id: randomUUID(),
					role: "notice",
					text: [update.title, typeof update.description === "string" ? update.description : ""]
						.filter(Boolean)
						.join("\n"),
					createdAt: Date.now(),
				});
				break;
			case "state_update": {
				if (["running", "requires_action", "idle"].includes(String(update.state))) {
					live.v2StateUpdateReceived = true;
				}
				switch (update.state) {
					case "running":
						if (live.v2PromptTurn) live.v2PromptTurn.sawActivity = true;
						this.setState(record, "running");
						break;
					case "requires_action":
						if (live.v2PromptTurn) live.v2PromptTurn.sawActivity = true;
						this.setState(record, "needs-input");
						break;
					case "idle": {
						const turn = live.v2PromptTurn;
						if (turn?.sawActivity) {
							this.flushPendingMessages(record, live);
							const failed = update.stopReason === "error";
							if (failed) this.setState(record, "failed");
							if (failed) {
								this.emit({
									type: "error",
									sessionId: thinkrailSessionId,
									message: "The ACP agent could not complete this request.",
								});
							}
							turn.resolve();
						} else if (!turn) {
							this.setState(record, update.stopReason === "error" ? "failed" : "idle");
						}
						break;
					}
				}
				break;
			}
			case "user_message_chunk":
			case "user_message":
			case "terminal_update":
			case "terminal_output_chunk":
			case "tool_call_content_chunk":
			case "compaction_update":
			case "compaction_summary_chunk":
			case "subagent_update":
			case "session_message":
			case "session_message_chunk":
				break;
			default:
				break;
		}
	}

	private upsertV2Message(
		record: StoredAcpSession,
		live: LiveAcpSession,
		role: "assistant" | "thought",
		messageId: string,
		content: unknown,
	): void {
		if (!messageId || !boundedString(messageId, 110) || hasControlCharacter(messageId)) return;
		const id = `v2-${role}-${messageId}`;
		const existing =
			live.pendingMessages.get(id) ?? record.snapshot.messages.find((entry) => entry.id === id);
		if (content === undefined && !existing) return;
		const entry: AcpTranscriptEntry = existing
			? { ...existing, ...(existing.images ? { images: [...existing.images] } : {}) }
			: { id, role, text: "", createdAt: Date.now() };
		if (content !== undefined) {
			entry.text = "";
			const images: NonNullable<AcpTranscriptEntry["images"]> = [];
			entry.images = images;
			let entryLength = 0;
			for (const rawBlock of Array.isArray(content) ? content : []) {
				if (!isRecord(rawBlock)) continue;
				if (rawBlock.type === "text" && typeof rawBlock.text === "string") {
					const remaining = Math.min(
						ACP_ENTRY_CHAR_LIMIT - entry.text.length,
						ACP_TRANSCRIPT_CHAR_LIMIT - entryLength,
					);
					const text = rawBlock.text.slice(0, Math.max(0, remaining));
					entry.text += text;
					entryLength += text.length;
				} else if (
					rawBlock.type === "image" &&
					images.length < 8 &&
					typeof rawBlock.mimeType === "string" &&
					rawBlock.mimeType.startsWith("image/") &&
					typeof rawBlock.data === "string" &&
					rawBlock.data.length <= ACP_IMAGE_CHAR_LIMIT &&
					entryLength + rawBlock.data.length <= ACP_TRANSCRIPT_CHAR_LIMIT &&
					/^[-A-Za-z0-9+/]*={0,2}$/.test(rawBlock.data)
				) {
					images.push({ mimeType: rawBlock.mimeType, data: rawBlock.data });
					entryLength += rawBlock.data.length;
				}
			}
		}
		live.pendingMessages.delete(id);
		this.addMessage(record, entry);
	}

	private appendMessageDelta(
		record: StoredAcpSession,
		live: LiveAcpSession,
		role: "assistant" | "thought",
		text: string,
		messageId?: string,
	): void {
		if (messageId && (!boundedString(messageId, 110) || hasControlCharacter(messageId))) return;
		const key = messageId ? `v2-${role}-${messageId}` : role;
		if (!live.pendingMessages.has(key) && live.pendingMessages.size >= ACP_PENDING_MESSAGE_LIMIT) {
			this.flushPendingMessages(record, live);
		}
		const existing = messageId
			? record.snapshot.messages.find((entry) => entry.id === key)
			: undefined;
		const current =
			live.pendingMessages.get(key) ??
			(existing
				? { ...existing, ...(existing.images ? { images: [...existing.images] } : {}) }
				: ({
						id: messageId ? key : randomUUID(),
						role,
						text: "",
						createdAt: Date.now(),
					} satisfies AcpTranscriptEntry));
		const remaining = Math.max(
			0,
			Math.min(
				ACP_ENTRY_CHAR_LIMIT - current.text.length,
				ACP_TRANSCRIPT_CHAR_LIMIT - transcriptEntryTextLength(current),
			),
		);
		const delta = text.slice(0, remaining);
		if (!delta) return;
		current.text += delta;
		live.pendingMessages.set(key, current);
		record.snapshot.summary.updatedAt = Date.now();
		this.emit({ type: "messageDelta", sessionId: record.snapshot.summary.id, role, delta });
	}

	private appendImage(
		record: StoredAcpSession,
		live: LiveAcpSession,
		role: "assistant" | "thought",
		image: { mimeType: string; data: string },
		messageId?: string,
	): void {
		if (
			!image.mimeType.startsWith("image/") ||
			image.data.length > ACP_IMAGE_CHAR_LIMIT ||
			!/^[-A-Za-z0-9+/]*={0,2}$/.test(image.data)
		) {
			return;
		}
		if (messageId && (!boundedString(messageId, 110) || hasControlCharacter(messageId))) return;
		const key = messageId ? `v2-${role}-${messageId}` : role;
		if (!live.pendingMessages.has(key) && live.pendingMessages.size >= ACP_PENDING_MESSAGE_LIMIT) {
			this.flushPendingMessages(record, live);
		}
		const existing = messageId
			? record.snapshot.messages.find((entry) => entry.id === key)
			: undefined;
		const current =
			live.pendingMessages.get(key) ??
			(existing
				? { ...existing, ...(existing.images ? { images: [...existing.images] } : {}) }
				: ({
						id: messageId ? key : randomUUID(),
						role,
						text: "",
						createdAt: Date.now(),
					} satisfies AcpTranscriptEntry));
		if (
			(current.images?.length ?? 0) >= 8 ||
			transcriptEntryTextLength(current) + image.data.length > ACP_TRANSCRIPT_CHAR_LIMIT
		) {
			return;
		}
		current.images = [...(current.images ?? []), { mimeType: image.mimeType, data: image.data }];
		live.pendingMessages.set(key, current);
		this.emit({
			type: "image",
			sessionId: record.snapshot.summary.id,
			role,
			image: { mimeType: image.mimeType, data: image.data },
		});
	}

	private flushPendingMessages(record: StoredAcpSession, live: LiveAcpSession): void {
		for (const entry of live.pendingMessages.values()) {
			if (entry.text || entry.images?.length) this.addMessage(record, entry);
		}
		live.pendingMessages.clear();
	}

	private async answerElicitation(
		record: StoredAcpSession,
		live: LiveAcpSession,
		params: unknown,
		signal: AbortSignal,
	): Promise<
		| { action: "accept"; content: Record<string, AcpInteractionValue> }
		| { action: "cancel" }
		| { action: "decline" }
	> {
		const raw = isRecord(params) ? params : {};
		if (raw.mode !== "form") return { action: "cancel" };
		if (
			typeof raw.sessionId === "string" &&
			raw.sessionId.length > 0 &&
			raw.sessionId !== live.agentSessionId
		) {
			return { action: "cancel" };
		}
		const message = clampInteractionText(raw.message, ACP_INTERACTION_TITLE_LIMIT);
		if (!message) return { action: "cancel" };
		const fields = normalizeElicitationFields(raw.requestedSchema);
		const interaction: AcpInteractionRequest = {
			requestId: randomUUID(),
			kind: "form",
			title: message,
			fields,
			...(typeof raw.toolCallId === "string" && raw.toolCallId
				? { toolCallId: clampInteractionText(raw.toolCallId, ACP_INTERACTION_ID_LIMIT) }
				: {}),
		};
		const outcome = await this.waitForInteraction(record, live, interaction, [signal]);
		if (outcome.action !== "submit") return { action: "cancel" };
		const content: Record<string, AcpInteractionValue> = {};
		for (const field of fields) {
			const value = outcome.values?.[field.name];
			if (value !== undefined) content[field.name] = value;
		}
		return { action: "accept", content };
	}

	private normalizeInteractionReply(
		request: AcpInteractionRequest,
		rawValues: unknown,
	): Record<string, AcpInteractionValue> {
		if (!isRecord(rawValues)) throw new Error("Enter a response before submitting.");
		const readValue = (name: string): unknown => rawValues[name];
		if (request.kind === "select") {
			const value = readValue("value");
			if (typeof value !== "string" || !request.options.includes(value)) {
				throw new Error("Choose one of the available options.");
			}
			return { value };
		}
		if (request.kind === "confirm") {
			const value = readValue("value");
			if (typeof value !== "boolean") throw new Error("Confirm or cancel this action.");
			return { value };
		}
		if (request.kind === "input" || request.kind === "editor") {
			const value = readValue("value");
			if (typeof value !== "string" || value.length > ACP_INTERACTION_VALUE_LIMIT) {
				throw new Error("The entered response is invalid.");
			}
			return { value };
		}
		const normalized: Record<string, AcpInteractionValue> = {};
		for (const field of request.fields) {
			const value = readValue(field.name);
			if (value === undefined || value === null) {
				if (field.required) throw new Error(`Fill in ${field.label || field.name}.`);
				continue;
			}
			switch (field.type) {
				case "text": {
					if (typeof value !== "string" || value.length > ACP_INTERACTION_VALUE_LIMIT) {
						throw new Error("The entered response is invalid.");
					}
					normalized[field.name] = value;
					break;
				}
				case "number":
				case "integer": {
					if (typeof value !== "number" || !Number.isFinite(value)) {
						throw new Error("Enter a valid number.");
					}
					if (field.type === "integer" && !Number.isInteger(value)) {
						throw new Error("Enter a whole number.");
					}
					if (field.minimum !== undefined && value < field.minimum) {
						throw new Error("The number is out of range.");
					}
					if (field.maximum !== undefined && value > field.maximum) {
						throw new Error("The number is out of range.");
					}
					normalized[field.name] = value;
					break;
				}
				case "boolean": {
					if (typeof value !== "boolean") throw new Error("Choose yes or no.");
					normalized[field.name] = value;
					break;
				}
				case "select": {
					if (value === "" && !field.required) continue;
					if (
						typeof value !== "string" ||
						!field.options.some((option) => option.value === value)
					) {
						throw new Error("Choose one of the available options.");
					}
					normalized[field.name] = value;
					break;
				}
				case "multiselect": {
					if (
						!Array.isArray(value) ||
						value.some(
							(entry) =>
								typeof entry !== "string" ||
								!field.options.some((option) => option.value === entry),
						)
					) {
						throw new Error("Choose only the available options.");
					}
					normalized[field.name] = [...new Set(value)];
					break;
				}
			}
		}
		return normalized;
	}

	private async waitForInteraction(
		record: StoredAcpSession,
		live: LiveAcpSession,
		request: AcpInteractionRequest,
		signals: AbortSignal[],
	): Promise<InteractionOutcome> {
		if (live.pendingInteraction) return { action: "cancel" };
		if (signals.some((signal) => signal.aborted)) return { action: "cancel" };
		return new Promise((resolvePromise) => {
			const resolve = (outcome: InteractionOutcome) => resolvePromise(outcome);
			const timer = setTimeout(() => {
				this.resolveInteraction(live, { action: "cancel" });
			}, ACP_INTERACTION_TIMEOUT_MS);
			const abortEntries: PendingInteraction["abortEntries"] = [];
			live.pendingInteraction = {
				sessionId: record.snapshot.summary.id,
				request,
				resolve,
				timer,
				abortEntries,
			};
			record.snapshot.interaction = request;
			try {
				this.setState(record, "needs-input");
			} catch {
				record.snapshot.summary.state = "needs-input";
				this.publishState(record);
				log.warn("ACP interaction state could not be persisted");
			}
			this.emit({
				type: "interaction",
				sessionId: record.snapshot.summary.id,
				interaction: request,
			});
			for (const signal of signals) {
				const listener = () => this.resolveInteraction(live, { action: "cancel" });
				abortEntries.push({ signal, listener });
				signal.addEventListener("abort", listener, { once: true });
				if (signal.aborted) listener();
			}
		});
	}

	private async waitForPermission(
		record: StoredAcpSession,
		live: LiveAcpSession,
		request: PendingPermissionInput,
		signal: AbortSignal,
	): Promise<{ outcome: PermissionOutcome }> {
		if (live.pendingPermission) return { outcome: { outcome: "cancelled" } };
		return new Promise((resolvePromise) => {
			const timer = setTimeout(() => {
				this.resolvePermission(live, { outcome: "cancelled" });
			}, ACP_PERMISSION_TIMEOUT_MS);
			const abortListener = () => this.resolvePermission(live, { outcome: "cancelled" });
			live.pendingPermission = {
				...request,
				sessionId: record.snapshot.summary.id,
				resolve: (outcome) => resolvePromise({ outcome }),
				timer,
				abortSignal: signal,
				abortListener,
			};
			const permission: AcpPermissionRequest = {
				requestId: request.requestId,
				toolCallId: request.toolCallId,
				title: request.title,
				options: request.options,
			};
			record.snapshot.permission = permission;
			try {
				this.setState(record, "needs-input");
			} catch {
				record.snapshot.summary.state = "needs-input";
				this.publishState(record);
				log.warn("ACP permission state could not be persisted");
			}
			this.emit({ type: "permission", sessionId: record.snapshot.summary.id, permission });
			signal.addEventListener("abort", abortListener, { once: true });
			if (signal.aborted) abortListener();
		});
	}

	private async requestLocalPermission(
		record: StoredAcpSession,
		live: LiveAcpSession,
		title: string,
	): Promise<boolean> {
		const options: AcpPermissionOption[] = [
			{ optionId: "allow-once", name: "Allow once", kind: "allow_once" },
			{ optionId: "reject-once", name: "Deny", kind: "reject_once" },
		];
		const result = await this.waitForPermission(
			record,
			live,
			{
				requestId: randomUUID(),
				toolCallId: `thinkrail-${randomUUID()}`,
				title,
				options,
			},
			live.connection.connection.signal,
		);
		return permissionIsGranted(result.outcome, options);
	}

	private restoreLiveState(record: StoredAcpSession, live: LiveAcpSession): void {
		if (live.closing || live.pendingPermission || live.pendingInteraction) return;
		if (live.connection.version === ACP_V1) {
			this.setState(record, live.promptRunning ? "running" : "idle");
		} else if (!live.promptRunning) {
			this.setState(record, "idle");
		}
	}

	private resolvePermission(live: LiveAcpSession, outcome: PermissionOutcome): void {
		const pending = live.pendingPermission;
		if (!pending) return;
		clearTimeout(pending.timer);
		if (pending.abortSignal && pending.abortListener) {
			pending.abortSignal.removeEventListener("abort", pending.abortListener);
		}
		live.pendingPermission = null;
		const record = this.records.get(pending.sessionId);
		if (record) {
			record.snapshot.permission = null;
			try {
				this.persist();
				this.emit({ type: "permission", sessionId: record.snapshot.summary.id, permission: null });
				this.restoreLiveState(record, live);
			} catch {
				log.warn("ACP permission state could not be persisted");
			}
		}
		pending.resolve(outcome);
	}

	private resolveInteraction(live: LiveAcpSession, outcome: InteractionOutcome): void {
		const pending = live.pendingInteraction;
		if (!pending) return;
		clearTimeout(pending.timer);
		for (const entry of pending.abortEntries) {
			entry.signal.removeEventListener("abort", entry.listener);
		}
		live.pendingInteraction = null;
		const record = this.records.get(pending.sessionId);
		if (record) {
			record.snapshot.interaction = null;
			try {
				this.persist();
				this.emit({
					type: "interaction",
					sessionId: record.snapshot.summary.id,
					interaction: null,
				});
				this.restoreLiveState(record, live);
			} catch {
				log.warn("ACP interaction state could not be persisted");
			}
		}
		pending.resolve(outcome);
	}

	private assertAgentSession(live: LiveAcpSession, agentSessionId: string): void {
		if (agentSessionId !== live.agentSessionId)
			throw new Error("ACP session id does not match this connection.");
	}

	private async createTerminal(
		record: StoredAcpSession,
		live: LiveAcpSession,
		params: {
			sessionId: string;
			command: string;
			args?: string[];
			env?: Array<{ name: string; value: string }>;
			cwd?: string | null;
			outputByteLimit?: number | null;
		},
	): Promise<{ terminalId: string }> {
		this.assertAgentSession(live, params.sessionId);
		if (live.terminals.size >= ACP_TERMINAL_COUNT_LIMIT)
			throw new Error("Too many ACP terminals are active.");
		if (
			typeof params.command !== "string" ||
			params.command.length === 0 ||
			params.command.includes("\0")
		)
			throw new Error("ACP terminal command is invalid.");
		const args = normalizeAcpArguments(params.args ?? []);
		if (
			params.command.length > 4096 ||
			!args ||
			Buffer.byteLength(params.command, "utf8") +
				args.reduce((total, arg) => total + Buffer.byteLength(arg, "utf8"), 0) >
				32_768
		) {
			throw new Error("ACP terminal command arguments are invalid.");
		}
		const environment = normalizeAcpEnvironment(params.env ?? []);
		if (!environment) throw new Error("ACP terminal environment is invalid.");
		const root = this.options.resolveWorkspaceCwd(record.snapshot.summary.workspaceId);
		const cwd = params.cwd
			? await resolveAcpWorktreePath(root, params.cwd, true)
			: await fs.realpath(root);
		const command = JSON.stringify([params.command, ...args]);
		const cwdDescription = JSON.stringify(relative(root, cwd) || ".");
		const environmentEntries = Object.entries(environment);
		const environmentDescription = environmentEntries.length
			? `\nEnvironment overrides: ${JSON.stringify(environmentEntries)}`
			: "";
		const allowed = await this.requestLocalPermission(
			record,
			live,
			`Allow ${record.snapshot.summary.clientName} to run ${command} in ${cwdDescription}?${environmentDescription}`,
		);
		if (!allowed) throw new Error("The user denied this ACP command.");
		const approvedCwd = params.cwd
			? await resolveAcpWorktreePath(root, params.cwd, true)
			: await fs.realpath(root);
		if (approvedCwd !== cwd) {
			throw new Error("ACP terminal working directory changed while permission was pending.");
		}
		const env = Object.assign(Object.create(null), process.env) as NodeJS.ProcessEnv;
		for (const [name, value] of environmentEntries) {
			Object.defineProperty(env, name, {
				value,
				enumerable: true,
				configurable: true,
				writable: true,
			});
		}
		const child = spawn(params.command, args, {
			cwd,
			env,
			shell: false,
			windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		const outputByteLimit = Math.min(
			ACP_TERMINAL_OUTPUT_LIMIT,
			Math.max(1024, params.outputByteLimit ?? ACP_TERMINAL_OUTPUT_LIMIT),
		);
		const terminal: TerminalProcess = {
			child,
			output: "",
			truncated: false,
			outputByteLimit,
			exitStatus: null,
			exited: new Promise((resolvePromise) => {
				child.once("close", (exitCode, signal) => {
					terminal.exitStatus = { exitCode, signal };
					resolvePromise();
				});
			}),
		};
		const stdoutDecoder = new StringDecoder("utf8");
		const stderrDecoder = new StringDecoder("utf8");
		const capture = (text: string) => {
			const next = appendBounded(terminal.output, text, terminal.outputByteLimit);
			terminal.output = next.text;
			terminal.truncated ||= next.truncated;
		};
		child.stdout.on("data", (chunk: Buffer) => capture(stdoutDecoder.write(chunk)));
		child.stderr.on("data", (chunk: Buffer) => capture(stderrDecoder.write(chunk)));
		child.once("close", () => {
			capture(stdoutDecoder.end());
			capture(stderrDecoder.end());
		});
		const terminalId = randomUUID();
		live.terminals.set(terminalId, terminal);
		return { terminalId };
	}

	private getTerminal(
		live: LiveAcpSession,
		sessionId: string,
		terminalId: string,
	): TerminalProcess {
		this.assertAgentSession(live, sessionId);
		const terminal = live.terminals.get(terminalId);
		if (!terminal) throw new Error("ACP terminal is no longer available.");
		return terminal;
	}

	private terminalOutput(
		live: LiveAcpSession,
		sessionId: string,
		terminalId: string,
	): {
		output: string;
		truncated: boolean;
		exitStatus?: { exitCode: number | null; signal: string | null };
	} {
		const terminal = this.getTerminal(live, sessionId, terminalId);
		return {
			output: terminal.output,
			truncated: terminal.truncated,
			...(terminal.exitStatus ? { exitStatus: terminal.exitStatus } : {}),
		};
	}

	private async waitForTerminal(
		live: LiveAcpSession,
		sessionId: string,
		terminalId: string,
	): Promise<{ exitCode?: number | null; signal?: string | null }> {
		const terminal = this.getTerminal(live, sessionId, terminalId);
		await terminal.exited;
		const exitStatus = terminal.exitStatus;
		if (!exitStatus) return {};
		return {
			exitCode: exitStatus.exitCode,
			signal: exitStatus.signal,
		};
	}

	private async killTerminal(
		live: LiveAcpSession,
		sessionId: string,
		terminalId: string,
	): Promise<Record<string, never>> {
		await this.terminateTerminal(this.getTerminal(live, sessionId, terminalId));
		return {};
	}

	private async releaseTerminal(
		live: LiveAcpSession,
		sessionId: string,
		terminalId: string,
	): Promise<Record<string, never>> {
		const terminal = this.getTerminal(live, sessionId, terminalId);
		await this.terminateTerminal(terminal);
		live.terminals.delete(terminalId);
		return {};
	}

	private async terminateTerminal(terminal: TerminalProcess): Promise<void> {
		await terminateChildProcess(terminal.child, terminal.exited);
	}

	private async handleConnectionClosed(
		sessionId: string,
		record: StoredAcpSession,
		live: LiveAcpSession,
	): Promise<void> {
		if (live.closing || this.live.get(sessionId) !== live) return;
		this.live.delete(sessionId);
		this.resolveV2PromptTurn(live);
		live.promptRunning = false;
		this.flushPendingMessages(record, live);
		if (live.pendingPermission) this.resolvePermission(live, { outcome: "cancelled" });
		if (live.pendingInteraction) this.resolveInteraction(live, { action: "cancel" });
		await Promise.all(
			[...live.terminals.values()].map((terminal) => this.terminateTerminal(terminal)),
		);
		live.terminals.clear();
		record.snapshot.summary.state = "interrupted";
		record.snapshot.summary.updatedAt = Date.now();
		this.persist();
		this.publishState(record);
	}

	private async closeLive(sessionId: string, live: LiveAcpSession): Promise<void> {
		live.closing = true;
		this.resolveV2PromptTurn(live);
		live.promptRunning = false;
		if (live.pendingPermission) this.resolvePermission(live, { outcome: "cancelled" });
		if (live.pendingInteraction) this.resolveInteraction(live, { action: "cancel" });
		await Promise.all(
			[...live.terminals.values()].map((terminal) => this.terminateTerminal(terminal)),
		);
		live.terminals.clear();
		this.live.delete(sessionId);
		await this.closeChild(live.connection);
	}

	private resolveV2PromptTurn(live: LiveAcpSession): void {
		const turn = live.v2PromptTurn;
		if (!turn) return;
		live.v2PromptTurn = null;
		turn.resolve();
	}

	private closeChild(connection: WireConnection): Promise<void> {
		const closing = this.closingConnections.get(connection);
		if (closing) return closing;
		const pending = this.terminateConnection(connection);
		this.closingConnections.set(connection, pending);
		return pending;
	}

	private async terminateConnection(connection: WireConnection): Promise<void> {
		const child = connection.child;
		const closed = once(child, "close").then(() => undefined);
		try {
			connection.connection.close();
		} catch {}
		try {
			child.stdin.end();
		} catch {}
		child.stdout.destroy();
		child.stderr.destroy();
		await terminateChildProcess(child, closed);
	}
}
