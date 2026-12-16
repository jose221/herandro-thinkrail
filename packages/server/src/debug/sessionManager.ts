import { randomUUID } from "node:crypto";
import type {
	DebugAdapterAvailability,
	DebugBreakpoint,
	DebugConfiguration,
	DebugEvent,
	DebugOutputEntry,
	DebugScope,
	DebugSessionMode,
	DebugSessionSnapshot,
	DebugStackFrame,
	DebugVariable,
} from "@thinkrail/contracts";
import { loadWorkspaces } from "../persistence";
import {
	AUTO_CONFIG_ID,
	LEGACY_CURRENT_FILE_CONFIG_ID,
	resolveAutoDebugConfig,
} from "./autoDetect";
import {
	createWorkspaceDebugConfig,
	DEBUG_CONFIG_REL_PATH,
	type DebugConfigInput,
	deleteWorkspaceDebugConfig,
	detectDebugAdapters,
	loadWorkspaceDebugConfigs,
	resolveCurrentFileConfig,
	saveWorkspaceDebugConfigs,
	updateWorkspaceDebugConfig,
	workspaceAllDebugConfigs,
} from "./configs";
import { DapDebugDriver } from "./dapClient";
import { DbgpDebugDriver } from "./dbgpDriver";
import { InspectorDebugDriver } from "./inspectorDriver";
import { RunProcessDriver, type RunProcessSpawn } from "./runDriver";
import type {
	DebugDriver,
	DebugEnvironmentInfo,
	DebugEvaluateResult,
	DebugSandboxContext,
} from "./types";

const MAX_OUTPUT_ENTRIES = 1_000;
const MAX_RETAINED_SESSIONS = 8;

interface ActiveSession {
	snapshot: DebugSessionSnapshot;
	config: DebugConfiguration;
	driver: DebugDriver;
	output: DebugOutputEntry[];
}

type DebugPublisher = (event: DebugEvent) => void;

let publishEvent: DebugPublisher | null = null;
const sessionsByWorkspace = new Map<string, Map<string, ActiveSession>>();
const breakpointsByWorkspace = new Map<string, DebugBreakpoint[]>();
const lastLaunchByWorkspace = new Map<
	string,
	{ mode: DebugSessionMode; configId?: string; currentFile?: string; all?: boolean }
>();

export function setDebugPublisher(publisher: DebugPublisher | null): void {
	publishEvent = publisher;
}

function emit(event: DebugEvent): void {
	publishEvent?.(event);
}

function workspaceRoot(workspaceId: string): string {
	const ws = loadWorkspaces().find((candidate) => candidate.id === workspaceId);
	if (!ws) throw new Error(`Unknown workspace: ${workspaceId}`);
	return ws.worktreePath;
}

function isLiveSession(session: ActiveSession): boolean {
	const st = session.snapshot.status;
	return st === "starting" || st === "running" || st === "paused";
}

function getWorkspaceSessionMap(workspaceId: string): Map<string, ActiveSession> {
	let map = sessionsByWorkspace.get(workspaceId);
	if (!map) {
		map = new Map();
		sessionsByWorkspace.set(workspaceId, map);
	}
	return map;
}

function pickSession(workspaceId: string, sessionId?: string): ActiveSession | null {
	const map = sessionsByWorkspace.get(workspaceId);
	if (!map || map.size === 0) return null;
	if (sessionId) {
		return map.get(sessionId) ?? null;
	}
	const all = [...map.values()];
	const paused = all.filter((s) => s.snapshot.status === "paused");
	if (paused.length > 0) return paused[paused.length - 1] ?? null;
	const live = all.filter(isLiveSession);
	if (live.length > 0) return live[live.length - 1] ?? null;
	return all[all.length - 1] ?? null;
}

