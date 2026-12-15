import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type {
	TerminalDataPush,
	TerminalDetachedPush,
	TerminalExitPush,
	TerminalScope,
	TerminalTabInfo,
} from "@thinkrail/contracts";
import { TERMINAL_REPLAY_KB, WS_CHANNELS } from "@thinkrail/contracts";
import { type IPty, spawn } from "bun-pty";
import {
	loadConfig,
	loadTerminalSessions,
	loadWorkspaces,
	type PersistedTerminalSessions,
	saveTerminalSessions,
} from "../persistence";
import { createTerminalCompletionQueue } from "./completionQueue";
import {
	createOutputBatcher,
	type OutputBatcher,
	type TerminalDeliveryResult,
} from "./outputBatcher";
import { createOutputRecorder, type OutputRecorder } from "./outputRecorder";
import {
	createWorkingDirectoryCache,
	processWorkingDirectories,
	systemProcessTable,
} from "./processCwd";
import { terminalPtyEnv } from "./ptyEnv";
import { nudgePtyRedraw, type PtyGrid, resizePtyIfChanged } from "./ptyGrid";
import { terminalShell, terminalShellArgs, terminalShellStartFailure } from "./shellArgs";
import { hasChildProcesses } from "./shellBusy";

type PushToClient = (clientKey: string, channel: string, data: unknown) => TerminalDeliveryResult;

interface TerminalEntry {
	pty: IPty;
	workspaceId: string;
	tabKey: string;
	attachedClient: string | null;
	output: OutputBatcher;
	recorder: OutputRecorder;
	grid: PtyGrid;
}

interface TabRecord {
	tabKey: string;
	title: string;
	scope?: TerminalScope;
}

const OUTPUT_BATCH = {
	flushMs: 8,
	maxBatchChars: 32_768,
	maxPendingChars: 1_048_576,
} as const;
const MAX_TERMINAL_TABS_PER_WORKSPACE = 256;
const MAX_TERMINAL_TAB_KEY_LENGTH = 500;
const MAX_TERMINAL_TITLE_LENGTH = 1000;

const terminals = new Map<string, TerminalEntry>();
const ptyByTab = new Map<string, string>();
const tabsByWorkspace = new Map<string, TabRecord[]>();
const pendingReplay = new Map<string, string>();

const TAB_INDEX_SEP = "\u0000";

function tabIndex(workspaceId: string, tabKey: string): string {
	return `${workspaceId}${TAB_INDEX_SEP}${tabKey}`;
}

let pushToClient: PushToClient = () => "unavailable";
export function setTerminalPublisher(fn: PushToClient): void {
	pushToClient = fn;
}

let broadcastTabs: (workspaceId: string, tabs: TerminalTabInfo[]) => void = () => {};
export function setTerminalTabsPublisher(
	fn: (workspaceId: string, tabs: TerminalTabInfo[]) => void,
): void {
	broadcastTabs = fn;
}

function membershipChanged(workspaceId: string): void {
	broadcastTabs(workspaceId, listTerminals(workspaceId));
	persistTerminalSessions();
}

const completions = createTerminalCompletionQueue((clientKey, channel, data) =>
	pushToClient(clientKey, channel, data),
);

const DEFAULT_PTY_SIZE = { cols: 80, rows: 24 } as const;
const CWD_CACHE_MS = 1_000;

export type TerminalPtySpawner = (size: { cols: number; rows: number }) => Promise<IPty> | IPty;

let terminalSpawnResolver: ((workspaceId: string) => TerminalPtySpawner | null) | null = null;

/** Host seam: return a PTY for a sandboxed workspace, or null for a local shell. */
export function setTerminalSpawnResolver(
	resolver: ((workspaceId: string) => TerminalPtySpawner | null) | null,
): void {
	terminalSpawnResolver = resolver;
}

const workingDirectories = createWorkingDirectoryCache({
	ttlMs: CWD_CACHE_MS,
	lookup: (pid) => processWorkingDirectories(pid, systemProcessTable()),
});

function replayBudgetChars(): number {
	const configured = loadConfig().terminalReplayKb;
	const kb = Number.isFinite(configured)
		? Math.min(Math.max(Math.trunc(configured), TERMINAL_REPLAY_KB.min), TERMINAL_REPLAY_KB.max)
		: TERMINAL_REPLAY_KB.default;
	return kb * 1024;
}

