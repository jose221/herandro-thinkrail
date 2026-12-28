import type { AcpSessionSnapshot, AcpSessionState, AcpSessionSummary } from "@thinkrail/contracts";
import { currentTranslator } from "@thinkrail/locales/react";
import { useEffect } from "react";
import { openAcpChatInTab, useAcpStore } from "@/acp";
import {
	ATTENTION_WINDOW_MS,
	type AttentionEvent,
	createAttentionNotificationEngine,
	isPromptSnoozed,
	type NotificationSpec,
	playNotificationSound,
	readNotificationSoundEnabled,
	readNotifyWhenFocused,
	selectNotificationChannel,
	type TimerHandle,
} from "@/notifications";
import { selectWorkspaceById, useAppStore, workspaceName } from "@/store";

export interface AcpObservedSession {
	state: AcpSessionState;
	hasPendingInput: boolean;
}

export interface AcpAttentionDiff {
	events: AttentionEvent[];
	observed: Map<string, AcpObservedSession>;
	completed: Set<string>;
}

export function acpSessionNeedsInput(
	summary: AcpSessionSummary,
	snapshot: AcpSessionSnapshot | undefined,
): boolean {
	return (
		summary.state === "needs-input" || snapshot?.permission != null || snapshot?.interaction != null
	);
}

export function diffAcpAttention(
	previous: ReadonlyMap<string, AcpObservedSession>,
	sessions: ReadonlyArray<{
		summary: AcpSessionSummary;
		snapshot: AcpSessionSnapshot | undefined;
		worktreeName: string;
	}>,
): AcpAttentionDiff {
	const observed = new Map<string, AcpObservedSession>();
	const events: AttentionEvent[] = [];
	const completed = new Set<string>();

	for (const { summary, snapshot, worktreeName } of sessions) {
		const hasPendingInput = acpSessionNeedsInput(summary, snapshot);
		const current: AcpObservedSession = { state: summary.state, hasPendingInput };
		observed.set(summary.id, current);

		const prev = previous.get(summary.id);
		if (!prev) continue;

		if (hasPendingInput && !prev.hasPendingInput) {
			events.push({
				sessionId: summary.id,
				workspaceId: summary.workspaceId,
				worktreeName,
				reason: { kind: "needs-input" },
			});
			continue;
		}

		if (
			prev.state === "running" &&
			summary.state !== "running" &&
			summary.state !== "needs-input"
		) {
			completed.add(summary.id);
			const completionId = `${summary.id}:${summary.updatedAt}`;
			if (summary.state === "idle") {
				events.push({
					sessionId: summary.id,
					workspaceId: summary.workspaceId,
					worktreeName,
					reason: { kind: "completed", completion: { completionId, outcome: "succeeded" } },
				});
			} else if (summary.state === "interrupted") {
				events.push({
					sessionId: summary.id,
					workspaceId: summary.workspaceId,
					worktreeName,
					reason: { kind: "completed", completion: { completionId, outcome: "interrupted" } },
				});
			} else if (summary.state === "failed") {
				events.push({
					sessionId: summary.id,
					workspaceId: summary.workspaceId,
					worktreeName,
					reason: {
						kind: "completed",
						completion: { completionId, outcome: "failed", failure: "error" },
					},
				});
			}
		}
	}

	return { events, observed, completed };
}

function findAcpSession(
	sessionId: string,
): { summary: AcpSessionSummary; snapshot: AcpSessionSnapshot | undefined } | null {
	const acpState = useAcpStore.getState();
	for (const list of Object.values(acpState.sessionsByWorkspace)) {
		const summary = list.find((item) => item.id === sessionId);
		if (summary) return { summary, snapshot: acpState.snapshotsBySession[sessionId] };
	}
	return null;
}