function pruneStoppedSessions(map: Map<string, ActiveSession>): void {
	if (map.size <= MAX_RETAINED_SESSIONS) return;
	for (const [id, session] of map) {
		if (map.size <= MAX_RETAINED_SESSIONS) break;
		if (!isLiveSession(session)) {
			map.delete(id);
		}
	}
}

function normalizeBreakpoints(raw: readonly DebugBreakpoint[]): DebugBreakpoint[] {
	const seen = new Set<string>();
	const result: DebugBreakpoint[] = [];
	for (const bp of raw) {
		const path = bp.path.trim().replaceAll("\\", "/");
		if (!path || !Number.isInteger(bp.line) || bp.line < 1) continue;
		const key = `${path}:${bp.line}`;
		if (seen.has(key)) continue;
		seen.add(key);
		result.push({
			id: bp.id || `${path}:${bp.line}`,
			path,
			line: bp.line,
			enabled: bp.enabled !== false,
			...(bp.condition?.trim() ? { condition: bp.condition.trim() } : {}),
			...(bp.logMessage?.trim() ? { logMessage: bp.logMessage.trim() } : {}),
			...(bp.verified !== undefined ? { verified: bp.verified } : {}),
			...(bp.message ? { message: bp.message } : {}),
		});
	}
	return result;
}

export function listDebugBreakpoints(workspaceId: string): DebugBreakpoint[] {
	return breakpointsByWorkspace.get(workspaceId) ?? [];
}

export async function setDebugBreakpoints(
	workspaceId: string,
	breakpoints: readonly DebugBreakpoint[],
): Promise<DebugBreakpoint[]> {
	const normalized = normalizeBreakpoints(breakpoints);
	breakpointsByWorkspace.set(workspaceId, normalized);
	const map = sessionsByWorkspace.get(workspaceId);
	const liveDebugSessions = map
		? [...map.values()].filter((s) => s.snapshot.mode === "debug" && isLiveSession(s))
		: [];
	if (liveDebugSessions.length > 0) {
		const results = await Promise.all(
			liveDebugSessions.map((session) =>
				session.driver.setBreakpoints(normalized).catch(() => normalized),
			),
		);
		const verified = results[0] ?? normalized;
		breakpointsByWorkspace.set(workspaceId, verified);
		return verified;
	}
	const primary = pickSession(workspaceId);
	emit({
		workspaceId,
		sessionId: primary?.snapshot.sessionId ?? "",
		kind: "breakpoints",
		breakpoints: normalized,
	});
	return normalized;
}

export type DebugEnvironmentResolver = (workspaceId: string) => DebugEnvironmentInfo | null;

let resolveDebugEnvironment: DebugEnvironmentResolver = () => null;

/** Host seam: report whether a workspace's Run & Debug executes in the host or a sandbox. */
export function setDebugEnvironmentResolver(fn: DebugEnvironmentResolver | null): void {
	resolveDebugEnvironment = fn ?? (() => null);
}

function debugEnvironmentFor(workspaceId: string): DebugEnvironmentInfo {
	const resolved = resolveDebugEnvironment(workspaceId);
	if (resolved) return resolved;
	if (resolveRunSpawn(workspaceId)) {
		return {
			kind: "sandbox",
			runSupported: true,
			debugSupported: false,
			note: "Run targets execute inside the workspace sandbox; debug mode needs a running sandbox environment and DAP/Inspector support.",
		};
	}
	return {
		kind: "host",
		runSupported: true,
		debugSupported: true,
		note: "Run targets and debuggers execute on the host; runtimes are detected from the host PATH.",
	};
}