function tabsFor(workspaceId: string): TabRecord[] {
	let tabs = tabsByWorkspace.get(workspaceId);
	if (!tabs) {
		tabs = [];
		tabsByWorkspace.set(workspaceId, tabs);
	}
	return tabs;
}

function isValidTerminalTabKey(value: unknown): value is string {
	return (
		typeof value === "string" && value.length > 0 && value.length <= MAX_TERMINAL_TAB_KEY_LENGTH
	);
}

function assertTerminalTabKey(tabKey: string): void {
	if (!isValidTerminalTabKey(tabKey)) throw new Error("Invalid terminal tab key");
}

function isValidTerminalTitle(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= MAX_TERMINAL_TITLE_LENGTH;
}

function assertTerminalTitle(title: string): void {
	if (!isValidTerminalTitle(title)) throw new Error("Invalid terminal title");
}

function assertTerminalScope(scope: unknown): asserts scope is TerminalScope | undefined {
	if (scope !== undefined && scope !== "workspace" && scope !== "host") {
		throw new Error("Invalid terminal scope");
	}
}

function hostTerminalCwd(): string {
	const home = homedir();
	return home && existsSync(home) ? home : process.cwd();
}

const TERMINAL_GRID_DIMENSION = { min: 1, max: 32_767 } as const;

function assertTerminalGridDimension(value: unknown): void {
	if (
		typeof value !== "number" ||
		!Number.isInteger(value) ||
		value < TERMINAL_GRID_DIMENSION.min ||
		value > TERMINAL_GRID_DIMENSION.max
	) {
		throw new Error("Invalid terminal size");
	}
}

function assertTerminalData(data: unknown): void {
	if (typeof data !== "string") throw new Error("Invalid terminal input");
}

function assertTerminalCatalogCapacity(tabs: readonly TabRecord[]): void {
	if (tabs.length >= MAX_TERMINAL_TABS_PER_WORKSPACE) {
		throw new Error(
			`Terminal tabs are limited to ${MAX_TERMINAL_TABS_PER_WORKSPACE} per workspace`,
		);
	}
}

function spawnForTab(
	workspaceId: string,
	tabKey: string,
	clientKey: string,
	size: { cols?: number; rows?: number; scope?: TerminalScope },
	revived: string | undefined,
): { id: string; entry: TerminalEntry } {
	const ws = loadWorkspaces().find((w) => w.id === workspaceId);
	if (!ws) throw new Error(`Unknown workspace: ${workspaceId}`);

	const tabScope = size.scope ?? tabsFor(workspaceId).find((tab) => tab.tabKey === tabKey)?.scope;
	const cwd = tabScope === "host" ? hostTerminalCwd() : ws.worktreePath;
	const preference = loadConfig().terminalWindowsShell;
	const shell = terminalShell(process.platform, process.env, preference);
	const grid = {
		cols: size.cols ?? DEFAULT_PTY_SIZE.cols,
		rows: size.rows ?? DEFAULT_PTY_SIZE.rows,
	};
	let pty: IPty;
	try {
		pty = spawn(shell, terminalShellArgs(process.platform), {
			name: "xterm-256color",
			cwd,
			...grid,
			env: terminalPtyEnv(process.platform, process.env),
		});
	} catch (cause) {
		throw new Error(terminalShellStartFailure(process.platform, process.env, preference), {
			cause,
		});
	}

	return registerPty(workspaceId, tabKey, clientKey, size, revived, pty);
}

