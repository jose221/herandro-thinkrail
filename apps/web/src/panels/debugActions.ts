import {
	DEBUG_PROTOCOL_VERSION,
	type DebugBreakpoint,
	type DebugConfiguration,
	type DebugEvent,
	WS_CHANNELS,
} from "@thinkrail/contracts";
import { t } from "@thinkrail/locales/react";
import { useEffect } from "react";
import { EMPTY_WORKSPACE_DEBUG_STATE, selectActiveFilePath, toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { openFileAtLine, openFileInTab } from "./openTabs";

export function supportsDebug(protocolVersion: number | null): boolean {
	return protocolVersion !== null && protocolVersion >= DEBUG_PROTOCOL_VERSION;
}

export async function loadWorkspaceDebug(workspaceId: string, currentFile?: string): Promise<void> {
	if (!supportsDebug(useAppStore.getState().protocolVersion)) return;
	try {
		const payload = await getTransport().request("debug.configs.list", {
			workspaceId,
			...(currentFile ? { currentFile } : {}),
		});
		useAppStore.getState().setWorkspaceDebugState(workspaceId, payload);
	} catch {
		// Silently ignore if workspace switched mid-flight.
	}
}

export async function refreshWorkspaceDebugAuto(
	workspaceId: string,
	currentFile?: string,
): Promise<DebugConfiguration | null> {
	if (!supportsDebug(useAppStore.getState().protocolVersion)) return null;
	try {
		const { config } = await getTransport().request("debug.resolveAuto", {
			workspaceId,
			...(currentFile ? { currentFile } : {}),
		});
		return config;
	} catch {
		return null;
	}
}

export async function saveWorkspaceDebugConfigs(
	workspaceId: string,
	configs: DebugConfiguration[],
): Promise<boolean> {
	try {
		const saved = await getTransport().request("debug.configs.save", { workspaceId, configs });
		useAppStore.getState().setWorkspaceDebugConfigs(workspaceId, saved.configs, saved.configPath);
		toast.success(t("debug.config.saved", { path: saved.configPath }));
		return true;
	} catch (error) {
		toast.error(errorText(error), t("debug.actionFailed"));
		return false;
	}
}

export async function syncWorkspaceBreakpoints(
	workspaceId: string,
	next: DebugBreakpoint[],
): Promise<void> {
	useAppStore.getState().setWorkspaceDebugBreakpoints(workspaceId, next);
	if (!supportsDebug(useAppStore.getState().protocolVersion)) return;
	try {
		const res = await getTransport().request("debug.breakpoints.set", {
			workspaceId,
			breakpoints: next,
		});
		useAppStore.getState().setWorkspaceDebugBreakpoints(workspaceId, res.breakpoints);
	} catch (error) {
		toast.error(errorText(error), t("debug.actionFailed"));
	}
}

export async function toggleWorkspaceBreakpoint(
	workspaceId: string,
	path: string,
	line: number,
): Promise<void> {
	const current = (
		useAppStore.getState().debugByWorkspace[workspaceId] ?? EMPTY_WORKSPACE_DEBUG_STATE
	).breakpoints;
	const exists = current.some((bp) => bp.path === path && bp.line === line);
	const next = exists
		? current.filter((bp) => !(bp.path === path && bp.line === line))
		: [...current, { id: `${path}:${line}`, path, line, enabled: true }];
	await syncWorkspaceBreakpoints(workspaceId, next);
}

export async function launchWorkspaceRunOrDebug(
	workspaceId: string,
	mode: "run" | "debug",
	overrideConfigId?: string,
): Promise<void> {
	const state = useAppStore.getState();
	if (!supportsDebug(state.protocolVersion)) {
		toast.info(t("debug.hostTooOld"));
		return;
	}
	const debugState = state.debugByWorkspace[workspaceId] ?? EMPTY_WORKSPACE_DEBUG_STATE;
	const configId = overrideConfigId ?? debugState.selectedConfigId;
	const currentFile = selectActiveFilePath(state, workspaceId) ?? undefined;
	state.requestToolView(workspaceId, "debug");
	try {
		const method = mode === "debug" ? "debug.start" : "debug.run";
		await getTransport().request(method, {
			workspaceId,
			...(configId ? { configId } : {}),
			...(currentFile ? { currentFile } : {}),
		});
	} catch (error) {
		toast.error(errorText(error), t("debug.actionFailed"));
	}
}

export async function stopWorkspaceDebug(
	workspaceId: string,
	sessionId?: string,
	stopAll = false,
): Promise<void> {
	try {
		await getTransport().request("debug.stop", {
			workspaceId,
			...(sessionId ? { sessionId } : {}),
			...(stopAll ? { stopAll: true } : {}),
		});
	} catch (error) {
		toast.error(errorText(error), t("debug.actionFailed"));
	}
}

export async function openDebugJsonInTab(workspaceId: string): Promise<void> {
	const state = useAppStore.getState();
	const debugState = state.debugByWorkspace[workspaceId] ?? EMPTY_WORKSPACE_DEBUG_STATE;
	if (debugState.configs.length === 0) {
		await saveWorkspaceDebugConfigs(workspaceId, [
			{
				id: "current-ts",
				name: "Run TypeScript",
				type: "bun",
				request: "launch",
				program: "src/index.ts",
			},
		]);
	}
	await openFileInTab(workspaceId, debugState.configPath, "keep");
}

export function useDebugEventSubscription(workspaceId: string | null): void {
	const supported = useAppStore((s) => supportsDebug(s.protocolVersion));
	const activeFilePath = useAppStore((s) =>
		workspaceId ? selectActiveFilePath(s, workspaceId) : null,
	);

	useEffect(() => {
		if (!supported || !workspaceId) return;
		const currentFile = selectActiveFilePath(useAppStore.getState(), workspaceId) ?? undefined;
		void loadWorkspaceDebug(workspaceId, currentFile);
	}, [supported, workspaceId]);

	useEffect(() => {
		if (!supported || !workspaceId) return;
		let cancelled = false;
		void refreshWorkspaceDebugAuto(workspaceId, activeFilePath ?? undefined).then((config) => {
			if (!cancelled) {
				useAppStore.getState().setWorkspaceDebugAuto(workspaceId, config);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [supported, workspaceId, activeFilePath]);

	useEffect(() => {
		if (!supported) return;
		return getTransport().subscribe(WS_CHANNELS.debugEvent, (raw) => {
			const event = raw as DebugEvent | null;
			if (!event || typeof event.workspaceId !== "string") return;
			useAppStore.getState().applyDebugEvent(event);
			if (
				event.kind === "snapshot" &&
				event.snapshot?.status === "paused" &&
				event.snapshot.pausedFrame?.path
			) {
				const frame = event.snapshot.pausedFrame;
				if (frame.path) {
					void openFileAtLine(
						event.workspaceId,
						frame.path,
						{ line: frame.line, column: frame.column },
						"keep",
					);
				}
			}
		});
	}, [supported]);
}