export function listDebugState(
	workspaceId: string,
	currentFile?: string,
): {
	configs: DebugConfiguration[];
	configPath: string;
	adapters: DebugAdapterAvailability[];
	environment: DebugEnvironmentInfo;
	activeSession: DebugSessionSnapshot | null;
	sessions: DebugSessionSnapshot[];
	breakpoints: DebugBreakpoint[];
	output: DebugOutputEntry[];
	outputBySession: Record<string, DebugOutputEntry[]>;
	resolvedAuto: DebugConfiguration | null;
} {
	const root = workspaceRoot(workspaceId);
	const configs = loadWorkspaceDebugConfigs(workspaceId);
	const map = sessionsByWorkspace.get(workspaceId);
	const allSessions = map ? [...map.values()] : [];
	const primary = pickSession(workspaceId);
	const outputBySession: Record<string, DebugOutputEntry[]> = {};
	for (const session of allSessions) {
		outputBySession[session.snapshot.sessionId] = session.output;
	}
	return {
		configs,
		configPath: DEBUG_CONFIG_REL_PATH,
		adapters: detectDebugAdapters(root),
		environment: debugEnvironmentFor(workspaceId),
		activeSession: primary?.snapshot ?? null,
		sessions: allSessions.map((s) => s.snapshot),
		breakpoints: listDebugBreakpoints(workspaceId),
		output: primary?.output ?? [],
		outputBySession,
		resolvedAuto: resolveAutoDebugConfig(root, currentFile, "run"),
	};
}

export function resolveWorkspaceAutoDebug(
	workspaceId: string,
	currentFile?: string,
	mode: DebugSessionMode = "run",
): { config: DebugConfiguration | null } {
	const root = workspaceRoot(workspaceId);
	return { config: resolveAutoDebugConfig(root, currentFile, mode) };
}

function publishConfigs(workspaceId: string, configs: DebugConfiguration[]): void {
	emit({
		workspaceId,
		sessionId: pickSession(workspaceId)?.snapshot.sessionId ?? "",
		kind: "configs",
		configs,
		configPath: DEBUG_CONFIG_REL_PATH,
	});
}

export function saveDebugConfigs(
	workspaceId: string,
	configs: readonly DebugConfiguration[],
): { configs: DebugConfiguration[]; configPath: string } {
	const saved = saveWorkspaceDebugConfigs(workspaceId, configs);
	publishConfigs(workspaceId, saved);
	return { configs: saved, configPath: DEBUG_CONFIG_REL_PATH };
}

export function createDebugConfig(
	workspaceId: string,
	input: DebugConfigInput,
): {
	config: DebugConfiguration;
	configs: DebugConfiguration[];
	configPath: string;
} {
	const { config } = createWorkspaceDebugConfig(workspaceId, input);
	const configs = loadWorkspaceDebugConfigs(workspaceId);
	publishConfigs(workspaceId, configs);
	return { config, configs, configPath: DEBUG_CONFIG_REL_PATH };
}

export function updateDebugConfig(
	workspaceId: string,
	configId: string,
	patch: Partial<DebugConfigInput>,
): {
	config: DebugConfiguration;
	configs: DebugConfiguration[];
	configPath: string;
} {
	const { config } = updateWorkspaceDebugConfig(workspaceId, configId, patch);
	const configs = loadWorkspaceDebugConfigs(workspaceId);
	publishConfigs(workspaceId, configs);
	return { config, configs, configPath: DEBUG_CONFIG_REL_PATH };
}

export function deleteDebugConfig(
	workspaceId: string,
	configId: string,
): {
	deleted: DebugConfiguration;
	configs: DebugConfiguration[];
	configPath: string;
} {
	const { deleted } = deleteWorkspaceDebugConfig(workspaceId, configId);
	const configs = loadWorkspaceDebugConfigs(workspaceId);
	publishConfigs(workspaceId, configs);
	return { deleted, configs, configPath: DEBUG_CONFIG_REL_PATH };
}