function registerPty(
	workspaceId: string,
	tabKey: string,
	clientKey: string,
	size: { cols?: number; rows?: number },
	revived: string | undefined,
	pty: IPty,
): { id: string; entry: TerminalEntry } {
	const grid = {
		cols: size.cols ?? DEFAULT_PTY_SIZE.cols,
		rows: size.rows ?? DEFAULT_PTY_SIZE.rows,
	};
	const id = randomUUID();
	const recorder = createOutputRecorder({ maxChars: replayBudgetChars() });
	if (revived !== undefined) recorder.restore(revived);
	const output = createOutputBatcher({
		...OUTPUT_BATCH,
		onFlush: ({ data, truncated }) => {
			const entry = terminals.get(id);
			if (!entry?.attachedClient) return "unavailable";
			const push: TerminalDataPush = { id, data, truncated };
			return pushToClient(entry.attachedClient, WS_CHANNELS.terminalData, push);
		},
	});
	const entry: TerminalEntry = {
		pty,
		workspaceId,
		tabKey,
		attachedClient: clientKey,
		output,
		recorder,
		grid,
	};
	terminals.set(id, entry);
	ptyByTab.set(tabIndex(workspaceId, tabKey), id);

	pty.onData((data) => {
		recorder.push(data);
		output.push(data);
	});
	pty.onExit(({ exitCode }) => {
		if (terminals.get(id) !== entry) return;
		terminals.delete(id);
		const index = tabIndex(entry.workspaceId, entry.tabKey);
		ptyByTab.delete(index);
		const finalScreen = recorder.snapshot();
		if (finalScreen) pendingReplay.set(index, finalScreen);
		recorder.dispose();
		const finalBatch = output.finish();
		const data: TerminalDataPush | undefined = finalBatch
			? { id, data: finalBatch.data, truncated: finalBatch.truncated }
			: undefined;
		const exit: TerminalExitPush = { id, exitCode };
		if (entry.attachedClient) {
			completions.enqueue(entry.attachedClient, { ...(data ? { data } : {}), exit });
		}
	});
	return { id, entry };
}

export function reserveTerminal(
	workspaceId: string,
	tabKey: string,
	title: string,
	scope?: TerminalScope,
): TerminalTabInfo {
	assertTerminalTabKey(tabKey);
	assertTerminalTitle(title);
	assertTerminalScope(scope);
	const tabs = tabsFor(workspaceId);
	const existing = tabs.find((tab) => tab.tabKey === tabKey);
	if (existing) {
		return {
			tabKey: existing.tabKey,
			title: existing.title,
			...(existing.scope ? { scope: existing.scope } : {}),
		};
	}
	assertTerminalCatalogCapacity(tabs);
	const tab: TabRecord = { tabKey, title, ...(scope === "host" ? { scope } : {}) };
	tabs.push(tab);
	try {
		persistTerminalSessions();
	} catch (error) {
		tabs.pop();
		if (tabs.length === 0) tabsByWorkspace.delete(workspaceId);
		throw error;
	}
	broadcastTabs(workspaceId, listTerminals(workspaceId));
	return tab;
}

export interface AttachResult {
	id: string;
	created: boolean;
	replay?: string;
}

interface Attachment {
	existing?: AttachResult;
	index: string;
	isNewTab: boolean;
	revived: string | undefined;
}

function prepareAttachment(
	workspaceId: string,
	tabKey: string,
	clientKey: string,
	options: { title?: string; scope?: TerminalScope; cols?: number; rows?: number },
): Attachment {
	assertTerminalTabKey(tabKey);
	if (options.title !== undefined) assertTerminalTitle(options.title);
	assertTerminalScope(options.scope);
	if (options.cols !== undefined) assertTerminalGridDimension(options.cols);
	if (options.rows !== undefined) assertTerminalGridDimension(options.rows);
	const tabs = tabsFor(workspaceId);
	const isNewTab = !tabs.some((tab) => tab.tabKey === tabKey);
	if (isNewTab) {
		assertTerminalCatalogCapacity(tabs);
		tabs.push({
			tabKey,
			title: options.title ?? `Terminal ${tabs.length + 1}`,
			...(options.scope === "host" ? { scope: "host" } : {}),
		});
	}
	const index = tabIndex(workspaceId, tabKey);
	const existingId = ptyByTab.get(index);
	const existing = existingId === undefined ? undefined : terminals.get(existingId);
	if (existing && existingId) {
		if (existing.attachedClient && existing.attachedClient !== clientKey) {
			const push: TerminalDetachedPush = { workspaceId, tabKey };
			pushToClient(existing.attachedClient, WS_CHANNELS.terminalDetached, push);
		}
		existing.attachedClient = clientKey;
		const resized =
			options.cols !== undefined && options.rows !== undefined
				? resizePtyIfChanged(existing.pty, existing.grid, {
						cols: options.cols,
						rows: options.rows,
					})
				: false;
		if (!resized) {
			nudgePtyRedraw(existing.pty, existing.grid, {
				isStillLive: () => terminals.get(existingId) === existing,
			});
		}
		const replay = existing.recorder.snapshot();
		existing.output.reset();
		return {
			existing: { id: existingId, created: false, ...(replay ? { replay } : {}) },
			index,
			isNewTab,
			revived: undefined,
		};
	}
	return { index, isNewTab, revived: pendingReplay.get(index) };
}