function navigateToAcp(spec: NotificationSpec): void {
	const appState = useAppStore.getState();
	if (spec.target.kind === "search") {
		appState.openSearch();
		return;
	}
	const workspace = selectWorkspaceById(appState, spec.target.workspaceId);
	if (!workspace) return;
	appState.activateWorkspaceFromRoute({ id: workspace.id, projectId: workspace.projectId });
	void openAcpChatInTab(spec.target.workspaceId, spec.target.sessionId);
}

export function useAcpAttentionNotifications(): void {
	useEffect(() => {
		const channel = selectNotificationChannel();
		const pendingCompletions = new Set<string>();
		let primed = false;
		let lastGeneration = -1;
		let lastSessions: ReturnType<typeof useAcpStore.getState>["sessionsByWorkspace"] | null = null;
		let lastSnapshots: ReturnType<typeof useAcpStore.getState>["snapshotsBySession"] | null = null;
		let previous = new Map<string, AcpObservedSession>();

		const engine = createAttentionNotificationEngine({
			windowMs: ATTENTION_WINDOW_MS,
			isEnabled: () => useAppStore.getState().notificationsEnabled,
			permission: channel.permission,
			isWindowFocused: channel.isWindowFocused,
			shouldNotifyWhenFocused: readNotifyWhenFocused,
			playSound: (kind) => {
				if (readNotificationSoundEnabled()) playNotificationSound(kind);
			},
			isStillLit: (sessionId) => {
				const found = findAcpSession(sessionId);
				if (!found) {
					pendingCompletions.delete(sessionId);
					return false;
				}
				if (acpSessionNeedsInput(found.summary, found.snapshot)) return true;
				if (pendingCompletions.has(sessionId) && found.summary.state !== "running") {
					pendingCompletions.delete(sessionId);
					return true;
				}
				pendingCompletions.delete(sessionId);
				return false;
			},
			emit: (spec) => channel.show(spec, () => navigateToAcp(spec)),
			onPermissionNeeded: () => {
				const permission = channel.permission();
				if (permission === "denied" || permission === "unsupported") return;
				if (isPromptSnoozed()) return;
				useAppStore.getState().openNotificationPrompt();
			},
			schedule: (callback, delay): TimerHandle => setTimeout(callback, delay),
			cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
		});

		const evaluate = () => {
			const acpState = useAcpStore.getState();
			const appState = useAppStore.getState();
			const t = currentTranslator();

			if (acpState.connectionGeneration !== lastGeneration) {
				lastGeneration = acpState.connectionGeneration;
				lastSessions = null;
				lastSnapshots = null;
				primed = false;
				previous = new Map();
				pendingCompletions.clear();
			}

			if (
				primed &&
				acpState.sessionsByWorkspace === lastSessions &&
				acpState.snapshotsBySession === lastSnapshots
			) {
				return;
			}
			lastSessions = acpState.sessionsByWorkspace;
			lastSnapshots = acpState.snapshotsBySession;

			const sessions: Array<{
				summary: AcpSessionSummary;
				snapshot: AcpSessionSnapshot | undefined;
				worktreeName: string;
			}> = [];
			for (const list of Object.values(acpState.sessionsByWorkspace)) {
				for (const summary of list) {
					const workspace = selectWorkspaceById(appState, summary.workspaceId);
					const label = summary.title.trim() || (workspace ? workspaceName(t, workspace) : "");
					sessions.push({
						summary,
						snapshot: acpState.snapshotsBySession[summary.id],
						worktreeName: label,
					});
				}
			}

			if (!primed) {
				previous = diffAcpAttention(previous, sessions).observed;
				primed = true;
				return;
			}

			const diff = diffAcpAttention(previous, sessions);
			previous = diff.observed;
			for (const id of diff.completed) pendingCompletions.add(id);
			for (const event of diff.events) engine.enqueue(event);
		};

		evaluate();
		const unsubscribe = useAcpStore.subscribe(evaluate);
		return () => {
			unsubscribe();
			engine.dispose();
		};
	}, []);
}