function selectConfig(
	workspaceId: string,
	configId: string | undefined,
	currentFile: string | undefined,
	mode: DebugSessionMode,
): DebugConfiguration {
	const root = workspaceRoot(workspaceId);
	const configs = loadWorkspaceDebugConfigs(workspaceId);
	if (configId && configId !== AUTO_CONFIG_ID && configId !== LEGACY_CURRENT_FILE_CONFIG_ID) {
		const match = configs.find((candidate) => candidate.id === configId);
		if (!match) throw new Error(`Unknown debug configuration: ${configId}`);
		return match;
	}
	const autoResolved = resolveAutoDebugConfig(root, currentFile, mode);
	if (autoResolved) return autoResolved;
	if (currentFile) {
		return resolveCurrentFileConfig(currentFile);
	}
	if (configs[0]) return configs[0];
	throw new Error("No debug configuration selected and no runnable target detected.");
}

export type RunSpawnResolver = (workspaceId: string) => RunProcessSpawn | null;

let resolveRunSpawn: RunSpawnResolver = () => null;

/** Host seam: return a sandbox-backed spawn for a workspace, or null for the host. */
export function setRunSpawnResolver(fn: RunSpawnResolver | null): void {
	resolveRunSpawn = fn ?? (() => null);
}

export type DebugSandboxResolver = (workspaceId: string) => DebugSandboxContext | null;

let resolveDebugSandbox: DebugSandboxResolver = () => null;

/** Host seam: return the sandbox a workspace's debugger executes in, or null for the host. */
export function setDebugSandboxResolver(fn: DebugSandboxResolver | null): void {
	resolveDebugSandbox = fn ?? (() => null);
}

export type DebugPrepareResolver = (
	workspaceId: string,
	mode: DebugSessionMode,
) => Promise<void> | void;

let prepareDebugEnvironment: DebugPrepareResolver = () => undefined;

/** Host seam: ensure the sandbox environment is running before a debug launch. */
export function setDebugPrepareResolver(fn: DebugPrepareResolver | null): void {
	prepareDebugEnvironment = fn ?? (() => undefined);
}

function createDriver(
	workspaceId: string,
	worktreeRoot: string,
	config: DebugConfiguration,
	mode: DebugSessionMode,
	callbacks: ConstructorParameters<typeof DapDebugDriver>[2],
): DebugDriver {
	const runSpawn = resolveRunSpawn(workspaceId);
	const debugSandbox = resolveDebugSandbox(workspaceId);
	if (
		mode === "run" ||
		config.type === "shell" ||
		(config.command && !config.program && !config.adapterCommand && config.request !== "attach")
	) {
		return new RunProcessDriver(worktreeRoot, config, callbacks, runSpawn ?? undefined);
	}
	if (mode === "debug" && debugSandbox) {
		if (config.type === "php" && !config.adapterCommand) {
			throw new Error(
				"PHP DBGp debugging inside a sandbox is not available yet; use an adapterCommand or turn the sandbox off.",
			);
		}
		if (
			(config.type === "node" || config.type === "bun" || config.type === "typescript") &&
			!config.adapterCommand
		) {
			return new InspectorDebugDriver(worktreeRoot, config, callbacks, debugSandbox);
		}
		return new DapDebugDriver(worktreeRoot, config, callbacks, undefined, debugSandbox);
	}
	if (mode === "debug" && runSpawn) {
		throw new Error(
			"Debugging inside a sandbox is not available yet; use Run or turn the sandbox off.",
		);
	}
	if (config.type === "php" && !config.adapterCommand) {
		return new DbgpDebugDriver(worktreeRoot, config, callbacks);
	}
	if (
		(config.type === "node" || config.type === "bun" || config.type === "typescript") &&
		!config.adapterCommand
	) {
		return new InspectorDebugDriver(worktreeRoot, config, callbacks);
	}
	return new DapDebugDriver(worktreeRoot, config, callbacks);
}

async function stopSingleSession(workspaceId: string, session: ActiveSession): Promise<void> {
	await session.driver.stop();
	if (session.snapshot.status !== "stopped" && session.snapshot.status !== "error") {
		const { pausedFrame: _pf, reason: _r, ...rest } = session.snapshot;
		session.snapshot = { ...rest, status: "stopped", stoppedAt: Date.now() };
		emit({
			workspaceId,
			sessionId: session.snapshot.sessionId,
			kind: "terminated",
			snapshot: session.snapshot,
		});
	}
}