function completeAttachment(
	workspaceId: string,
	attachment: Attachment,
	registered: { id: string; entry: TerminalEntry },
): AttachResult {
	pendingReplay.delete(attachment.index);
	if (attachment.isNewTab) membershipChanged(workspaceId);
	const replay = registered.entry.recorder.snapshot();
	return { id: registered.id, created: true, ...(replay ? { replay } : {}) };
}

export function attachTerminal(
	workspaceId: string,
	tabKey: string,
	clientKey: string,
	options: { title?: string; scope?: TerminalScope; cols?: number; rows?: number } = {},
): AttachResult {
	const attachment = prepareAttachment(workspaceId, tabKey, clientKey, options);
	if (attachment.existing) return attachment.existing;
	return completeAttachment(
		workspaceId,
		attachment,
		spawnForTab(workspaceId, tabKey, clientKey, options, attachment.revived),
	);
}

export function terminalUsesSandbox(workspaceId: string): boolean {
	return Boolean(terminalSpawnResolver?.(workspaceId));
}

export function terminalAttachUsesSandbox(
	workspaceId: string,
	tabKey: string,
	requestedScope?: TerminalScope,
): boolean {
	assertTerminalScope(requestedScope);
	const existing = tabsFor(workspaceId).find((tab) => tab.tabKey === tabKey);
	const effectiveScope = existing?.scope ?? requestedScope ?? "workspace";
	if (effectiveScope === "host") return false;
	return terminalUsesSandbox(workspaceId);
}

export async function attachTerminalInSandbox(
	workspaceId: string,
	tabKey: string,
	clientKey: string,
	options: { title?: string; cols?: number; rows?: number } = {},
): Promise<AttachResult> {
	const attachment = prepareAttachment(workspaceId, tabKey, clientKey, options);
	if (attachment.existing) return attachment.existing;
	const spawner = terminalSpawnResolver?.(workspaceId);
	if (!spawner) throw new Error("This workspace has no sandbox terminal");
	const pty = await spawner({
		cols: options.cols ?? DEFAULT_PTY_SIZE.cols,
		rows: options.rows ?? DEFAULT_PTY_SIZE.rows,
	});
	return completeAttachment(
		workspaceId,
		attachment,
		registerPty(workspaceId, tabKey, clientKey, options, attachment.revived, pty),
	);
}

export function terminalCwds(
	id: string,
	caller: string,
): { workspaceId: string; cwds: () => Promise<string[]> } | null {
	const entry = attachedEntry(id, caller);
	if (!entry) return null;
	const { pid } = entry.pty;
	return { workspaceId: entry.workspaceId, cwds: () => workingDirectories(pid) };
}

export function listTerminals(workspaceId: string): TerminalTabInfo[] {
	return tabsFor(workspaceId).map(({ tabKey, title, scope }) => ({
		tabKey,
		title,
		...(scope ? { scope } : {}),
	}));
}

function attachedEntry(id: string, caller: string): TerminalEntry | undefined {
	const entry = terminals.get(id);
	return entry?.attachedClient === caller ? entry : undefined;
}

function announceDisplaced(id: string, caller: string): void {
	const entry = terminals.get(id);
	if (!entry || entry.attachedClient === caller) return;
	const push: TerminalDetachedPush = { workspaceId: entry.workspaceId, tabKey: entry.tabKey };
	pushToClient(caller, WS_CHANNELS.terminalDetached, push);
}

export function writeTerminal(
	id: string,
	data: string,
	caller: string,
	admit?: (workspaceId: string) => void,
): string | null {
	assertTerminalData(data);
	const entry = attachedEntry(id, caller);
	if (!entry) {
		announceDisplaced(id, caller);
		return null;
	}
	admit?.(entry.workspaceId);
	entry.pty.write(data);
	return entry.workspaceId;
}

