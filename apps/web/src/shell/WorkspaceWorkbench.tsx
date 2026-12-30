import {
	RiGitBranchLine as GitBranch,
	RiChatNewLine as MessageSquarePlus,
	RiRobot2Line as Robot,
	RiTerminalBoxLine as SquareTerminal,
} from "@remixicon/react";
import { ACP_PROTOCOL_VERSION } from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { t, useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import {
	Fragment,
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { useShallow } from "zustand/react/shallow";
import {
	AcpChatPane,
	AcpContextRailPane,
	AcpModelPicker,
	AcpNewChatDialog,
	AcpPlanRailPane,
	AcpResourcesRailPane,
} from "../acp";
import { prepareChatTitle } from "../chat/chatTitle";
import type { SuggestionShortcut } from "../chat/SuggestionChips";
import { useAutoPlanSummary } from "../chat/useChatTodos";
import { AttentionDot } from "../components/AttentionDot";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { preloadedLazy } from "../components/preloadedLazy";
import { QuietScrollArea } from "../components/QuietScrollArea";
import {
	keybindingAria,
	keybindingKeys,
	keybindingLabel,
	type ResolvedKeybindings,
	SUGGESTION_KEYS,
} from "../keybindings";
import {
	type ChatAction,
	chatDisplayName,
	type LayoutAttention,
	layoutResourceIdentity,
} from "../lib";
import { AndroidEmulatorPane } from "../panels/AndroidEmulatorPane";
import { ArtifactsPanel } from "../panels/ArtifactsPanel";
import { BrowserPane } from "../panels/BrowserPane";
import { DebugPane } from "../panels/DebugPane";
import { DiffPane } from "../panels/DiffPane";
import { DatabasePane } from "../panels/database/DatabasePane";
import { DbQueryTab } from "../panels/database/DbQueryTab";
import { FilePane } from "../panels/FilePane";
import { FilesPanel } from "../panels/FilesPanel";
import { revealInFileManager, saveFileTab } from "../panels/fileTreeActions";
import { GitPane } from "../panels/GitPane";
import { MemoryPane } from "../panels/MemoryPane";
import { startChatInTab } from "../panels/openChat";
import { fileComparisonTab, openFileAtLine, openFileInTab } from "../panels/openTabs";
import { ProjectTree } from "../panels/ProjectTree";
import { RequestsPane } from "../panels/RequestsPane";
import { useFileManagerReveal } from "../panels/RevealMenuItems";
import { ReviewPanel, selectActiveReviewedPath } from "../panels/ReviewPanel";
import { RunsPane } from "../panels/RunsPane";
import { reviewFlagForPaths, reviewFlags, tabReviewPaths } from "../panels/reviewModel";
import { SandboxTerminalPane } from "../panels/SandboxTerminalPane";
import { SpecsPanel } from "../panels/SpecsPanel";
import { SshPane } from "../panels/SshPane";
import { PresentationsPane } from "../panels/studio/PresentationsPane";
import { PresentationTabPane } from "../panels/studio/PresentationTabPane";
import { ReportsPane } from "../panels/studio/ReportsPane";
import { ReportTabPane } from "../panels/studio/ReportTabPane";

const DbDiagramTab = lazy(() =>
	import("../panels/database/DbDiagramTab").then((m) => ({ default: m.DbDiagramTab })),
);

import { TerminalWorkbenchBody, useTerminalClose } from "../panels/TerminalWorkbench";
import { useWorkspaceArtifacts } from "../panels/useWorkspaceArtifacts";
import { useWorkspaceReview } from "../panels/useWorkspaceReview";
import { useWorkspaceSpecs } from "../panels/useWorkspaceSpecs";
import { useLoadWorkspaceTurns } from "../panels/useWorkspaceTurns";
import {
	createChangesTab,
	type EditorTab,
	isChatWorkspace,
	isConnectedGeneration,
	isDefaultWorkspace,
	isExternalWorkspace,
	isFileComparison,
	type LayoutIntent,
	planSummarySessionIds,
	selectArtifactsUnseen,
	selectCanRenameChat,
	selectChatWorkspaceFirstPrompt,
	selectChatWorkspaceTitle,
	selectContextProject,
	selectDiffTabTargetRef,
	selectLayoutToolShowing,
	selectRailChatTarget,
	selectReviewDraftCount,
	selectSessionNeedsAttention,
	selectUnnamedChatFirstPrompts,
	selectWorkspaceById,
	selectWorkspaceNavTick,
	selectWorkspaceTick,
	toast,
	useAppStore,
	workspaceName,
} from "../store";
import { errorText, getTransport } from "../transport";
import {
	currentChatDestination,
	hydrateChatResource,
	useChatLocationReconciliation,
	useComposerFocusExpiry,
	useDeletedChatPlacementReconciliation,
	useWorkspaceChatCatalogReconciliation,
} from "./chatReconciliation";
import { releaseClosedTab } from "./closedTab";
import { ExtensionPanelBody } from "./ExtensionPanelBody";
import { useBadgedChatActions } from "./extensionBadges";
import { useChatActions, useChatTabActions, useLeftRailItems } from "./extensionEntryPoints";
import { useResolvedKeybindings } from "./keybindingState";
import {
	collectAllGroups,
	findPlacedResource,
	findTabLocation,
	type LayoutAuxiliaryRegion,
	type LayoutCenterTab,
	type LayoutTab,
	type LayoutTabFocusRequest,
	type LayoutToolId,
	showingAuxiliaryKey,
	Workbench,
	type WorkbenchChromeShortcuts,
	type WorkspaceLayoutDocument,
} from "./layout";
import { toLayoutTab, useLayoutIntentProcessing } from "./layoutIntents";
import {
	applyLayoutAttention,
	commitWorkspaceLayout,
	emptyWorkspaceProjection,
	useWorkspaceLayoutState,
	workspaceProjectionReference,
} from "./layoutState";
import { syncLegacySelectionFromAttention, useLegacySelectionAdapter } from "./legacySelection";
import { useTerminalPlacementReconciliation } from "./terminalReconciliation";
import {
	ExpandedToolModal,
	isWindowableTool,
	ToolSurfaceActions,
	ToolSurfacePlaceholder,
	useDetachedTools,
	type WindowableToolId,
} from "./toolSurfaceMode";
import { hasNativeShortcuts } from "./useAppShortcuts";
import { useIdleEditorPreload } from "./useIdleEditorPreload";
import { WorkspaceChatHistory } from "./WorkspaceChatHistory";
import { registerTabCommands } from "./workbenchCommands";

function ChatTabAttention({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
	const needsAttention = useAppStore((state) =>
		selectSessionNeedsAttention(state, workspaceId, sessionId),
	);
	return needsAttention ? <AttentionDot /> : null;
}

function PlanSummaryAutoDraft({
	workspaceId,
	sessionId,
}: {
	workspaceId: string;
	sessionId: string;
}) {
	useAutoPlanSummary(workspaceId, sessionId);
	return null;
}

const ChatView = preloadedLazy(() => import("../chat/ChatView"));
const PlanPane = lazy(() => import("../panels/PlanPane"));
const ChangesReviewPane = lazy(() =>
	import("../panels/ChangesReviewPane").then((module) => ({ default: module.ChangesReviewPane })),
);
const PlanRailPane = lazy(() => import("../panels/PlanRailPane"));
const ContextRailPane = lazy(() => import("../panels/ContextRailPane"));
const ResourceTabBody = lazy(() => import("../chat/ResourceTab"));
const ResourcesRailPane = lazy(() => import("../chat/ResourcesRailPane"));

const NO_EDITOR_TABS: EditorTab[] = [];

const RESTORING_LABEL = {
	file: "shell.workbench.restoring.file",
	changes: "shell.workbench.restoring.changes",
	diff: "shell.workbench.restoring.diff",
	editor: "shell.workbench.restoring.editor",
	chat: "shell.workbench.restoring.chat",
	plan: "shell.workbench.restoring.plan",
	resource: "shell.workbench.restoring.resource",
	terminal: "shell.workbench.restoring.terminal",
} satisfies Record<string, MessageKey>;

/** A chat without a project has no repository: git- and spec-backed bodies say so instead of asking the host. */
function ChatUnavailable() {
	const t = useT();
	return (
		<div
			data-testid="chat-tool-unavailable"
			className="flex h-full items-center justify-center p-16 text-center text-text-subtle tr-text-ui"
		>
			{t("panels.chats.notAvailable")}
		</div>
	);
}

function MissingResource({ kind }: { kind: keyof typeof RESTORING_LABEL }) {
	const t = useT();
	return (
		<LoadingRegion
			rows={12}
			label={t(RESTORING_LABEL[kind])}
			className="h-full overflow-hidden p-16"
		/>
	);
}

type EditorResourceTab = Extract<LayoutCenterTab, { kind: "file" | "diff" | "changes" }>;
type EditorResource = Extract<EditorTab, { kind: "file" | "diff" | "changes" }>;

function isEditorResource(tab: EditorTab): tab is EditorResource {
	return tab.kind === "file" || tab.kind === "diff" || tab.kind === "changes";
}

function findEditorResource(
	tabs: readonly EditorTab[],
	id: string,
	identity: string,
): EditorResource | undefined {
	const exact = tabs.find((candidate) => candidate.id === id);
	if (exact && isEditorResource(exact) && layoutResourceIdentity(exact) === identity) return exact;
	return tabs.find(
		(candidate): candidate is EditorResource =>
			isEditorResource(candidate) && layoutResourceIdentity(candidate) === identity,
	);
}

function EditorResourceBody({ workspaceId, tab }: { workspaceId: string; tab: EditorResourceTab }) {
	const t = useT();
	const identity = layoutResourceIdentity(tab);
	const editor = useAppStore((state) =>
		findEditorResource(state.tabsByWorkspace[workspaceId] ?? NO_EDITOR_TABS, tab.id, identity),
	);
	const chat = useAppStore((state) => {
		const workspace = selectWorkspaceById(state, workspaceId);
		return workspace !== null && isChatWorkspace(workspace);
	});
	if (chat && tab.kind !== "file" && !isFileComparison(tab)) return <ChatUnavailable />;
	if (!editor) {
		return <MissingResource kind={tab.kind} />;
	}
	return (
		<ErrorBoundary
			label={t("shell.workbench.panel.editor")}
			reportId="editor"
			resetKeys={[workspaceId, tab.id]}
		>
			<Suspense fallback={<MissingResource kind="editor" />}>
				{editor.kind === "file" ? (
					<FilePane tab={editor} />
				) : editor.kind === "diff" ? (
					<DiffPane tab={editor} />
				) : (
					<ChangesReviewPane tab={editor} />
				)}
			</Suspense>
		</ErrorBoundary>
	);
}

const CHAT_RETRY_DELAY_MS = 4000;

function ChatResourceBody({
	workspaceId,
	tab,
	onOpenFile,
	landingChord,
	suggestionShortcuts,
	composerKeys,
	chatActions,
}: {
	workspaceId: string;
	tab: Extract<LayoutCenterTab, { kind: "chat" }>;
	onOpenFile: (path: string, line?: number) => void;
	landingChord: string;
	suggestionShortcuts: readonly SuggestionShortcut[];
	composerKeys: readonly string[];
	chatActions: readonly ChatAction[];
}) {
	const t = useT();
	const badgedActions = useBadgedChatActions(workspaceId, chatActions);
	const available = useAppStore((state) => state.sessions[tab.sessionId] !== undefined);
	const [stalled, setStalled] = useState(false);
	const [acpPickerOpen, setAcpPickerOpen] = useState(false);
	useEffect(() => {
		if (available) return;
		setStalled(false);
		const timer = setTimeout(() => setStalled(true), CHAT_RETRY_DELAY_MS);
		return () => clearTimeout(timer);
	}, [available, tab.sessionId]);
	if (available) {
		return (
			<ErrorBoundary
				label={t("shell.workbench.panel.chat")}
				reportId="chat"
				resetKeys={[workspaceId, tab.id]}
			>
				<Suspense fallback={<MissingResource kind="chat" />}>
					<ChatView
						sessionId={tab.sessionId}
						workspaceId={workspaceId}
						onOpenFile={onOpenFile}
						composerRightAction={
							<AcpModelPicker workspaceId={workspaceId} onOpenChange={setAcpPickerOpen} />
						}
						composerHoldOpen={acpPickerOpen}
						landingChord={landingChord}
						suggestionShortcuts={suggestionShortcuts}
						composerKeys={composerKeys}
						chatActions={badgedActions}
					/>
				</Suspense>
			</ErrorBoundary>
		);
	}
	const retry = () => {
		void hydrateChatResource(workspaceId, tab.sessionId)
			.then((installed) => {
				if (installed) return;
				const { state, current } = currentChatDestination(workspaceId, tab, undefined);
				if (
					current &&
					!state.removedWorkspaceIds[workspaceId] &&
					!state.deletedSessionsByWorkspace[workspaceId]?.[tab.sessionId]
				) {
					toast.error(
						t("shell.workbench.chatRestoreFailed"),
						t("shell.workbench.chatRestoreFailedTitle"),
					);
				}
			})
			.catch((error) => {
				const { state, current } = currentChatDestination(workspaceId, tab, undefined);
				if (
					current &&
					!state.removedWorkspaceIds[workspaceId] &&
					!state.deletedSessionsByWorkspace[workspaceId]?.[tab.sessionId]
				) {
					toast.error(errorText(error), t("shell.workbench.chatRestoreFailedTitle"));
				}
			});
	};
	if (!stalled) return <MissingResource kind="chat" />;
	return (
		<div className="flex h-full flex-col items-center justify-center gap-8 text-text-muted">
			<span className="tr-text-ui">{t("shell.workbench.chatRestoreSlow")}</span>
			<Button variant="outline" size="m" onClick={retry}>
				{t("common.retry")}
			</Button>
		</div>
	);
}

function ResourceTabResourceBody({
	workspaceId,
	tab,
}: {
	workspaceId: string;
	tab: Extract<LayoutCenterTab, { kind: "resource" }>;
}) {
	const t = useT();
	const hydrated = useAppStore((state) => state.sessions[tab.sessionId] !== undefined);
	const connected = useAppStore((state) => state.status === "connected");
	useEffect(() => {
		if (connected && !hydrated)
			void hydrateChatResource(workspaceId, tab.sessionId).catch(() => {});
	}, [connected, hydrated, workspaceId, tab.sessionId]);
	return (
		<ErrorBoundary
			label={t("shell.workbench.panel.resource")}
			reportId="resource_tab"
			resetKeys={[workspaceId, tab.id]}
		>
			<Suspense fallback={<MissingResource kind="resource" />}>
				<ResourceTabBody workspaceId={workspaceId} tab={tab} />
			</Suspense>
		</ErrorBoundary>
	);
}

function useTerminalReservation(workspaceId: string): void {
	const status = useAppStore((state) => state.status);
	const connectionGeneration = useAppStore((state) => state.connectionGeneration);
	const pendingIntent = useAppStore((state) =>
		state.layoutIntents.find(
			(intent): intent is Extract<LayoutIntent, { kind: "place-terminal" }> =>
				intent.kind === "place-terminal" &&
				intent.workspaceId === workspaceId &&
				state.terminalsByWorkspace[workspaceId]?.some(
					(tab) => tab.tabKey === intent.tabKey && tab.reservationPending,
				) === true,
		),
	);

	const pendingTabScope = useAppStore((state) =>
		pendingIntent
			? state.terminalsByWorkspace[workspaceId]?.find((tab) => tab.tabKey === pendingIntent.tabKey)
					?.scope
			: undefined,
	);

	useEffect(() => {
		if (!pendingIntent || status !== "connected" || connectionGeneration === 0) return;
		let current = true;
		void getTransport()
			.request("terminal.reserve", {
				workspaceId,
				tabKey: pendingIntent.tabKey,
				title: pendingIntent.title,
				...(pendingTabScope === "host" ? { scope: "host" } : {}),
			})
			.then(() => {
				const state = useAppStore.getState();
				if (
					!current ||
					!isConnectedGeneration(state, connectionGeneration) ||
					state.removedWorkspaceIds[workspaceId]
				) {
					return;
				}
				state.confirmTerminalReservation(workspaceId, pendingIntent.tabKey);
			})
			.catch((error) => {
				const state = useAppStore.getState();
				if (
					!current ||
					!isConnectedGeneration(state, connectionGeneration) ||
					state.removedWorkspaceIds[workspaceId]
				) {
					return;
				}
				const stillPending = state.terminalsByWorkspace[workspaceId]?.some(
					(tab) => tab.tabKey === pendingIntent.tabKey && tab.reservationPending,
				);
				if (!stillPending) return;
				state.rejectTerminalReservation(workspaceId, pendingIntent.tabKey);
				toast.error(errorText(error), t("shell.workbench.terminalCreateFailed"));
			});
		return () => {
			current = false;
		};
	}, [connectionGeneration, pendingIntent, pendingTabScope, status, workspaceId]);
}

function workbenchChromeShortcuts(keybindings: ResolvedKeybindings): WorkbenchChromeShortcuts {
	const keys = (id: string) => keybindingKeys(keybindings, id);
	return {
		hide: {
			left: keys("view.toggleLeft"),
			right: keys("view.toggleRight"),
			bottom: keys("view.toggleBottom"),
		},
		tools: { projects: keys("focus.projects"), files: keys("view.files") },
		terminal: keys("focus.terminal"),
	};
}

function suggestionShortcuts(keybindings: ResolvedKeybindings): SuggestionShortcut[] {
	return SUGGESTION_KEYS.send.map((send, index) => ({
		caps: keybindingKeys(keybindings, send),
		aria: keybindingAria(keybindings, send, SUGGESTION_KEYS.edit[index] ?? ""),
	}));
}

function FileTabDirtyDot({ workspaceId, tabId }: { workspaceId: string; tabId: string }) {
	const dirty = useAppStore((s) =>
		Boolean(
			s.tabsByWorkspace[workspaceId]?.some(
				(candidate) => candidate.kind === "file" && candidate.id === tabId && candidate.dirty,
			),
		),
	);
	if (!dirty) return null;
	return (
		<span
			aria-hidden="true"
			data-testid="file-tab-dirty-dot"
			className="m-4 block size-6 rounded-full bg-feedback-warning"
		/>
	);
}

export function WorkspaceWorkbench({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const reveal = useFileManagerReveal();
	const revealLabel = t(reveal.label);
	const revealOffline = reveal.state === "offline" ? t("panels.reveal.offline") : undefined;
	const revealHidden = reveal.state === "unsupported";
	const fileReveal = useMemo(
		() =>
			revealHidden
				? undefined
				: {
						label: revealLabel,
						unavailableReason: revealOffline,
						run: (path: string) => revealInFileManager(workspaceId, path),
					},
		[revealHidden, revealLabel, revealOffline, workspaceId],
	);
	const status = useAppStore((state) => state.status);
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const connectionGeneration = useAppStore((state) => state.connectionGeneration);
	const canRenameChat = useAppStore(selectCanRenameChat);
	const document = useAppStore((state) => state.layoutDocumentsByWorkspace[workspaceId]);
	const attention = useAppStore((state) => state.layoutAttentionByWorkspace[workspaceId]);
	const frame = useAppStore((state) => state.workbenchFrame);
	const projectionEpoch = useAppStore((state) => state.layoutProjectionEpoch);
	const layoutPreferences = useAppStore((state) => state.localLayoutPreferences);
	const workspace = useAppStore((state) => selectWorkspaceById(state, workspaceId));
	const contextProject = useAppStore(selectContextProject);
	const editorTabs = useAppStore((state) => state.tabsByWorkspace[workspaceId] ?? NO_EDITOR_TABS);
	const planSessionIds = useMemo(() => planSummarySessionIds(editorTabs), [editorTabs]);
	const chatStarting = useAppStore((state) => (state.chatStartsByWorkspace[workspaceId] ?? 0) > 0);
	const deletedSessions = useAppStore((state) => state.deletedSessionsByWorkspace[workspaceId]);
	const [pendingDirtyClose, setPendingDirtyClose] = useState<{
		tabId: string;
		name: string;
		proceed: () => void;
	} | null>(null);
	const terminalClose = useTerminalClose();
	const isChat = workspace != null && isChatWorkspace(workspace);
	const chatTitle = useAppStore((state) =>
		isChat
			? chatDisplayName(
					t,
					selectChatWorkspaceTitle(state, workspaceId),
					selectChatWorkspaceFirstPrompt(state, workspaceId),
				)
			: "",
	);
	const repositoryId = isChat ? null : workspaceId;
	const specs = useWorkspaceSpecs(repositoryId);
	const artifacts = useWorkspaceArtifacts(workspaceId);
	const artifactsUnseen = useAppStore((state) => selectArtifactsUnseen(state, workspaceId));
	const review = useWorkspaceReview(repositoryId);
	useLoadWorkspaceTurns(repositoryId);
	useIdleEditorPreload(workspaceId);
	const reviewComments = useAppStore((state) => state.reviewsByWorkspace[workspaceId]?.comments);
	const railChatTarget = useAppStore(
		useShallow((state) => selectRailChatTarget(state, workspaceId)),
	);
	const reviewDraftCount = useAppStore((state) => selectReviewDraftCount(state, workspaceId));
	const reviewFlagByPath = useMemo(() => reviewFlags(reviewComments), [reviewComments]);
	useEffect(() => {
		void ChatView.preload();
	}, []);
	const [focusRequest, setFocusRequest] = useState<LayoutTabFocusRequest | null>(null);
	const [newAcpGroupId, setNewAcpGroupId] = useState<string | null>(null);
	const acpSupported =
		status === "connected" && protocolVersion !== null && protocolVersion >= ACP_PROTOCOL_VERSION;
	const keybindings = useResolvedKeybindings();
	const [nativeShortcuts] = useState(hasNativeShortcuts);
	const chromeShortcuts = useMemo(() => workbenchChromeShortcuts(keybindings), [keybindings]);
	const landingChord = keybindingLabel(keybindings, "region.next");
	const chipShortcuts = useMemo(() => suggestionShortcuts(keybindings), [keybindings]);
	const composerKeys = useMemo(
		() => keybindingKeys(keybindings, "focus.composer", { browser: !nativeShortcuts }),
		[keybindings, nativeShortcuts],
	);
	const chatActions = useChatActions();
	const chatTabActions = useChatTabActions(workspaceId, chatActions);
	const railItems = useLeftRailItems();
	const requestRenameChat = useCallback(
		(sessionId: string, titleInput: string, currentTitle: string) => {
			const prepared = prepareChatTitle(titleInput);
			if ("reason" in prepared || prepared.title === currentTitle) return;
			void getTransport()
				.request("session.rename", { workspaceId, sessionId, title: prepared.title })
				.catch((error) => toast.error(errorText(error), t("shell.workbench.chatRenameFailed")));
		},
		[t, workspaceId],
	);
	const activeReviewedPath = useAppStore((state) => selectActiveReviewedPath(state, workspaceId));
	const readActiveReviewedPath = useCallback(
		() => selectActiveReviewedPath(useAppStore.getState(), workspaceId),
		[workspaceId],
	);
	const readAuxiliary = useCallback(() => {
		const state = useAppStore.getState();
		const layout = state.layoutDocumentsByWorkspace[workspaceId];
		const layoutAttention = state.layoutAttentionByWorkspace[workspaceId];
		return layout && layoutAttention
			? {
					reviewShowing: selectLayoutToolShowing(state, workspaceId, "review"),
					showingKey: showingAuxiliaryKey(layout, layoutAttention),
				}
			: { reviewShowing: false, showingKey: "" };
	}, [workspaceId]);
	const openChatFile = useCallback(
		(path: string, line?: number) => {
			if (line === undefined) void openFileInTab(workspaceId, path, "preview");
			else void openFileAtLine(workspaceId, path, { line }, "preview");
		},
		[workspaceId],
	);

	useWorkspaceLayoutState(workspaceId);

	useEffect(() => {
		if (!document) return;
		const state = useAppStore.getState();
		if (state.layoutDocumentsByWorkspace[workspaceId] !== document) return;
		const placed = new Set(
			collectAllGroups(document)
				.flatMap((group) => group.tabs)
				.map(layoutResourceIdentity),
		);
		const opening = new Set(
			state.layoutIntents.flatMap((intent) => {
				if (intent.workspaceId !== workspaceId || intent.kind !== "open") return [];
				const resource = toLayoutTab(intent.tab);
				return resource ? [layoutResourceIdentity(resource)] : [];
			}),
		);
		for (const tab of editorTabs) {
			const resource = toLayoutTab(tab);
			const identity = resource ? layoutResourceIdentity(resource) : null;
			if (identity && (placed.has(identity) || opening.has(identity))) continue;
			const latest = useAppStore.getState();
			if (latest.layoutDocumentsByWorkspace[workspaceId] !== document) return;
			const current = (latest.tabsByWorkspace[workspaceId] ?? []).find(
				(candidate) => candidate.id === tab.id,
			);
			const currentResource = current ? toLayoutTab(current) : null;
			if (
				!current ||
				!identity ||
				!currentResource ||
				layoutResourceIdentity(currentResource) !== identity
			) {
				continue;
			}
			if (current.kind === "chat") {
				latest.closeChatToHistory(current.sessionId, false, workspaceId, false);
			} else {
				latest.closeTab(current.id, false, false, workspaceId);
			}
		}
	}, [document, editorTabs, workspaceId]);

	const changeAttention = useCallback(
		(next: LayoutAttention) => {
			const state = useAppStore.getState();
			if (state.removedWorkspaceIds[workspaceId]) return;
			applyLayoutAttention(workspaceId, next);
			syncLegacySelectionFromAttention(workspaceId);
		},
		[workspaceId],
	);

	const commit = useCallback(
		(
			next: WorkspaceLayoutDocument,
			nextAttention?: LayoutAttention,
			panelsToRestore?: readonly LayoutAuxiliaryRegion[],
		) => {
			void commitWorkspaceLayout(workspaceId, next, {
				...(document ? { baseDocument: document } : {}),
				...(nextAttention ? { attention: nextAttention } : {}),
				...(panelsToRestore ? { panelsToRestore } : {}),
			}).catch(() => {});
		},
		[document, workspaceId],
	);

	useLegacySelectionAdapter(workspaceId, activeReviewedPath, readActiveReviewedPath, readAuxiliary);
	useDeletedChatPlacementReconciliation(workspaceId);
	useTerminalReservation(workspaceId);
	useLayoutIntentProcessing(workspaceId, commit, changeAttention, setFocusRequest);
	useWorkspaceChatCatalogReconciliation(workspaceId, commit);
	const { terminals } = useTerminalPlacementReconciliation(workspaceId, commit);
	useChatLocationReconciliation(workspaceId, changeAttention);
	useComposerFocusExpiry(workspaceId);

	useEffect(() => {
		if (!document || status !== "connected") return;
		if (useAppStore.getState().layoutDocumentsByWorkspace[workspaceId] !== document) return;
		let current = true;
		const cache = useAppStore.getState().tabsByWorkspace[workspaceId] ?? [];
		const cachedResources = new Set(
			cache.flatMap((item) => {
				const resource = toLayoutTab(item);
				return resource &&
					(resource.kind === "file" || resource.kind === "diff" || resource.kind === "changes")
					? [layoutResourceIdentity(resource)]
					: [];
			}),
		);
		for (const tab of collectAllGroups(document).flatMap((group) => group.tabs)) {
			if (tab.kind !== "file" && tab.kind !== "diff" && tab.kind !== "changes") continue;
			const identity = layoutResourceIdentity(tab);
			if (cachedResources.has(identity)) continue;
			if (tab.kind === "changes") {
				useAppStore
					.getState()
					.openTab(createChangesTab(workspaceId, tab.id, tab.name, tab.scope), "keep", false, {
						activate: false,
					});
				continue;
			}
			if (isFileComparison(tab)) {
				useAppStore
					.getState()
					.openTab(
						{ ...fileComparisonTab(workspaceId, tab.before, tab.path), id: tab.id },
						"keep",
						false,
						{ activate: false },
					);
				continue;
			}
			const cacheArrived = () =>
				(useAppStore.getState().tabsByWorkspace[workspaceId] ?? []).some((item) => {
					const resource = toLayoutTab(item);
					return resource !== null && layoutResourceIdentity(resource) === identity;
				});
			const currentPlacement = () => {
				const latest = useAppStore.getState().layoutDocumentsByWorkspace[workspaceId];
				return latest ? findPlacedResource(latest, tab) : null;
			};
			const loadedTick = selectWorkspaceTick(useAppStore.getState(), workspaceId);
			if (tab.kind === "file") {
				void getTransport()
					.request("fs.readFile", { workspaceId, path: tab.path })
					.then(({ content, meta }) => {
						const latest = useAppStore.getState();
						if (!current || !isConnectedGeneration(latest, connectionGeneration)) return;
						const placed = currentPlacement();
						if (placed?.kind !== "file" || cacheArrived()) return;
						useAppStore.getState().openTab(
							{
								kind: "file",
								id: placed.id,
								workspaceId,
								path: placed.path,
								name: placed.name,
								content,
								meta,
								loadedTick,
							},
							"keep",
							false,
							{ activate: false },
						);
					})
					.catch(() => {});
			} else {
				const loadedTarget = selectDiffTabTargetRef(useAppStore.getState(), {
					workspaceId,
					scope: tab.scope,
				});
				void getTransport()
					.request("git.diffFile", { workspaceId, path: tab.path, scope: tab.scope })
					.then(({ original, modified, meta, originalOid }) => {
						const latest = useAppStore.getState();
						if (!current || !isConnectedGeneration(latest, connectionGeneration)) return;
						const placed = currentPlacement();
						if (placed?.kind !== "diff" || isFileComparison(placed) || cacheArrived()) return;
						useAppStore.getState().openTab(
							{
								kind: "diff",
								id: placed.id,
								workspaceId,
								path: placed.path,
								scope: placed.scope,
								name: placed.name,
								original,
								modified,
								meta,
								originalOid,
								loadedTick,
								loadedTarget,
							},
							"keep",
							false,
							{ activate: false },
						);
					})
					.catch(() => {});
			}
		}
		return () => {
			current = false;
		};
	}, [connectionGeneration, document, status, workspaceId]);

	const terminalByKey = useMemo(
		() => new Map(terminals.map((tab) => [tab.tabKey, tab])),
		[terminals],
	);
	const pendingProjection = useMemo(
		() =>
			(document && attention) || !frame
				? null
				: emptyWorkspaceProjection(frame, workspaceProjectionReference(workspaceId)),
		[attention, document, frame, workspaceId],
	);
	const chatFirstPrompts = useAppStore(
		useShallow((state) => selectUnnamedChatFirstPrompts(state, workspaceId)),
	);
	const rendered = document && attention ? { document, attention } : pendingProjection;

	const renderResourceBody = useCallback(
		(tab: LayoutCenterTab | Extract<LayoutTab, { kind: "terminal" }>) => {
			if (tab.kind === "chat") {
				return (
					<ChatResourceBody
						workspaceId={workspaceId}
						tab={tab}
						onOpenFile={openChatFile}
						landingChord={landingChord}
						suggestionShortcuts={chipShortcuts}
						composerKeys={composerKeys}
						chatActions={chatActions}
					/>
				);
			}
			if (tab.kind === "acp-chat") {
				return (
					<AcpChatPane
						workspaceId={workspaceId}
						sessionId={tab.acpSessionId}
						tabId={tab.id}
						suggestionShortcuts={chipShortcuts}
					/>
				);
			}
			if (tab.kind === "db-query") {
				return (
					<DbQueryTab
						key={tab.id}
						workspaceId={workspaceId}
						tabId={tab.id}
						connectionId={tab.connectionId}
						{...(tab.initialSql ? { initialSql: tab.initialSql } : {})}
					/>
				);
			}
			if (tab.kind === "db-diagram") {
				return (
					<Suspense fallback={null}>
						<DbDiagramTab
							key={tab.id}
							workspaceId={workspaceId}
							tabId={tab.id}
							connectionId={tab.connectionId}
							{...(tab.schema ? { schema: tab.schema } : {})}
						/>
					</Suspense>
				);
			}
			if (tab.kind === "report") {
				return (
					<ErrorBoundary
						label={t("workbench.tool.reports")}
						reportId="report"
						resetKeys={[workspaceId, tab.id]}
					>
						<ReportTabPane
							key={tab.id}
							workspaceId={workspaceId}
							projectId={tab.projectId}
							reportId={tab.reportId}
							onDeleted={() => useAppStore.getState().closeTab(tab.id)}
						/>
					</ErrorBoundary>
				);
			}
			if (tab.kind === "presentation") {
				return (
					<ErrorBoundary
						label={t("workbench.tool.presentations")}
						reportId="presentation"
						resetKeys={[workspaceId, tab.id]}
					>
						<PresentationTabPane
							key={tab.id}
							workspaceId={workspaceId}
							projectId={tab.projectId}
							presentationId={tab.presentationId}
							initialPresenting={tab.startPresenting === true}
							onDeleted={() => useAppStore.getState().closeTab(tab.id)}
						/>
					</ErrorBoundary>
				);
			}
			if (tab.kind === "document") {
				if (deletedSessions?.[tab.sourceId]) return <MissingResource kind="plan" />;
				return (
					<ErrorBoundary
						label={t("shell.workbench.panel.plan")}
						reportId="plan"
						resetKeys={[workspaceId, tab.id]}
					>
						<Suspense fallback={<MissingResource kind="plan" />}>
							<PlanPane
								workspaceId={workspaceId}
								sessionId={tab.sourceId}
								landingChord={landingChord}
							/>
						</Suspense>
					</ErrorBoundary>
				);
			}
			if (tab.kind === "extension") {
				return <ExtensionPanelBody workspaceId={workspaceId} tab={tab} />;
			}
			if (tab.kind === "resource") {
				if (deletedSessions?.[tab.sessionId]) return <MissingResource kind="resource" />;
				return <ResourceTabResourceBody workspaceId={workspaceId} tab={tab} />;
			}
			if (tab.kind === "terminal") {
				const terminal = terminalByKey.get(tab.tabKey);
				const location = document ? findTabLocation(document, tab.id) : null;
				return (
					<ErrorBoundary
						label={t("shell.workbench.panel.terminal")}
						reportId="terminal"
						resetKeys={[workspaceId, tab.id]}
					>
						{terminal ? (
							<TerminalWorkbenchBody
								tab={terminal}
								onAdd={(scope) =>
									useAppStore
										.getState()
										.addTerminal(
											workspaceId,
											undefined,
											location?.groupId,
											location?.area,
											true,
											undefined,
											false,
											scope,
										)
								}
							/>
						) : (
							<MissingResource kind="terminal" />
						)}
					</ErrorBoundary>
				);
			}
			return <EditorResourceBody workspaceId={workspaceId} tab={tab} />;
		},
		[
			chatActions,
			chipShortcuts,
			composerKeys,
			deletedSessions,
			document,
			landingChord,
			openChatFile,
			t,
			terminalByKey,
			workspaceId,
		],
	);
	const renderTabBody = useCallback(
		(tab: LayoutCenterTab | Extract<LayoutTab, { kind: "terminal" }>) => (
			<Fragment key={workspaceId}>{renderResourceBody(tab)}</Fragment>
		),
		[renderResourceBody, workspaceId],
	);

	const toolBodies = useMemo<Record<LayoutToolId, ReactNode>>(() => {
		const bodies: Record<LayoutToolId, ReactNode> = {
			projects: (
				<QuietScrollArea
					data-testid="left-nav"
					className="h-full"
					viewportClassName="p-panel-inset"
				>
					<ProjectTree
						newWorkspaceShortcut={keybindingKeys(keybindings, "workspace.new", {
							browser: !nativeShortcuts,
						})}
						chatActions={chatActions}
					/>
				</QuietScrollArea>
			),
			specs: isChat ? (
				<ChatUnavailable />
			) : (
				<QuietScrollArea className="h-full" viewportClassName="p-panel-inset">
					<SpecsPanel workspaceId={workspaceId} failed={specs.failed} onRetry={specs.reload} />
				</QuietScrollArea>
			),
			files: <FilesPanel key={workspaceId} workspaceId={workspaceId} />,
			artifacts: (
				<ArtifactsPanel
					key={workspaceId}
					workspaceId={workspaceId}
					failed={artifacts.failed}
					onRetry={artifacts.reload}
				/>
			),
			review: isChat ? (
				<ChatUnavailable />
			) : (
				<ReviewPanel key={workspaceId} workspaceId={workspaceId} failed={review.failed} />
			),
			plan:
				railChatTarget?.kind === "pi" ? (
					<ErrorBoundary
						label={t("shell.workbench.panel.planRail")}
						reportId="plan_rail"
						resetKeys={[workspaceId, railChatTarget.sessionId]}
					>
						<Suspense fallback={<MissingResource kind="plan" />}>
							<PlanRailPane workspaceId={workspaceId} sessionId={railChatTarget.sessionId} />
						</Suspense>
					</ErrorBoundary>
				) : railChatTarget?.kind === "acp" ? (
					<ErrorBoundary
						label={t("shell.workbench.panel.planRail")}
						reportId="plan_rail"
						resetKeys={[workspaceId, railChatTarget.sessionId]}
					>
						<AcpPlanRailPane sessionId={railChatTarget.sessionId} />
					</ErrorBoundary>
				) : (
					<div
						data-testid="plan-rail-empty"
						className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui"
					>
						{t("shell.workbench.planRailEmpty")}
					</div>
				),
			emulator: <AndroidEmulatorPane key={workspaceId} workspaceId={workspaceId} />,
			browser: <BrowserPane key={workspaceId} workspaceId={workspaceId} />,
			sandboxTerminal: <SandboxTerminalPane key={workspaceId} workspaceId={workspaceId} />,
			runs: <RunsPane key={workspaceId} workspaceId={workspaceId} />,
			ssh: <SshPane key={workspaceId} workspaceId={workspaceId} />,
			database: <DatabasePane key={workspaceId} workspaceId={workspaceId} />,
			reports: <ReportsPane key={workspaceId} workspaceId={workspaceId} />,
			presentations: <PresentationsPane key={workspaceId} workspaceId={workspaceId} />,
			requests: <RequestsPane key={workspaceId} workspaceId={workspaceId} />,
			memory: <MemoryPane key={workspaceId} workspaceId={workspaceId} />,
			git: <GitPane key={workspaceId} workspaceId={workspaceId} />,
			debug: isChat ? (
				<ChatUnavailable />
			) : (
				<DebugPane key={workspaceId} workspaceId={workspaceId} />
			),
			context:
				railChatTarget?.kind === "pi" ? (
					<Suspense fallback={null}>
						<ContextRailPane
							workspaceId={workspaceId}
							sessionId={railChatTarget.sessionId}
							chatActions={chatActions}
						/>
					</Suspense>
				) : railChatTarget?.kind === "acp" ? (
					<AcpContextRailPane sessionId={railChatTarget.sessionId} />
				) : (
					<div
						data-testid="context-rail-empty"
						className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui"
					>
						{t("shell.workbench.contextRailEmpty")}
					</div>
				),
			resources:
				railChatTarget?.kind === "pi" ? (
					<Suspense fallback={null}>
						<ResourcesRailPane
							key={railChatTarget.sessionId}
							workspaceId={workspaceId}
							sessionId={railChatTarget.sessionId}
						/>
					</Suspense>
				) : railChatTarget?.kind === "acp" ? (
					<AcpResourcesRailPane
						key={railChatTarget.sessionId}
						sessionId={railChatTarget.sessionId}
					/>
				) : (
					<div
						data-testid="resources-rail-empty"
						className="flex h-full items-center justify-center p-16 text-text-subtle tr-text-ui"
					>
						{t("shell.workbench.resourcesRailEmpty")}
					</div>
				),
		};
		for (const tool of Object.keys(bodies) as LayoutToolId[]) {
			bodies[tool] = (
				<ErrorBoundary
					label={t("shell.workbench.panel.tool", { tool })}
					reportId={`${tool}_tool`}
					resetKeys={[workspaceId, tool]}
				>
					{bodies[tool]}
				</ErrorBoundary>
			);
		}
		return bodies;
	}, [
		artifacts.failed,
		artifacts.reload,
		chatActions,
		isChat,
		keybindings,
		nativeShortcuts,
		railChatTarget,
		review.failed,
		specs.failed,
		specs.reload,
		t,
		workspaceId,
	]);
	const [expandedTool, setExpandedTool] = useState<WindowableToolId | null>(null);
	const { detached, openWindow, dockWindow } = useDetachedTools(workspaceId);
	const renderToolBody = useCallback(
		(tool: LayoutToolId) => {
			if (isWindowableTool(tool)) {
				if (expandedTool === tool) {
					return <ToolSurfacePlaceholder mode="expanded" onRestore={() => setExpandedTool(null)} />;
				}
				if (detached.has(tool)) {
					return <ToolSurfacePlaceholder mode="detached" onRestore={() => dockWindow(tool)} />;
				}
			}
			return toolBodies[tool];
		},
		[detached, dockWindow, expandedTool, toolBodies],
	);
	const renderToolActions = useCallback(
		(tool: LayoutToolId) => {
			if (!isWindowableTool(tool)) return null;
			const isExpanded = expandedTool === tool;
			const isDetached = detached.has(tool);
			return (
				<ToolSurfaceActions
					expanded={isExpanded}
					detached={isDetached}
					onToggleExpand={() => {
						if (isDetached) dockWindow(tool);
						setExpandedTool((current) => (current === tool ? null : tool));
					}}
					onToggleWindow={() => {
						if (isDetached) {
							dockWindow(tool);
							return;
						}
						if (expandedTool === tool) setExpandedTool(null);
						openWindow(tool);
					}}
				/>
			);
		},
		[detached, dockWindow, expandedTool, openWindow],
	);

	const isDefault = workspace != null && isDefaultWorkspace(workspace);
	const isExternal = workspace != null && isExternalWorkspace(workspace);

	const startChat = useCallback(
		(groupId: string) => {
			const currentAttention = useAppStore.getState().layoutAttentionByWorkspace[workspaceId];
			if (!currentAttention) return;
			changeAttention({ ...currentAttention, lastFocusedCenterGroupId: groupId });
			void startChatInTab(workspaceId, { preferredGroupId: groupId });
		},
		[changeAttention, workspaceId],
	);

	const renderTabAdornment = useCallback(
		(tab: LayoutTab): ReactNode => {
			if (tab.kind === "chat") {
				return <ChatTabAttention workspaceId={workspaceId} sessionId={tab.sessionId} />;
			}
			if (tab.kind === "tool" && tab.tool === "artifacts" && artifactsUnseen) {
				return (
					<span
						aria-hidden="true"
						data-testid="artifacts-new-dot"
						className="m-4 block size-6 rounded-full bg-primary"
					/>
				);
			}
			if (tab.kind === "tool" && tab.tool === "review" && reviewDraftCount > 0) {
				return (
					<span
						data-testid="review-pending-badge"
						className="inline-flex min-w-16 items-center justify-center rounded-full bg-primary px-2 tr-text-label-pill text-text-on-primary"
					>
						{reviewDraftCount}
					</span>
				);
			}
			if (tab.kind !== "file" && tab.kind !== "diff") return null;
			const flag = reviewFlagForPaths(reviewFlagByPath, tabReviewPaths(tab));
			const flagNode = flag ? (
				<span
					data-testid="review-tab-flag"
					data-flag={flag}
					className={
						flag === "draft"
							? "shrink-0 tr-text-eyebrow text-primary"
							: "shrink-0 tr-text-eyebrow text-text-subtle"
					}
				>
					{t("shell.workbench.reviewFlag")}
				</span>
			) : null;
			if (tab.kind === "file") {
				return (
					<>
						<FileTabDirtyDot workspaceId={workspaceId} tabId={tab.id} />
						{flagNode}
					</>
				);
			}
			return flagNode;
		},
		[artifactsUnseen, reviewDraftCount, reviewFlagByPath, t, workspaceId],
	);

	const renderEmptyCenter = useCallback(
		(groupId: string): ReactNode => (
			<div
				data-testid="workspace-ready"
				className="flex h-full flex-col items-center justify-center gap-4 px-16 text-center"
			>
				<span className="tr-text-eyebrow text-text-muted">
					{isChat
						? t("panels.chats.title")
						: isDefault
							? t("shell.workbench.ready.defaultEyebrow")
							: isExternal
								? t("shell.workbench.ready.externalEyebrow")
								: t("shell.workbench.ready.worktreeEyebrow")}
				</span>
				{workspace && isChat ? (
					<h2 className="max-w-full truncate tr-title-entity text-text-default">{chatTitle}</h2>
				) : workspace ? (
					<>
						<h2 className="max-w-full truncate tr-title-entity text-text-default">
							{isDefault ? (contextProject?.name ?? workspaceName(t, workspace)) : workspace.name}
						</h2>
						<p className="flex max-w-full items-center gap-4 tr-text-metadata text-text-muted">
							<GitBranch className="size-14 shrink-0" />
							{isDefault || isExternal ? (
								<span className="truncate">
									{t("shell.workbench.ready.onBranch", { branch: workspace.branch })}
								</span>
							) : (
								<>
									<span className="truncate">{workspace.branch}</span>
									<span className="shrink-0 text-text-muted">
										{t("shell.workbench.ready.fromBase", { base: workspace.baseBranch })}
									</span>
								</>
							)}
						</p>
					</>
				) : null}
				<p className="mt-4 tr-text-ui text-text-muted">
					{isChat
						? t("panels.newWorkspace.descriptionChat")
						: isDefault
							? t("shell.workbench.ready.defaultDescription")
							: t("shell.workbench.ready.worktreeDescription")}
				</p>
				<Button
					variant="outline"
					size="m"
					iconLeft={MessageSquarePlus}
					loading={chatStarting}
					data-testid="start-chat"
					data-starting={chatStarting || undefined}
					disabled={chatStarting}
					onClick={() => startChat(groupId)}
					className="mt-4"
				>
					{chatStarting
						? t("shell.workbench.ready.startingChat")
						: t("shell.workbench.ready.newChat")}
				</Button>
			</div>
		),
		[
			chatStarting,
			chatTitle,
			contextProject,
			isChat,
			isDefault,
			isExternal,
			startChat,
			t,
			workspace,
		],
	);

	const renderCenterActions = useCallback(
		(groupId: string): ReactNode => (
			<>
				<WorkspaceChatHistory
					key={workspaceId}
					workspaceId={workspaceId}
					targetGroupId={groupId}
					{...(canRenameChat ? { onRenameChat: requestRenameChat } : {})}
				/>
				<IconButton
					variant="ghost"
					size="m"
					icon={SquareTerminal}
					label={t("shell.workbench.newTerminal")}
					data-testid="new-terminal"
					onClick={() => useAppStore.getState().addTerminal(workspaceId, undefined, groupId)}
					className="shrink-0 self-center"
				/>
				{acpSupported ? (
					<IconButton
						variant="ghost"
						size="m"
						icon={Robot}
						label={t("acp.chat.new.open")}
						data-testid="new-acp-chat"
						onClick={() => setNewAcpGroupId(groupId)}
						className="shrink-0 self-center"
					/>
				) : null}
			</>
		),
		[acpSupported, canRenameChat, requestRenameChat, t, workspaceId],
	);

	if (!rendered) {
		return (
			<div className="flex h-full items-center justify-center bg-container-content-bg tr-text-ui text-text-muted">
				{t("shell.workbench.restoringLayout")}
			</div>
		);
	}

	return (
		<div data-testid="workspace-workbench" data-layout-status="settled" className="contents">
			<AcpNewChatDialog
				open={newAcpGroupId !== null}
				onOpenChange={(open) => {
					if (!open) setNewAcpGroupId(null);
				}}
				workspaceId={workspaceId}
				targetGroupId={newAcpGroupId}
			/>
			{planSessionIds.map((sessionId) => (
				<PlanSummaryAutoDraft
					key={`plan-summary-draft:${workspaceId}:${sessionId}`}
					workspaceId={workspaceId}
					sessionId={sessionId}
				/>
			))}
			<Workbench
				workspaceId={workspaceId}
				worktreePath={workspace?.worktreePath ?? ""}
				document={rendered.document}
				attention={rendered.attention}
				maxSideGroups={layoutPreferences.maxSideGroups}
				maxBottomGroups={layoutPreferences.maxBottomGroups}
				projectionEpoch={projectionEpoch}
				{...(focusRequest ? { focusRequest } : {})}
				registerTabCommands={registerTabCommands}
				chromeShortcuts={chromeShortcuts}
				leftRailItems={railItems}
				renderTabBody={renderTabBody}
				renderTabAdornment={renderTabAdornment}
				{...(fileReveal ? { fileReveal } : {})}
				renderToolBody={renderToolBody}
				renderToolActions={renderToolActions}
				renderEmptyCenter={renderEmptyCenter}
				renderCenterActions={renderCenterActions}
				onCommit={commit}
				onAttentionChange={changeAttention}
				onUserNavigation={() => useAppStore.getState().noteNavigation(workspaceId)}
				readNavigationTick={() => selectWorkspaceNavTick(useAppStore.getState(), workspaceId)}
				{...(canRenameChat ? { onRenameChat: requestRenameChat } : {})}
				chatFirstPrompts={chatFirstPrompts}
				{...(chatTabActions ? { chatActions: chatTabActions } : {})}
				onRequestClose={(tab, prepare) => {
					if (tab.kind === "terminal") {
						const close = () => {
							const state = useAppStore.getState();
							if (state.removedWorkspaceIds[workspaceId]) return;
							const latest = state.layoutDocumentsByWorkspace[workspaceId];
							const prepared = prepare(latest);
							if (!latest || prepared.document !== latest) {
								void commitWorkspaceLayout(
									workspaceId,
									prepared.document,
									latest ? { baseDocument: latest } : {},
								).catch(() => {});
							}
							const finalState = useAppStore.getState();
							const finalDocument = finalState.layoutDocumentsByWorkspace[workspaceId];
							const finalAttention = finalState.layoutAttentionByWorkspace[workspaceId];
							prepared.onAccepted(
								finalDocument && finalAttention
									? { document: finalDocument, attention: finalAttention }
									: undefined,
							);
						};
						const terminal = terminalByKey.get(tab.tabKey);
						if (terminal) terminalClose.requestClose(terminal, close);
						else close();
						return;
					}
					const finishClose = () => {
						const latest = useAppStore.getState().layoutDocumentsByWorkspace[workspaceId];
						const prepared = prepare(latest);
						const closedIdentity = layoutResourceIdentity(tab);
						void commitWorkspaceLayout(
							workspaceId,
							prepared.document,
							latest ? { baseDocument: latest } : {},
						)
							.then(() => {
								const state = useAppStore.getState();
								const current = state.layoutDocumentsByWorkspace[workspaceId];
								if (
									current &&
									collectAllGroups(current)
										.flatMap((group) => group.tabs)
										.some((candidate) => layoutResourceIdentity(candidate) === closedIdentity)
								) {
									return;
								}
								const currentAttention = state.layoutAttentionByWorkspace[workspaceId];
								prepared.onAccepted(
									current && currentAttention
										? { document: current, attention: currentAttention }
										: undefined,
								);
								releaseClosedTab(workspaceId, tab);
							})
							.catch(() => {});
					};
					if (tab.kind === "file") {
						const fileTab = useAppStore
							.getState()
							.tabsByWorkspace[workspaceId]?.find(
								(candidate) => candidate.kind === "file" && candidate.id === tab.id,
							);
						if (fileTab?.kind === "file" && fileTab.dirty) {
							setPendingDirtyClose({ tabId: tab.id, name: tab.name, proceed: finishClose });
							return;
						}
					}
					finishClose();
				}}
				onNewChat={startChat}
				onNewTerminal={(groupId, area, options) =>
					useAppStore
						.getState()
						.addTerminal(
							workspaceId,
							undefined,
							groupId,
							area,
							true,
							undefined,
							options?.newPaneBelow === true,
							options?.scope,
						)
				}
				onGestureCanceled={() => toast.info(t("shell.workbench.gestureCanceled"))}
			/>
			{terminalClose.confirmation}
			<Dialog
				open={pendingDirtyClose !== null}
				onOpenChange={(open) => {
					if (!open) setPendingDirtyClose(null);
				}}
			>
				<DialogContent data-testid="dirty-file-close-dialog">
					<DialogHeader>
						<DialogTitle>
							{pendingDirtyClose
								? t("panels.filePane.unsavedCloseTitle", { name: pendingDirtyClose.name })
								: ""}
						</DialogTitle>
						<DialogDescription>
							{pendingDirtyClose
								? t("panels.filePane.unsavedCloseDescription", { name: pendingDirtyClose.name })
								: ""}
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setPendingDirtyClose(null)}>
							{t("common.cancel")}
						</Button>
						<Button
							variant="destructive"
							data-testid="dirty-file-close-discard"
							onClick={() => {
								const pending = pendingDirtyClose;
								setPendingDirtyClose(null);
								if (!pending) return;
								useAppStore.getState().revertFileTabDraft(workspaceId, pending.tabId);
								pending.proceed();
							}}
						>
							{t("panels.filePane.unsavedCloseDiscard")}
						</Button>
						<Button
							variant="primary"
							data-testid="dirty-file-close-save"
							onClick={() => {
								const pending = pendingDirtyClose;
								setPendingDirtyClose(null);
								if (!pending) return;
								void saveFileTab(workspaceId, pending.tabId).then((saved) => {
									if (saved) pending.proceed();
								});
							}}
						>
							{t("panels.filePane.unsavedCloseSave")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			{expandedTool ? (
				<ExpandedToolModal
					tool={expandedTool}
					onClose={() => setExpandedTool(null)}
					onOpenWindow={() => {
						const target = expandedTool;
						setExpandedTool(null);
						openWindow(target);
					}}
				>
					{toolBodies[expandedTool]}
				</ExpandedToolModal>
			) : null}
		</div>
	);
}
