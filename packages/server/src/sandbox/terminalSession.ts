import { randomUUID } from "node:crypto";
import type {
	SandboxTerminalOpenResult,
	SandboxTerminalStatus,
	TerminalDataPush,
	TerminalExitPush,
} from "@thinkrail/contracts";
import { WS_CHANNELS } from "@thinkrail/contracts";
import type { IPty } from "bun-pty";
import type { SandboxManager, SandboxTarget } from "./manager";
import { sandboxTerminalPty } from "./terminal";

const REPLAY_LIMIT = 64 * 1024;

interface Session {
	id: string;
	workspaceId: string;
	environmentId: string;
	environmentName: string;
	pty: IPty;
	replay: string;
}

const sessions = new Map<string, Session>();
const sessionByWorkspace = new Map<string, string>();
let publish: (channel: string, data: unknown, workspaceId: string) => void = () => {};

export function setSandboxTerminalPublisher(
	fn: ((channel: string, data: unknown, workspaceId: string) => void) | null,
): void {
	publish = fn ?? (() => {});
}

export function sandboxTerminalStatus(
	manager: SandboxManager,
	target: SandboxTarget,
): SandboxTerminalStatus {
	const workspaceId = target.workspaceId;
	if (manager.modeFor(target) === "off") return { workspaceId, state: "disabled" };
	const environment = manager.environmentForWorkspace(workspaceId);
	if (!environment) return { workspaceId, state: "not-running" };
	const base = {
		workspaceId,
		environmentId: environment.id,
		environmentName: environment.name,
	};
	if (environment.state === "running" || environment.state === "idle") {
		return { ...base, state: "running" };
	}
	if (environment.state === "starting") return { ...base, state: "starting" };
	return {
		...base,
		state: "not-running",
		...(environment.lastError ? { lastError: environment.lastError } : {}),
	};
}

function forget(session: Session): void {
	sessions.delete(session.id);
	if (sessionByWorkspace.get(session.workspaceId) === session.id) {
		sessionByWorkspace.delete(session.workspaceId);
	}
}

function closeSession(session: Session): void {
	forget(session);
	try {
		session.pty.kill();
	} catch {}
}

export async function openSandboxTerminal(
	manager: SandboxManager,
	target: SandboxTarget,
	size: { cols: number; rows: number },
): Promise<SandboxTerminalOpenResult> {
	const status = sandboxTerminalStatus(manager, target);
	if (status.state !== "running") {
		throw new Error(
			status.state === "disabled"
				? "The sandbox is off for this workspace."
				: "No sandbox is running for this workspace.",
		);
	}
	const existingId = sessionByWorkspace.get(target.workspaceId);
	const existing = existingId ? sessions.get(existingId) : undefined;
	if (existing) {
		return {
			id: existing.id,
			created: false,
			...(existing.replay ? { replay: existing.replay } : {}),
			environmentName: existing.environmentName,
		};
	}
	const pty = await sandboxTerminalPty(manager, target, size, { start: false, cleanProfile: true });
	const session: Session = {
		id: randomUUID(),
		workspaceId: target.workspaceId,
		environmentId: status.environmentId ?? "",
		environmentName: status.environmentName ?? target.projectName,
		pty,
		replay: "",
	};
	sessions.set(session.id, session);
	sessionByWorkspace.set(target.workspaceId, session.id);
	pty.onData((data) => {
		session.replay = `${session.replay}${data}`.slice(-REPLAY_LIMIT);
		const push: TerminalDataPush = { id: session.id, data };
		publish(WS_CHANNELS.sandboxTerminalData, push, session.workspaceId);
	});
	pty.onExit(({ exitCode }) => {
		const push: TerminalExitPush = { id: session.id, exitCode };
		publish(WS_CHANNELS.sandboxTerminalExit, push, session.workspaceId);
		forget(session);
	});
	return {
		id: session.id,
		created: true,
		environmentName: session.environmentName,
	};
}

export function writeSandboxTerminal(id: string, data: string): void {
	sessions.get(id)?.pty.write(data);
}

export function resizeSandboxTerminal(id: string, cols: number, rows: number): void {
	sessions.get(id)?.pty.resize(cols, rows);
}

export function closeSandboxTerminal(id: string): void {
	const session = sessions.get(id);
	if (session) closeSession(session);
}

export function closeWorkspaceSandboxTerminal(workspaceId: string): void {
	const id = sessionByWorkspace.get(workspaceId);
	if (id) closeSandboxTerminal(id);
}

export function closeAllSandboxTerminals(): void {
	for (const session of [...sessions.values()]) closeSession(session);
}