async function launchSingleConfig(
	workspaceId: string,
	root: string,
	config: DebugConfiguration,
	mode: DebugSessionMode,
): Promise<DebugSessionSnapshot> {
	const map = getWorkspaceSessionMap(workspaceId);
	// If the exact same config target is already running, restart it without disturbing sibling targets.
	const duplicateLive = [...map.values()].filter(
		(s) => isLiveSession(s) && s.config.id === config.id && s.config.name === config.name,
	);
	for (const existing of duplicateLive) {
		await stopSingleSession(workspaceId, existing);
	}
	pruneStoppedSessions(map);

	const sessionId = randomUUID();
	const snapshot: DebugSessionSnapshot = {
		sessionId,
		workspaceId,
		configId: config.id,
		configName: config.name,
		adapterType: config.type,
		mode,
		status: "starting",
		startedAt: Date.now(),
	};
	const output: DebugOutputEntry[] = [];

	const updateSnapshot = (patch: Partial<DebugSessionSnapshot>) => {
		const current = map.get(sessionId);
		if (!current) return;
		current.snapshot = { ...current.snapshot, ...patch };
		emit({ workspaceId, sessionId, kind: "snapshot", snapshot: current.snapshot });
	};

	const driver = createDriver(workspaceId, root, config, mode, {
		onRunning: () => {
			const current = map.get(sessionId);
			if (!current) return;
			const { pausedFrame: _pf, reason: _r, ...rest } = current.snapshot;
			current.snapshot = { ...rest, status: "running" };
			emit({ workspaceId, sessionId, kind: "snapshot", snapshot: current.snapshot });
		},
		onPaused: (frame, reason) => {
			updateSnapshot({
				status: "paused",
				reason,
				...(frame ? { pausedFrame: frame } : {}),
			});
		},
		onOutput: (category, text) => {
			const current = map.get(sessionId);
			if (!current) return;
			const entry: DebugOutputEntry = {
				id: randomUUID(),
				category,
				text,
				at: Date.now(),
			};
			current.output.push(entry);
			if (current.output.length > MAX_OUTPUT_ENTRIES) {
				current.output.splice(0, current.output.length - MAX_OUTPUT_ENTRIES);
			}
			emit({ workspaceId, sessionId, kind: "output", output: entry });
		},
		onBreakpointsUpdated: (verified) => {
			breakpointsByWorkspace.set(workspaceId, verified);
			emit({ workspaceId, sessionId, kind: "breakpoints", breakpoints: verified });
		},
		onTerminated: (error) => {
			const current = map.get(sessionId);
			if (!current) return;
			const { pausedFrame: _pf, reason: _r, ...rest } = current.snapshot;
			current.snapshot = {
				...rest,
				status: error ? "error" : "stopped",
				stoppedAt: Date.now(),
				...(error ? { error } : {}),
			};
			emit({
				workspaceId,
				sessionId,
				kind: "terminated",
				snapshot: current.snapshot,
			});
		},
	});

	const session: ActiveSession = { snapshot, config, driver, output };
	map.set(sessionId, session);
	emit({ workspaceId, sessionId, kind: "snapshot", snapshot });

	try {
		await driver.start(listDebugBreakpoints(workspaceId));
		return map.get(sessionId)?.snapshot ?? snapshot;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const failed: DebugSessionSnapshot = {
			...snapshot,
			status: "error",
			error: message,
			stoppedAt: Date.now(),
		};
		session.snapshot = failed;
		emit({ workspaceId, sessionId, kind: "terminated", snapshot: failed });
		await driver.stop().catch(() => {});
		throw error;
	}
}

