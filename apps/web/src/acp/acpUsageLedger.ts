const STORAGE_KEY = "thinkrail:acp-usage-ledger:v1";
const HOUR_MS = 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const MAX_EVENTS = 2_000;

export interface AcpUsageDeltaEvent {
	at: number;
	clientId: string;
	model: string;
	tokens: number;
}

export interface AcpUsageLedgerState {
	events: AcpUsageDeltaEvent[];
	lastBySession: Record<string, { used: number; model: string }>;
}

export interface AcpModelUsageSummary {
	model: string;
	hour: number;
	week: number;
}

export interface AcpUsageSummary {
	lastHour: number;
	lastWeek: number;
	byModel: AcpModelUsageSummary[];
}

function emptyState(): AcpUsageLedgerState {
	return { events: [], lastBySession: {} };
}

function loadState(): AcpUsageLedgerState {
	if (typeof localStorage === "undefined") return emptyState();
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return emptyState();
		const parsed = JSON.parse(raw) as Partial<AcpUsageLedgerState>;
		if (
			!Array.isArray(parsed.events) ||
			typeof parsed.lastBySession !== "object" ||
			!parsed.lastBySession
		) {
			return emptyState();
		}
		return {
			events: parsed.events.filter(
				(e): e is AcpUsageDeltaEvent =>
					Boolean(e) &&
					typeof e.at === "number" &&
					typeof e.clientId === "string" &&
					typeof e.model === "string" &&
					typeof e.tokens === "number" &&
					e.tokens > 0,
			),
			lastBySession: parsed.lastBySession,
		};
	} catch {
		return emptyState();
	}
}

function saveState(state: AcpUsageLedgerState): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
	} catch {}
}

let memoryState: AcpUsageLedgerState | null = null;
let ledgerVersion = 0;
const listeners = new Set<() => void>();

function currentState(): AcpUsageLedgerState {
	if (memoryState === null) {
		memoryState = loadState();
	}
	return memoryState;
}

function notify(): void {
	ledgerVersion += 1;
	for (const listener of listeners) listener();
}

export function getAcpUsageLedgerVersion(): number {
	return ledgerVersion;
}

export function subscribeAcpUsageLedger(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function recordAcpUsageSnapshotInState(
	state: AcpUsageLedgerState,
	sessionId: string,
	clientId: string,
	model: string,
	used: number,
	now = Date.now(),
): { state: AcpUsageLedgerState; recorded: boolean } {
	if (!Number.isFinite(used) || used < 0 || !clientId) {
		return { state, recorded: false };
	}
	const cutoff = now - WEEK_MS;
	const modelKey = model.trim() || "default";
	const prev = state.lastBySession[sessionId];
	const nextLast = { ...state.lastBySession, [sessionId]: { used, model: modelKey } };
	const prunedEvents = state.events.filter((e) => e.at >= cutoff);
	const delta = prev && prev.model === modelKey ? used - prev.used : 0;
	if (delta > 0) {
		const nextEvents = [
			...prunedEvents,
			{ at: now, clientId, model: modelKey, tokens: delta },
		].slice(-MAX_EVENTS);
		return { state: { events: nextEvents, lastBySession: nextLast }, recorded: true };
	}
	return {
		state: { events: prunedEvents, lastBySession: nextLast },
		recorded:
			prunedEvents.length !== state.events.length ||
			prev?.used !== used ||
			prev?.model !== modelKey,
	};
}

export function recordAcpUsageSnapshot(
	sessionId: string,
	clientId: string,
	model: string,
	used: number,
	now = Date.now(),
): void {
	const result = recordAcpUsageSnapshotInState(
		currentState(),
		sessionId,
		clientId,
		model,
		used,
		now,
	);
	if (!result.recorded) return;
	memoryState = result.state;
	saveState(result.state);
	notify();
}

export function summarizeAcpUsage(
	events: readonly AcpUsageDeltaEvent[],
	clientId: string | undefined,
	now = Date.now(),
): AcpUsageSummary {
	const hourCutoff = now - HOUR_MS;
	const weekCutoff = now - WEEK_MS;
	const byModelMap = new Map<string, { hour: number; week: number }>();
	let lastHour = 0;
	let lastWeek = 0;
	for (const event of events) {
		if (clientId && event.clientId !== clientId) continue;
		if (event.at < weekCutoff) continue;
		lastWeek += event.tokens;
		const bucket = byModelMap.get(event.model) ?? { hour: 0, week: 0 };
		bucket.week += event.tokens;
		if (event.at >= hourCutoff) {
			lastHour += event.tokens;
			bucket.hour += event.tokens;
		}
		byModelMap.set(event.model, bucket);
	}
	const byModel = [...byModelMap.entries()]
		.map(([model, values]) => ({ model, hour: values.hour, week: values.week }))
		.sort((a, b) => b.week - a.week);
	return { lastHour, lastWeek, byModel };
}

export function getAcpUsageSummary(
	clientId: string | undefined,
	now = Date.now(),
): AcpUsageSummary {
	return summarizeAcpUsage(currentState().events, clientId, now);
}