export function resizeTerminal(id: string, cols: number, rows: number, caller: string): void {
	assertTerminalGridDimension(cols);
	assertTerminalGridDimension(rows);
	const entry = attachedEntry(id, caller);
	if (!entry) {
		announceDisplaced(id, caller);
		return;
	}
	resizePtyIfChanged(entry.pty, entry.grid, { cols, rows });
}

function disposeTerminalEntry(id: string, entry: TerminalEntry): void {
	terminals.delete(id);
	ptyByTab.delete(tabIndex(entry.workspaceId, entry.tabKey));
	entry.output.dispose();
	entry.recorder.dispose();
	entry.pty.kill();
}

export interface CloseTabResult {
	closed: boolean;
	busy: boolean;
}

export function closeTerminalTab(
	workspaceId: string,
	tabKey: string,
	force = false,
): CloseTabResult {
	const tabs = tabsFor(workspaceId);
	const position = tabs.findIndex((tab) => tab.tabKey === tabKey);
	if (position === -1) return { closed: false, busy: false };

	const index = tabIndex(workspaceId, tabKey);
	const id = ptyByTab.get(index);
	const entry = id === undefined ? undefined : terminals.get(id);
	if (entry && !force && hasChildProcesses(entry.pty.pid)) return { closed: false, busy: true };

	tabs.splice(position, 1);
	pendingReplay.delete(index);
	if (entry && id) disposeTerminalEntry(id, entry);
	membershipChanged(workspaceId);
	return { closed: true, busy: false };
}

export function resumeClientTerminals(clientKey: string): void {
	for (const entry of terminals.values()) {
		if (entry.attachedClient === clientKey) entry.output.resume();
	}
	completions.resume(clientKey);
}

export function closeWorkspaceTerminals(workspaceId: string): void {
	for (const [id, entry] of terminals) {
		if (entry.workspaceId === workspaceId) disposeTerminalEntry(id, entry);
	}
	tabsByWorkspace.delete(workspaceId);
	for (const key of pendingReplay.keys()) {
		if (key.startsWith(`${workspaceId}${TAB_INDEX_SEP}`)) pendingReplay.delete(key);
	}
	membershipChanged(workspaceId);
}

export function closeAllTerminals(): void {
	for (const [id, entry] of terminals) disposeTerminalEntry(id, entry);
	completions.clear();
}

export function persistTerminalSessions(): void {
	const sessions: PersistedTerminalSessions = {};
	for (const [workspaceId, tabs] of tabsByWorkspace) {
		if (tabs.length === 0) continue;
		sessions[workspaceId] = tabs.map(({ tabKey, title, scope }) => {
			const index = tabIndex(workspaceId, tabKey);
			const id = ptyByTab.get(index);
			const entry = id === undefined ? undefined : terminals.get(id);
			const recorded = entry ? entry.recorder.snapshot() : pendingReplay.get(index);
			return {
				tabKey,
				title,
				...(scope ? { scope } : {}),
				...(recorded ? { recorded } : {}),
			};
		});
	}
	saveTerminalSessions(sessions);
}

export function reviveTerminalSessions(): void {
	for (const [workspaceId, tabs] of Object.entries(loadTerminalSessions())) {
		if (!Array.isArray(tabs)) continue;
		const restored: TabRecord[] = [];
		for (const tab of tabs.slice(0, MAX_TERMINAL_TABS_PER_WORKSPACE)) {
			if (!isValidTerminalTabKey(tab?.tabKey)) continue;
			const title = isValidTerminalTitle(tab.title) ? tab.title : "Terminal";
			const scope = tab.scope === "host" ? ("host" as const) : undefined;
			restored.push({ tabKey: tab.tabKey, title, ...(scope ? { scope } : {}) });
			if (typeof tab.recorded === "string" && tab.recorded !== "") {
				pendingReplay.set(tabIndex(workspaceId, tab.tabKey), tab.recorded);
			}
		}
		if (restored.length > 0) tabsByWorkspace.set(workspaceId, restored);
	}
}

export function clearTerminalClient(clientKey: string): void {
	completions.clearClient(clientKey);
}

export function resetTerminalState(): void {
	closeAllTerminals();
	terminals.clear();
	ptyByTab.clear();
	tabsByWorkspace.clear();
	pendingReplay.clear();
	terminalSpawnResolver = null;
}