async function launchMembers(
	workspaceId: string,
	mode: DebugSessionMode,
	members: readonly DebugConfiguration[],
	fallbackMessage: string,
): Promise<{ session: DebugSessionSnapshot; sessions: DebugSessionSnapshot[] }> {
	const root = workspaceRoot(workspaceId);
	if (members.length === 0) throw new Error(fallbackMessage);
	const settled = await Promise.allSettled(
		members.map((member) => launchSingleConfig(workspaceId, root, member, mode)),
	);
	const started: DebugSessionSnapshot[] = [];
	const errors: string[] = [];
	for (const item of settled) {
		if (item.status === "fulfilled") started.push(item.value);
		else errors.push(item.reason instanceof Error ? item.reason.message : String(item.reason));
	}
	if (started.length === 0) {
		throw new Error(errors.join("\n") || fallbackMessage);
	}
	return { session: started[0] as DebugSessionSnapshot, sessions: started };
}

async function launchSession(
	workspaceId: string,
	mode: DebugSessionMode,
	options: {
		configId?: string;
		configIds?: readonly string[];
		currentFile?: string;
		all?: boolean;
	},
): Promise<{ session: DebugSessionSnapshot; sessions: DebugSessionSnapshot[] }> {
	const root = workspaceRoot(workspaceId);
	await prepareDebugEnvironment(workspaceId, mode);
	lastLaunchByWorkspace.set(workspaceId, { mode, ...options });

	if (options.all) {
		const members = workspaceAllDebugConfigs(workspaceId);
		return launchMembers(
			workspaceId,
			mode,
			members,
			"No runnable targets were detected in this workspace.",
		);
	}

	if (options.configIds && options.configIds.length > 0) {
		const allConfigs = loadWorkspaceDebugConfigs(workspaceId);
		const members = options.configIds
			.map((id) => allConfigs.find((candidate) => candidate.id === id))
			.filter((candidate): candidate is DebugConfiguration =>
				Boolean(candidate && !candidate.compounds),
			);
		return launchMembers(
			workspaceId,
			mode,
			members,
			"None of the requested debug configurations exist in this workspace.",
		);
	}

	const config = selectConfig(workspaceId, options.configId, options.currentFile, mode);

	if (config.compounds && config.compounds.length > 0) {
		const allConfigs = loadWorkspaceDebugConfigs(workspaceId);
		const members = config.compounds
			.map((id) => allConfigs.find((c) => c.id === id))
			.filter((c): c is DebugConfiguration => Boolean(c && !c.compounds));
		return launchMembers(
			workspaceId,
			mode,
			members,
			`Compound configuration "${config.name}" has no valid member targets.`,
		);
	}

	const session = await launchSingleConfig(workspaceId, root, config, mode);
	return { session, sessions: [session] };
}

export interface LaunchDebugOptions {
	configId?: string;
	configIds?: readonly string[];
	currentFile?: string;
	all?: boolean;
}

export async function runWorkspaceTarget(
	workspaceId: string,
	options: LaunchDebugOptions,
): Promise<DebugSessionSnapshot> {
	const res = await launchSession(workspaceId, "run", options);
	return res.session;
}

export function runWorkspaceTargets(
	workspaceId: string,
	options: LaunchDebugOptions,
): Promise<{ session: DebugSessionSnapshot; sessions: DebugSessionSnapshot[] }> {
	return launchSession(workspaceId, "run", options);
}

export async function startDebugSession(
	workspaceId: string,
	options: LaunchDebugOptions,
): Promise<DebugSessionSnapshot> {
	const res = await launchSession(workspaceId, "debug", options);
	return res.session;
}

export function startDebugSessions(
	workspaceId: string,
	options: LaunchDebugOptions,
): Promise<{ session: DebugSessionSnapshot; sessions: DebugSessionSnapshot[] }> {
	return launchSession(workspaceId, "debug", options);
}

export async function stopDebugSession(
	workspaceId: string,
	sessionId?: string,
	stopAll = false,
): Promise<void> {
	const map = sessionsByWorkspace.get(workspaceId);
	if (!map || map.size === 0) return;
	if (sessionId && !stopAll) {
		const target = map.get(sessionId);
		if (target) await stopSingleSession(workspaceId, target);
		return;
	}
	await Promise.all([...map.values()].map((session) => stopSingleSession(workspaceId, session)));
}

export async function restartDebugSession(
	workspaceId: string,
	sessionId?: string,
): Promise<DebugSessionSnapshot> {
	const existing = pickSession(workspaceId, sessionId);
	if (existing) {
		const root = workspaceRoot(workspaceId);
		await stopSingleSession(workspaceId, existing);
		return launchSingleConfig(workspaceId, root, existing.config, existing.snapshot.mode);
	}
	const last = lastLaunchByWorkspace.get(workspaceId);
	if (!last) throw new Error("No previous debug or run session to restart.");
	const res = await launchSession(workspaceId, last.mode, {
		...(last.configId ? { configId: last.configId } : {}),
		...(last.currentFile ? { currentFile: last.currentFile } : {}),
		...(last.all ? { all: true } : {}),
	});
	return res.session;
}

function requireActiveDriver(workspaceId: string, sessionId?: string): DebugDriver {
	const active = pickSession(workspaceId, sessionId);
	if (!active || !isLiveSession(active)) {
		throw new Error("No active debug session for this workspace.");
	}
	return active.driver;
}

export async function continueDebugSession(workspaceId: string, sessionId?: string): Promise<void> {
	await requireActiveDriver(workspaceId, sessionId).continue();
}

export async function pauseDebugSession(workspaceId: string, sessionId?: string): Promise<void> {
	await requireActiveDriver(workspaceId, sessionId).pause();
}

export async function stepOverDebugSession(workspaceId: string, sessionId?: string): Promise<void> {
	await requireActiveDriver(workspaceId, sessionId).stepOver();
}

export async function stepIntoDebugSession(workspaceId: string, sessionId?: string): Promise<void> {
	await requireActiveDriver(workspaceId, sessionId).stepInto();
}

export async function stepOutDebugSession(workspaceId: string, sessionId?: string): Promise<void> {
	await requireActiveDriver(workspaceId, sessionId).stepOut();
}

export async function getDebugStackTrace(
	workspaceId: string,
	sessionId?: string,
): Promise<DebugStackFrame[]> {
	return requireActiveDriver(workspaceId, sessionId).stackTrace();
}

export async function getDebugScopes(
	workspaceId: string,
	frameId: number,
	sessionId?: string,
): Promise<DebugScope[]> {
	return requireActiveDriver(workspaceId, sessionId).scopes(frameId);
}

export async function getDebugVariables(
	workspaceId: string,
	variablesReference: number,
	sessionId?: string,
): Promise<DebugVariable[]> {
	return requireActiveDriver(workspaceId, sessionId).variables(variablesReference);
}

export async function evaluateDebugExpression(
	workspaceId: string,
	expression: string,
	frameId?: number,
	context?: "watch" | "repl" | "hover",
	sessionId?: string,
): Promise<DebugEvaluateResult> {
	return requireActiveDriver(workspaceId, sessionId).evaluate(expression, frameId, context);
}

export async function removeWorkspaceDebugSessions(workspaceId: string): Promise<void> {
	await stopDebugSession(workspaceId, undefined, true);
	sessionsByWorkspace.delete(workspaceId);
	breakpointsByWorkspace.delete(workspaceId);
	lastLaunchByWorkspace.delete(workspaceId);
}

export async function closeAllDebugSessions(): Promise<void> {
	const ids = [...sessionsByWorkspace.keys()];
	await Promise.all(ids.map((id) => stopDebugSession(id, undefined, true)));
	sessionsByWorkspace.clear();
}
