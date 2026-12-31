import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import {
	buildRunGenerationPrompt,
	defaultRunsStore,
	parseRunGenerationResponse,
	RunGenerationParseError,
	RunsManager,
} from "../runs";

let hostRunsManager: RunsManager | null = null;

export function setHostRunsManager(manager: RunsManager): void {
	hostRunsManager = manager;
}

function getHostRunsManager(): RunsManager {
	if (!hostRunsManager) {
		hostRunsManager = new RunsManager({ store: defaultRunsStore() });
	}
	return hostRunsManager;
}

import type {
	Ack,
	AcpModelSelection,
	OpenBranchReview,
	Project,
	ReviewComment,
	ReviewFixDetails,
	ReviewSendResult,
	SettledRemovalResult,
	TemplateReadLocation,
	ThinkingLevel,
	WireModel,
	Workspace,
	WsMethodName,
	WsParams,
	WsResult,
} from "@thinkrail/contracts";
import {
	ACP_AUTH_PROTOCOL_VERSION,
	ACP_MODEL_CATALOG_PROTOCOL_VERSION,
	ACP_PROTOCOL_VERSION,
	ACP_START_TIMEOUT_PROTOCOL_VERSION,
	ACP_STORE_PROTOCOL_VERSION,
	ANDROID_EMULATOR_PROTOCOL_VERSION,
	ANDROID_STREAM_PROTOCOL_VERSION,
	ANTIGRAVITY_PACKAGE_SOURCE,
	BRANCH_STATUS_PROTOCOL_VERSION,
	BROWSER_DEVTOOLS_PROTOCOL_VERSION,
	DEFAULT_ACP_CLIENTS,
	FILE_EXECUTABLES_PROTOCOL_VERSION,
	GIT_WORKTREE_ACTIONS_PROTOCOL_VERSION,
	HTTP_REQUEST_LIMITS,
	isControlMessage,
	isModelExtraParamValues,
	isSpeechModel,
	OPENCODE_PACKAGE_SOURCE,
	PR_COMPARE_BODY_PROTOCOL_VERSION,
	PROVIDER_CONFIG_OPEN_PROTOCOL_VERSION,
	PROVIDER_CONFIG_PROTOCOL_VERSION,
	PROVIDER_MODELS_PROTOCOL_VERSION,
	RUNS_PROTOCOL_VERSION,
	SANDBOX_PROTOCOL_VERSION,
	WORKSPACE_SETTLE_PROTOCOL_VERSION,
	WORKSPACE_TOOLS_PROTOCOL_VERSION,
} from "@thinkrail/contracts";
import { CodedError } from "@thinkrail/shared/codedError";
import {
	type AcpSessionManager,
	type ClaudeAuthProbeResult,
	installAcpStoreAgent,
	installClaudeCliCompanion,
	listAcpStoreCatalog,
	probeClaudeCliStatus,
	uninstallAcpStoreAgent,
} from "../acp";
import {
	abortSession,
	acknowledgeCompletion,
	admissionContextFor,
	applyPiResourceTrust,
	cancelMcpProbe,
	clampThinkingForModel,
	clearQueueSession,
	compactSession,
	deleteSession,
	disableAnthropicExtraUsageWarning,
	disableSessionServerFallback,
	ensureSessionAttached,
	followUpSession,
	getContextBreakdown,
	getProviderConfig,
	getResourceHistoryPage,
	getSessionCommands,
	getSessionMessages,
	getSessionResources,
	getSessionStats,
	getSessionWorkspaceId,
	hasActivelyWorkingSession,
	hasBusySession,
	hasPendingInputSession,
	hasSession,
	isHostResourceId,
	isMcpLoginId,
	isPiSessionId,
	isSessionStateInitialized,
	listAvailableModels,
	listCustomEndpoints,
	listModelContextSettings,
	listProjectAliasSkillNames,
	listProviderModelDefinitions,
	listSessionStates,
	listSessions,
	listSkillCatalog,
	listSkillCommands,
	listSubagentCatalog,
	markWorkspaceRead,
	markWorkspaceUnread,
	notifyExtUi,
	nudgeSession,
	openModelsJson,
	PROJECT_SKILL_ROOTS,
	piPackagesRemove,
	prepareRunAttachments,
	probeCustomEndpoint,
	projectTrustSummary,
	promptSession,
	readBackgroundCommandOutput,
	readCacheWarmingSetting,
	readChildTranscript,
	rebuildPiRuntimeGeneration,
	refreshAvailableModels,
	refreshPiPackages,
	refreshSubagentConcurrency,
	refreshSubagentTools,
	reloadSessionResources,
	removeCustomEndpoint,
	removeQueuedSession,
	removeSession,
	removeWorkspaceSessions,
	renameSession,
	replyMcpProbe,
	resolveExtUi,
	respondToTool,
	runDraftGenerationWithAgent,
	type StageInput,
	saveCustomEndpoint,
	saveProviderConfig,
	saveProviderModelDefinitions,
	sendReviewFixToSession,
	setModelContextWindow,
	setSessionExtraParams,
	setSessionModel,
	setSessionThinkingLevel,
	steerSession,
	stopAllSubagents,
	stopBackgroundCommand,
	stopSubagent,
	writeCacheWarmingMode,
} from "../agent";
import {
	type AdditionalAnalyticsCapture,
	captureSurveyResponse,
	type ErrorReport,
	reportClientError,
	type SendMode,
	track,
} from "../analytics";
import { getAndroidEmulatorManager } from "../android";
import {
	discardArtifact,
	listArtifacts,
	prepareArtifactsDestination,
	removeWorkspaceArtifacts,
	restoreArtifact,
	withUserRemoval,
} from "../artifacts";
import {
	buildCommitMessageRequest,
	buildDbCopilotRequest,
	buildPrDescriptionPrompt,
	buildTtsTablesPrompt,
	buildVoiceCleanupRequest,
	cleanCommitMessage,
	cleanDbCopilotSql,
	cleanVoiceTranscript,
	cleanVoiceTranscriptOutput,
	generateDbCopilotSql,
	PR_DESCRIPTION_SYSTEM,
	parsePreparedTtsResponse,
	prepareTtsTablesText,
	suggestCommitMessage,
	suggestPrDescription,
	toPrDescription,
} from "../assist";
import {
	cancelLogin,
	connectJbcentral,
	detectAccounts,
	disconnectJbcentral,
	getAntigravityPackageInfo,
	getAntigravityProviderStatus,
	getJbcentralQuota,
	getOpencodePackageInfo,
	getOpencodeProviderStatus,
	getProviderStatus,
	invalidateAntigravityProbeCache,
	invalidateOpencodeProbeCache,
	jbcentralLogin,
	loginAntigravityCli,
	logoutAntigravityProvider,
	logoutProvider,
	refreshAntigravityProvider,
	refreshOpencodeProvider,
	resolveLogin,
	startLogin,
	startProxyJbcentral,
	updateJbcentral,
} from "../auth";
import {
	getPullRequest,
	listPullRequestAuthors,
	listPullRequests,
	providerFromRemoteUrl,
	pullRequestSizes,
} from "../branch-review";
import {
	activeBrowserUrl,
	browserEngineBack,
	browserEngineClearConsole,
	browserEngineClearNetwork,
	browserEngineConsoleLogs,
	browserEngineElements,
	browserEngineEvaluate,
	browserEngineForward,
	browserEngineHighlight,
	browserEngineKey,
	browserEngineNetworkLogs,
	browserEnginePointer,
	browserEngineReload,
	browserEngineReplyDialog,
	browserEngineScreenshot,
	browserEngineStatus,
	browserEngineStorage,
	browserEngineText,
	browserEngineWheel,
	browserSession,
	closeBrowserTab,
	fetchPageSnapshot,
	forgetBrowserSession,
	getBrowserPreferences,
	listDevServerPorts,
	navigateBrowser,
	openBrowserTab,
	resizeBrowserEngine,
	selectBrowserTab,
	setBrowserPreferences,
	startBrowserStream,
	stopBrowserStream,
} from "../browser";
import { deleteCapture, saveCapture } from "../captures";
import { forgetWorkspaceChanges, revertChange, undoChange } from "../changes";
import {
	clearDbHistory,
	compareDbSchemas,
	connectDb,
	deleteDbConnection,
	deleteDbSavedQuery,
	detectProjectDbConfigs,
	disconnectAllDatabases,
	disconnectDb,
	explainDbQuery,
	inspectDbSchema,
	listDbConnectionItems,
	listDbHistory,
	listDbSavedQueries,
	requireDbConnection,
	runDbQuery,
	sampleDbTable,
	saveDbConnection,
	saveDbSavedQuery,
	testDbConnection,
} from "../database";
import {
	continueDebugSession,
	evaluateDebugExpression,
	getDebugScopes,
	getDebugStackTrace,
	getDebugVariables,
	listDebugBreakpoints,
	listDebugState,
	pauseDebugSession,
	removeWorkspaceDebugSessions,
	resolveWorkspaceAutoDebug,
	restartDebugSession,
	runWorkspaceTargets,
	saveDebugConfigs,
	setDebugBreakpoints,
	startDebugSessions,
	stepIntoDebugSession,
	stepOutDebugSession,
	stepOverDebugSession,
	stopDebugSession,
} from "../debug";
import { selectDirectory } from "../dialog";
import {
	listAvailableEditors,
	openEditor,
	openWithDefaultApp,
	revealInFileManager,
	revealItemInFileManager,
} from "../editors";
import { hostEnvironmentStatus, updateHostEnvironment } from "../environment";
import {
	cancelFileExecutableAnalysisJob,
	clearFileExecutableOutput,
	createFileExecutableRule,
	deleteFileExecutableRule,
	detectWorkspaceExecutables,
	listFileExecutionContext,
	matchFileExecutables,
	removeWorkspaceFileExecutables,
	runFileExecutable,
	runFileExecutableAnalysis,
	startFileExecutableAnalysisJob,
	stopFileExecutable,
	updateFileExecutableRule,
} from "../executables";
import { createExtensionQueries, listExtensionCatalog } from "../extensions";
import {
	completeSurvey,
	confirmInAppSurvey,
	currentInAppSurvey,
	localizeSurvey,
	parseSurveySubmission,
	recordAcceptedMessage,
	refreshInAppSurvey,
	respondToInvitation,
	surveyIsCompleted,
	surveyResponse,
} from "../feedback";
import { fontsDir, listInstalledFonts, readUserFonts } from "../fonts";
import {
	copyWorktreeEntry,
	createWorktreeDir,
	createWorktreeFile,
	deleteWorktreeEntry,
	exportHtmlToPdf,
	moveWorktreeEntry,
	readDir,
	readFile,
	renameWorktreeEntry,
	resolveWorktreeEntry,
	resolveWorktreeFile,
	writeWorktreeFile,
} from "../fs";
import {
	canonicalPath,
	commitsAheadOf,
	countPushDivergence,
	countPushTargetDivergence,
	gitBlameFile,
	gitControlAbort,
	gitControlBranches,
	gitControlCherryPick,
	gitControlCommit,
	gitControlCreateBranch,
	gitControlDeleteBranch,
	gitControlDiff,
	gitControlDiscard,
	gitControlFetch,
	gitControlLog,
	gitControlMerge,
	gitControlPull,
	gitControlPush,
	gitControlRemoveWorktree,
	gitControlRenameBranch,
	gitControlResetSoft,
	gitControlRevert,
	gitControlShowCommit,
	gitControlStage,
	gitControlStashDrop,
	gitControlStashList,
	gitControlStashPop,
	gitControlStashPush,
	gitControlStatus,
	gitControlSwitchBranch,
	gitControlUnstage,
	gitDiffFile,
	gitFileHistory,
	gitStatus,
	ignoredPaths,
	listBranches,
	listCommits,
	originUrls,
	type PushTargetStatus,
	prefetchBranch,
	readWorkspaceChangelists,
	remoteRefOidAsync,
	writeWorkspaceChangelists,
} from "../git";
import { githubAuthStatus, githubRefresh } from "../github";
import { clampLimit, getHistoryIndex } from "../history";
import {
	clearHttpHistory,
	deleteSavedHttpRequest,
	executeHttpRequest,
	getHttpHistory,
	listHttpHistory,
	listSavedHttpRequests,
	saveHttpRequest,
} from "../httpRequests";
import { localesDir, readLocalLocales } from "../locales";
import { logger } from "../log";
import {
	clearCodeIndex,
	completeEditorCode,
	diagnoseEditorCode,
	editorHover,
	findEditorDefinition,
	findEditorImplementations,
	findEditorReferences,
	getCodeIndexStatus,
	getCodeIndexUsage,
	getRunningLspKeys,
	installLspServer,
	listLspCatalogResolved,
	reindexWorkspaceFile,
	removeProjectFromCodeIndex,
	resolveDocumentLinks,
	runWorkspaceIndex,
	uninstallLspServer,
} from "../lsp";
import {
	commitChecks,
	deleteRemoteBranch,
	mergePr,
	onBaseBranch,
	openPr,
	prDraftInput,
	previewPr,
	pushBranch,
	readyPr,
	reopenPr,
} from "../pr";
import {
	acknowledgeProjectSkills,
	cancelProjectClone,
	closeProject,
	createProject,
	initProject,
	inspectCloneDestination,
	inspectProjectPath,
	listProjects,
	moveProject,
	openProject,
	renameProject,
	setProjectGroupEnabled,
	setProjectSkillEnabled,
	setProjectTrust,
	startProjectClone,
} from "../projects";
import {
	addComment,
	buildReviewFixDetails,
	buildSendPackage,
	clearReview,
	deleteComment,
	fileReviewSession,
	getReviewSnapshot,
	markCommentsSent,
	markFileDone,
	REVIEW_LEVEL_KEY,
	removeWorkspaceReviews,
	reviewSessionKey,
	rollbackSend,
	sendableComments,
	updateComment,
} from "../reviews";
import {
	closeSandboxTerminal,
	openSandboxTerminal,
	resizeSandboxTerminal,
	sandboxContainerName,
	sandboxManager,
	sandboxTerminalStatus,
	writeSandboxTerminal,
} from "../sandbox";
import { findWorkspaceUsages, searchWorkspaceSymbols } from "../search";
import { getConfig, noteRecentModel, setSubagentEnabled, updateConfig } from "../settings";
import { evictSpecIndex, evictSpecRoot, projectHasSpecs, specGraph } from "../spec";
import { cancelSpeechInstall, installSpeech, removeSpeech } from "../speech";
import {
	clearSshAudit,
	deleteSshHost,
	execOnHost,
	listSshAudit,
	listSshHosts,
	listTunnelStatus,
	saveSshHost,
	startTunnel,
	stopTunnel,
	testHost,
} from "../ssh";
import {
	addPresentationSlide,
	annotateStudioImage,
	captureHttpRequestVisual,
	createPresentation,
	createReport,
	deletePresentation,
	deletePresentationSlide,
	deleteReport,
	deleteStudioMedia,
	exportPresentationToPdf,
	exportPresentationToPptx,
	exportReportToPdf,
	getPresentation,
	getReport,
	listPresentations,
	listReports,
	listStudioMedia,
	removeProjectStudioData,
	removeWorkspaceStudioData,
	reorderPresentationSlides,
	saveStudioMedia,
	updatePresentation,
	updatePresentationSlide,
	updateReport,
} from "../studio";
import {
	analyzeMemory,
	captureMemoryCheckpoint,
	killMonitoredProcess,
	listMemoryCheckpoints,
	systemResourceSnapshot,
} from "../system";
import {
	deleteTemplate,
	getTemplate,
	listTemplates,
	PROJECT_TEMPLATE_ROOT,
	saveTemplate,
	templateDirs,
} from "../templates";
import {
	attachTerminal,
	attachTerminalInSandbox,
	closeTerminalTab,
	closeWorkspaceTerminals,
	listTerminals,
	reserveTerminal,
	resizeTerminal,
	terminalAttachUsesSandbox,
	writeTerminal,
} from "../terminal";
import { readUserThemes, themesDir } from "../themes";
import {
	addTodo,
	approveTodoReview,
	countOpenTodos,
	generateTodoSummary,
	listTodos,
	removeSessionTodoWindows,
	removeTodo,
	requestTodoFix,
	rollbackTodoFix,
	settleChangeArtifacts,
	type TodoReviewRecord,
	updateTodo,
} from "../todos";
import {
	applyPronunciationDictionaries,
	cancelTtsModelDownload,
	clearPronunciationCache,
	deletePronunciationEntry,
	detectTtsHardware,
	evaluateTtsCompatibility,
	getCachedPreparedMessage,
	getPronunciationDictSnapshot,
	getTtsModelRuntime,
	hasHfTokenConfigured,
	isTtsModelInstalled,
	readTtsHostConfig,
	removeTtsModel,
	saveHfToken,
	savePreparedMessageAndDict,
	startTtsModelDownload,
	stopLocalTtsWorker,
	synthesizeLocalTts,
	TTS_CATALOG,
	upsertPronunciationEntry,
	writeTtsHostConfig,
} from "../tts";
import { forgetWorkspaceTurns, listTurns } from "../turns";
import { ensureWatch, notifyWorkspacePathsChanged, stopWatch } from "../watch";
import {
	assertNotChatsContainer,
	assertNotChatWorkspace,
	assertWorkspaceAcceptsInput,
	awaitWorkspaceCreation,
	type CreationHandoff,
	checkWorkspaceRemoval,
	clearWorkspaceSettledOverride,
	createWorkspace,
	dismissWorkspaceCreation,
	forgetWorkspace,
	getWorkspace,
	isChatsContainer,
	isChatsContainerId,
	isChatWorkspace,
	isChatWorkspaceId,
	listAllWorkspaceRecords,
	listExistingWorktrees,
	listWorkspaceCreations,
	listWorkspaceRecords,
	listWorkspaces,
	observedWorkspaceActivity,
	openExistingWorktree,
	previewRefPaths,
	reclaimWorktree,
	recordWorkspaceActivity,
	renameWorkspace,
	resolveWorkspacePath,
	retryWorkspaceCreation,
	settleWorkspace,
	setWorkspaceDiffBase,
	setWorkspaceReview,
	setWorkspaceSkillOverride,
	setWorkspaceSubagentMaxConcurrent,
	setWorkspaceSubagentsOverride,
	stageWorktreeRemoval,
	startWorkspaceCreation,
	unsettleWorkspace,
	workspaceDiffStats,
} from "../workspaces";
import { ackSend } from "./ackSend";
import { copyLocalAttachment } from "./attachments";
import { sessionProviderAnalytics } from "./authAnalytics";
import { startChatSession } from "./chatSession";
import {
	assertChatOpen,
	assertSessionDeletable,
	createChat,
	deleteChat,
	historyHiddenCwd,
	inspectChat,
	recoverChatSession,
	seesChats,
} from "./chats";
import { continuationStatus, startContinuation } from "./continuations";
import { extensionHostServices } from "./extensionHost";
import {
	extensionsBrowse,
	extensionsCheckUpdates,
	extensionsRemove,
	extensionsUpdate,
} from "./extensions";
import { nudgeBaseRefWorkspaces } from "./fsNudge";
import { buildHistoryScope } from "./historyScope";
import { provisionInitialTerminal } from "./initialTerminal";
import { dropLogin, recordLoginStart } from "./loginAnalytics";
import {
	mcpAdd,
	mcpApprove,
	mcpList,
	mcpLogin,
	mcpLogout,
	mcpReadLog,
	mcpReadOutput,
	mcpReconnect,
	mcpRemove,
	mcpRevokeToolGrant,
	mcpSetProjectOverride,
	mcpSetSessionOverride,
	mcpSetUserServer,
	mcpShareWithRepo,
	mcpTestConnection,
	mcpUpdate,
} from "./mcp";
import { resolveNewChatModel } from "./newChatModel";
import {
	packagesCheckUpdates,
	packagesInstall,
	packagesList,
	packagesRemove,
	packagesReveal,
	packagesSetResourceEnabled,
	packagesUpdate,
} from "./packages";
import { planReviewRunning } from "./planReviewQueue";
import {
	additionalCapture,
	captureAdditional,
	captureReviewCommentAdded,
	captureReviewCommentResolved,
	captureReviewCommentsSent,
	centralConnectOutcome,
	directoryPickOutcome,
	observePrAction,
	observeSetupAction,
	observeSetupRead,
	providerAvailability,
} from "./productAnalytics";
import {
	appendRuleFor,
	authoringTargetsFor,
	checkRepeat,
	createSkillFor,
	reloadAfterSave,
	reportRepeatHint,
} from "./repeatHint";
import { startPlanReview } from "./requestReview";
import { withChangeLock, withReviewLock } from "./reviewLock";
import { runObservation } from "./runAnalytics";
import { sandboxTargetForWorkspace } from "./sandboxTarget";
import { hostSearch, publishSearchText } from "./search";
import { trailingSingleFlight } from "./sessionStateList";
import {
	checkSettledRemoval,
	findWorkspaceReviewOutcome,
	reviewOpen,
	scheduleLifecyclePass,
	stampTerminalActivity,
} from "./settledLifecycle";
import { taskObservation } from "./taskAnalytics";
import { resolveTerminalPaths } from "./terminalPaths";
import {
	claimItemFix,
	clearChangesRequestedIfResolved,
	isItemUnderActiveReview,
	itemFixFindings,
	markClientStale,
	releaseItemFix,
	reviewDeliveryFailure,
} from "./todoReview";

const log = logger("host");

const extensionQueries = createExtensionQueries({
	isDisabled: (name) => getConfig().disabledExtensions.includes(name),
	services: extensionHostServices,
});

/** After a `disabledExtensions` change: stops and drops the query tables of the extensions now off. */
export function releaseDisabledExtensionQueries(): void {
	extensionQueries.releaseDisabled();
}

export interface RequestContext {
	clientKey: string;
	/** The socket's advertised protocol; absent for in-process callers, who speak the current one. */
	protocolVersion?: number;
	runHostUpdate?: () => void;
	resolveWorkspaceCwd?: (workspaceId: string) => string;
	acp?: AcpSessionManager;
}

type WsHandler<M extends WsMethodName> = (
	params: WsParams<M>,
	ctx: RequestContext,
) => WsResult<M> | Promise<WsResult<M>>;

type WsHandlers = { [M in WsMethodName]: WsHandler<M> };

async function archiveTeardown(
	ws: Workspace,
	reclaim: boolean,
	acp?: AcpSessionManager,
): Promise<void> {
	try {
		await acp?.removeWorkspace(ws.id);
		await removeWorkspaceDebugSessions(ws.id);
		removeWorkspaceFileExecutables(ws.id);
		await removeWorkspaceSessions(ws.id, ws.worktreePath);
		await settleChangeArtifacts(ws.id);
		if (reclaim) await reclaimWorktree(ws);
	} catch {
		log.warn(`workspace archive teardown failed for ${ws.id}`);
	}
}

function archiveWorkspace(id: string, reclaim = true, acp?: AcpSessionManager): Promise<void> {
	const ws = forgetWorkspace(id);
	if (!ws) return Promise.resolve();
	evictSpecIndex(ws.id);
	evictSpecRoot(ws.worktreePath);
	removeWorkspaceReviews(ws.id);
	forgetWorkspaceChanges(ws.id);
	forgetWorkspaceTurns(ws.id);
	forgetBrowserSession(ws.id);
	removeWorkspaceArtifacts(ws.id);
	removeWorkspaceStudioData(ws.id);
	stopWatch(ws.id);
	closeWorkspaceTerminals(ws.id);
	return archiveTeardown(ws, reclaim, acp);
}

function removeSettledWorkspace(
	id: string,
	seenActiveAt: number | undefined,
): Promise<SettledRemovalResult> {
	const known = Math.max(seenActiveAt ?? 0, observedWorkspaceActivity(id) ?? 0);
	return withChangeLock(id, async (): Promise<SettledRemovalResult> => {
		const current = () => listAllWorkspaceRecords().find((workspace) => workspace.id === id);
		const ws = current();
		if (!ws) return { removed: true };
		if (ws.kind === "default" || isChatWorkspace(ws)) return { removed: false, reason: "unsafe" };
		const changed = (record: Workspace, seen = known) =>
			record.settledOverride === "active" || (record.lastActiveAt ?? 0) > seen;
		if (changed(ws, seenActiveAt ?? 0)) return { removed: false, reason: "changed" };
		if (hasBusySession(id)) return { removed: false, reason: "running" };
		try {
			if (await hasPendingInputSession(sessionStateWorkspace(ws))) {
				return { removed: false, reason: "running" };
			}
		} catch (error) {
			log.warn(`could not verify pending input before removing workspace ${id}`, error);
			return { removed: false, reason: "unsafe" };
		}
		const review = await findWorkspaceReviewOutcome(ws, { fresh: true });
		const open = reviewOpen(review);
		if (open === null) return { removed: false, reason: "unsafe" };
		setWorkspaceReview(id, review.value, ws.branch);
		if (open) return { removed: false, reason: "changed" };
		await settleChangeArtifacts(id);
		const [check] = await checkWorkspaceRemoval([id]);
		if (check?.dirty !== 0 || check.unpushed !== 0 || check.movable !== true) {
			return { removed: false, reason: "unsafe" };
		}
		const latest = current();
		if (!latest) return { removed: true };
		if (latest.branch !== ws.branch || changed(latest))
			return { removed: false, reason: "changed" };
		if (hasBusySession(id)) return { removed: false, reason: "running" };
		const staged = await stageWorktreeRemoval(latest);
		if (!staged) return { removed: false, reason: "unsafe" };
		const after = current();
		const busy = hasBusySession(id);
		if (after && (busy || changed(after))) {
			if (!(await staged.restore())) {
				log.warn(`worktree was not restored after a cancelled removal of ${id}`);
			}
			return { removed: false, reason: busy ? "running" : "changed" };
		}
		if (!(await staged.discard())) {
			if (!(await staged.restore())) {
				log.warn(`worktree was not restored after a refused removal of ${id}`);
			}
			return { removed: false, reason: "unsafe" };
		}
		void archiveWorkspace(id, false);
		return { removed: true };
	});
}

async function sendUserMessage(
	mode: SendMode,
	sessionId: string,
	text: string,
	clientKey: string,
	operation: (stage: StageInput) => Promise<void>,
): Promise<{ ok: true }> {
	const workspaceId = getSessionWorkspaceId(sessionId);
	if (workspaceId !== undefined) assertWorkspaceAcceptsInput(workspaceId);
	const control = isControlMessage(text);
	const provider = control ? undefined : sessionProviderAnalytics(sessionId);
	await ackSend(runObservation.send(sessionId, control ? "internal" : "user", operation));
	if (provider) {
		track({
			name: "message_sent",
			params: { mode, provider: provider.provider, auth_method: provider.auth_method },
		});
		recordAcceptedMessage(clientKey);
	}
	return { ok: true };
}

function resolveFallbackAcpTarget(): AcpModelSelection | undefined {
	const cfg = getConfig();
	if (cfg.defaultAcp) return cfg.defaultAcp;
	const enabled = cfg.acpClients.find((client) => client.enabled);
	return enabled ? { clientId: enabled.id } : undefined;
}

const creationClients = new Map<string, string>();
let creationAcp: AcpSessionManager | null = null;

export function setWorkspaceCreationAcp(acp: AcpSessionManager | null): void {
	creationAcp = acp;
}

export const workspaceCreationHandoff: CreationHandoff = async (workspace, kickoff, origin) => {
	const clientKey = creationClients.get(workspace.id) ?? "";
	creationClients.delete(workspace.id);
	provisionInitialTerminal(workspace);
	if (!kickoff) return {};
	await ensureWatch(workspace.id, { prewarm: false });
	if (kickoff.acp) {
		if (!creationAcp) return { kickoffError: "ACP chat service is unavailable." };
		const acp = creationAcp;
		const snapshot = await acp.create(workspace.id, kickoff.acp.clientId);
		const acpSessionId = snapshot.summary.id;
		try {
			let activeSnapshot = snapshot;
			if (kickoff.acp.model) {
				const { configId, value } = kickoff.acp.model;
				const option = activeSnapshot.configOptions.find(
					(candidate) =>
						candidate.id === configId &&
						candidate.category === "model" &&
						candidate.options.some((choice) => choice.value === value),
				);
				if (!option) {
					throw new Error("The selected ACP model is not available.");
				}
				await acp.setConfigOption(workspace.id, acpSessionId, configId, value);
				if (kickoff.acp.effort && typeof acp.get === "function") {
					try {
						activeSnapshot = acp.get(workspace.id, acpSessionId);
					} catch {
						// Keep the initial snapshot if reading the updated one fails.
					}
				}
			}
			if (kickoff.acp.effort) {
				const { configId, value } = kickoff.acp.effort;
				const effortOption = activeSnapshot.configOptions.find(
					(candidate) =>
						candidate.id === configId &&
						candidate.category === "thought_level" &&
						candidate.options.some((choice) => choice.value === value),
				);
				if (effortOption && effortOption.currentValue !== value) {
					await acp.setConfigOption(workspace.id, acpSessionId, configId, value);
				}
			}
		} catch (err) {
			await acp.delete(workspace.id, acpSessionId).catch(() => {});
			return { kickoffError: err instanceof Error ? err.message : String(err) };
		}
		if (!kickoff.text && !kickoff.images?.length) return { acpSessionId };
		try {
			await acp.prompt(workspace.id, acpSessionId, kickoff.text, kickoff.images ?? []);
			return { acpSessionId };
		} catch (err) {
			return {
				acpSessionId,
				kickoffError: err instanceof Error ? err.message : String(err),
			};
		}
	}
	const internal = origin === "agent";
	const chat = await startChatSession(
		workspace,
		{
			...(kickoff.model ? { model: kickoff.model } : {}),
			...(kickoff.thinkingLevel ? { thinkingLevel: kickoff.thinkingLevel } : {}),
			...(kickoff.extraParams ? { extraParams: kickoff.extraParams } : {}),
		},
		{ pick: !internal },
	);
	const { sessionId } = chat;
	if (!kickoff.text && !kickoff.images?.length) return chat;
	let preflighted: () => void = () => {};
	const preflight = new Promise<void>((resolve) => {
		preflighted = resolve;
	});
	const send = (stage: StageInput) =>
		promptSession(sessionId, kickoff.text, kickoff.images, { onPreflight: preflighted, stage });
	const sent = internal
		? ackSend(runObservation.send(sessionId, "internal", send))
		: sendUserMessage("prompt", sessionId, kickoff.text, clientKey, send);
	sent.catch(() => {});
	try {
		await Promise.race([preflight, sent]);
		return chat;
	} catch (err) {
		return { ...chat, kickoffError: err instanceof Error ? err.message : String(err) };
	}
};

function revealDataFolder(dir: string) {
	mkdirSync(dir, { recursive: true });
	revealInFileManager(dir);
	return { ok: true } as const;
}

const REF_PREVIEW_ROOTS = [...PROJECT_SKILL_ROOTS, PROJECT_TEMPLATE_ROOT];

function knownProject(projectId: string): Project {
	const project = listProjects().find((candidate) => candidate.id === projectId);
	if (!project) throw new Error(`Unknown project: ${projectId}`);
	return project;
}

async function projectPreviewCwd(project: Project, baseRef: string | undefined): Promise<string> {
	const ref = baseRef?.trim();
	if (!ref) return project.path;
	return (await previewRefPaths(project, ref, REF_PREVIEW_ROOTS)) ?? project.path;
}

async function resolveTemplateReadDirs(params: TemplateReadLocation) {
	const { workspaceId, projectId } = params;
	if (workspaceId !== undefined && projectId !== undefined) {
		throw new Error("Template reads accept either workspaceId or projectId, not both");
	}
	if (workspaceId !== undefined) return templateDirs(getWorkspace(workspaceId).worktreePath);
	if (projectId === undefined) return templateDirs();
	return templateDirs(await projectPreviewCwd(knownProject(projectId), params.baseRef));
}

/** A chat without a project has no project to save into: its folder is private and trashed with it. */
function authoringCwd(
	location: { workspaceId?: string; projectId?: string },
	saving = false,
): { cwd?: string } {
	if (location.workspaceId !== undefined && location.projectId !== undefined) {
		throw new Error("Pass either workspaceId or projectId, not both");
	}
	if (location.workspaceId !== undefined) {
		const workspace = getWorkspace(location.workspaceId);
		return saving && isChatWorkspace(workspace) ? {} : { cwd: workspace.worktreePath };
	}
	if (location.projectId !== undefined) return { cwd: knownProject(location.projectId).path };
	return {};
}

function fireReviewPrompt(
	workspaceId: string,
	comments: readonly ReviewComment[],
	sessionId: string,
	pkg: string,
	capture: AdditionalAnalyticsCapture | null,
	send: typeof followUpSession = promptSession,
): void {
	const ids = comments.map((c) => c.id);
	let accepted = false;
	const rollback = reviewDeliveryFailure((err) => {
		if (accepted) return;
		rollbackSend(workspaceId, ids, sessionId);
		notifyExtUi(
			sessionId,
			`Review send failed: ${err instanceof Error ? err.message : String(err)}`,
			"error",
		);
	});
	void runObservation
		.send(sessionId, "internal", (stage) =>
			send(sessionId, pkg, undefined, {
				stage,
				onPreflightFailure: rollback,
				onPreflight: () => {
					accepted = true;
					captureReviewCommentsSent(capture, comments);
				},
			}),
		)
		.catch(rollback);
}

function fireTodoFixPrompt(
	p: { workspaceId: string; sessionId: string; id: string },
	pkg: string,
	details: ReviewFixDetails,
	previous: TodoReviewRecord | undefined,
	requested: TodoReviewRecord,
	findings: readonly ReviewComment[],
	capture: AdditionalAnalyticsCapture | null,
): void {
	const findingIds = findings.map((c) => c.id);
	const rollback = reviewDeliveryFailure((err) => {
		try {
			rollbackTodoFix(p, previous, requested);
		} finally {
			if (findingIds.length > 0) rollbackSend(p.workspaceId, findingIds, p.sessionId);
		}
		notifyExtUi(
			p.sessionId,
			`Fix request send failed: ${err instanceof Error ? err.message : String(err)}`,
			"error",
		);
	});
	void ackSend(
		runObservation.send(p.sessionId, "internal", (stage) =>
			sendReviewFixToSession(p.sessionId, pkg, details, {
				stage,
				onDropped: rollback,
				onDelivered: () => captureReviewCommentsSent(capture, findings),
			}),
		),
	)
		.then(() => {
			captureAdditional(capture, {
				name: "review_decided",
				params: { actor: "user", verdict: "changes_requested" },
			});
		}, rollback)
		.catch((err) => {
			log.warn("todo fix acknowledgement failed", err);
		})
		.finally(() => releaseItemFix(p.sessionId, p.id));
}

function reviewSendGroups(
	comments: ReviewComment[],
	sessionId: string | undefined,
): ReviewComment[][] {
	if (comments.length === 0) return [];
	if (sessionId) return [comments];
	const groups = new Map<string, ReviewComment[]>();
	for (const comment of comments) {
		const key = reviewSessionKey(comment);
		groups.set(key, [...(groups.get(key) ?? []), comment]);
	}
	return [...groups.values()];
}

async function sendToFileChat(
	workspaceId: string,
	comments: ReviewComment[],
	opts: { model?: WireModel; thinkingLevel?: ThinkingLevel; sessionId?: string },
	capture: AdditionalAnalyticsCapture | null,
): Promise<ReviewSendResult> {
	const ids = comments.map((c) => c.id);
	const pkg = await buildSendPackage(workspaceId, comments);
	const ws = getWorkspace(workspaceId);
	const first = comments[0];
	const path = first ? reviewSessionKey(first) : REVIEW_LEVEL_KEY;
	const existing = opts.sessionId ?? (await fileReviewSession(workspaceId, path));
	if (existing && (await ensureSessionAttached(existing, workspaceId, ws.worktreePath))) {
		await markCommentsSent(workspaceId, ids, existing);
		fireReviewPrompt(workspaceId, comments, existing, pkg, capture, followUpSession);
		return {
			sessionId: existing,
			model: null,
			thinkingLevel: "medium",
			reused: true,
		};
	}
	if (existing) {
		log.warn(
			`review ${workspaceId}: linked chat ${existing} is no longer on disk — starting a new review chat`,
		);
	}
	const created = await startChatSession(ws, opts);
	await markCommentsSent(workspaceId, ids, created.sessionId);
	fireReviewPrompt(workspaceId, comments, created.sessionId, pkg, capture);
	return { ...created, reused: false };
}

const sharedSessionStateList = trailingSingleFlight(() =>
	listSessionStates(listAllWorkspaceRecords().map(sessionStateWorkspace)),
);

function sessionStateWorkspace(workspace: Workspace) {
	return { id: workspace.id, projectId: workspace.projectId, cwd: workspace.worktreePath };
}

function repositoryProject(projectId: string) {
	const project = listProjects().find((candidate) => candidate.id === projectId);
	if (!project) throw new Error(`Unknown project: ${projectId}`);
	assertNotChatsContainer(project);
	return project;
}

function repositoryWorkspace(workspaceId: string, action: string): Workspace {
	const workspace = getWorkspace(workspaceId);
	assertNotChatWorkspace(workspace, action);
	return workspace;
}

function resourceCwd(workspaceId: string): string {
	try {
		return getWorkspace(workspaceId).worktreePath;
	} catch {
		throw new CodedError("RESOURCE_UNAVAILABLE", "Session resources unavailable");
	}
}

function resourceParams<K extends string>(params: unknown, keys: K[]): Record<K, string> {
	if (!params || typeof params !== "object" || Array.isArray(params))
		throw new Error("Invalid resource ids");
	if (Object.keys(params).some((key) => !keys.some((allowed) => allowed === key)))
		throw new Error("Invalid resource ids");
	const result = {} as Record<K, string>;
	for (const key of keys) {
		const value: unknown = Reflect.get(params, key);
		const sessionId = key === "sessionId" || key === "parentSessionId" || key === "childSessionId";
		if (typeof value !== "string" || !(sessionId ? isPiSessionId(value) : isHostResourceId(value)))
			throw new Error("Invalid resource ids");
		result[key] = value;
	}
	return result;
}

function resourceHistoryParams(params: unknown): WsParams<"session.resourceHistory"> {
	if (!params || typeof params !== "object" || Array.isArray(params))
		throw new Error("Invalid resource history request");
	const { kind, before, limit, ...scope } = params as Record<string, unknown>;
	const { workspaceId, sessionId } = resourceParams(scope, ["workspaceId", "sessionId"]);
	if (kind !== "command" && kind !== "subagent") throw new Error("Invalid resource history kind");
	if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1))
		throw new Error("Invalid resource history limit");
	const request: WsParams<"session.resourceHistory"> = {
		workspaceId,
		sessionId,
		kind,
		...(limit === undefined ? {} : { limit }),
	};
	if (before === undefined) return request;
	if (!before || typeof before !== "object" || Array.isArray(before))
		throw new Error("Invalid resource history cursor");
	const { at, id, ...extra } = before as Record<string, unknown>;
	if (
		Object.keys(extra).length > 0 ||
		typeof at !== "number" ||
		!Number.isFinite(at) ||
		typeof id !== "string" ||
		!(kind === "subagent" ? isPiSessionId(id) : isHostResourceId(id))
	)
		throw new Error("Invalid resource history cursor");
	return { ...request, before: { at, id } };
}

async function deliverToolResponse(
	sessionId: string,
	toolCallId: string,
	response: unknown,
): Promise<Ack> {
	if (!hasSession(sessionId)) throw new Error(`Unknown session: ${sessionId}`);
	if (response === undefined) throw new Error("A tool response must carry a value");
	await ackSend(respondToTool(sessionId, toolCallId, response));
	return { ok: true };
}

function invalidSurveyOnThrow<T>(build: () => T): T {
	try {
		return build();
	} catch {
		throw new CodedError("SURVEY_INVALID", "Invalid survey submission");
	}
}

function lspSandboxFor(workspaceId: string): { container: string } | undefined {
	const environment = sandboxManager().environmentForWorkspace(workspaceId);
	return environment ? { container: sandboxContainerName(environment) } : undefined;
}

const handlers: WsHandlers = {
	"project.open": (params) => observeSetupAction("project_open", () => openProject(params.path)),
	"project.inspect": (params) => inspectProjectPath(params.path),
	"project.init": (params) => observeSetupAction("project_init", () => initProject(params.path)),
	"project.create": (params) =>
		observeSetupAction("project_create", () =>
			createProject(params.parentPath, params.name, params.displayName),
		),
	"project.cloneDestination": (params) => ({
		path: inspectCloneDestination(params.parentPath, params.name),
	}),
	"project.clone": (params, ctx) => startProjectClone(params, ctx.clientKey),
	"project.cancelClone": (params, ctx) => {
		cancelProjectClone(params.operationId, ctx.clientKey);
		return { ok: true };
	},
	"project.list": (_params, ctx) =>
		observeSetupRead(
			() =>
				listProjects().filter(
					(project) => seesChats(ctx.protocolVersion) || !isChatsContainer(project),
				),
			(projects) => ({
				project_present: projects.some((project) => !isChatsContainer(project)) ? "yes" : "no",
			}),
		),
	"project.hasSpecs": (params) => {
		const { projectId } = params;
		const project = listProjects().find((p) => p.id === projectId);
		return { hasSpecs: project ? projectHasSpecs(project.path) : false };
	},
	"project.close": (params) => {
		const project = repositoryProject(params.id);
		closeProject(params.id);
		removeProjectFromCodeIndex(project.path);
		removeProjectStudioData(project.id);
		return { ok: true } as const;
	},
	"project.rename": (params) => {
		repositoryProject(params.id);
		return renameProject(params.id, params.name);
	},
	"project.move": (params) => {
		repositoryProject(params.id);
		repositoryProject(params.targetId);
		return moveProject(params.id, params.targetId, params.placement);
	},
	"project.setTrust": async (p) => {
		const project = repositoryProject(p.id);
		const acknowledged =
			p.trusted && project.trusted !== true
				? await listProjectAliasSkillNames(project.path)
				: undefined;
		const updated = setProjectTrust(p.id, p.trusted, acknowledged, {
			resources: p.resources === true,
		});
		const reloads = await applyPiResourceTrust(
			listWorkspaceRecords(p.id).map((workspace) => workspace.id),
		);
		const failed = Object.values(reloads).filter((disposition) => disposition === "failed").length;
		if (failed > 0) {
			throw new Error(
				`Trust was ${p.trusted ? "granted" : "revoked"}, but ${failed} open ${failed === 1 ? "chat" : "chats"} could not reload and still ${failed === 1 ? "runs" : "run"} with the previous trust — close or reload ${failed === 1 ? "it" : "them"}.`,
			);
		}
		return updated;
	},
	"workspace.create": async (p) => {
		const workspace = await observeSetupAction("worktree_create", () =>
			createWorkspace(p.projectId, p.name, p.baseRef),
		);
		if (p.sandbox) sandboxManager().setWorkspaceOverride(workspace.id, p.sandbox);
		return workspace;
	},
	"workspace.startCreate": (p, ctx) => {
		const creation = startWorkspaceCreation(p.projectId, {
			...(p.name ? { name: p.name } : {}),
			...(p.baseRef ? { baseRef: p.baseRef } : {}),
			...(p.kickoff ? { kickoff: p.kickoff } : {}),
		});
		if (p.sandbox) sandboxManager().setWorkspaceOverride(creation.id, p.sandbox);
		creationClients.set(creation.id, ctx.clientKey);
		void observeSetupAction("worktree_create", () => awaitWorkspaceCreation(creation.id)).catch(
			() => {},
		);
		return creation;
	},
	"workspace.listCreations": () => listWorkspaceCreations(),
	"workspace.retryCreation": (p, ctx) => {
		const creation = retryWorkspaceCreation(p.id);
		creationClients.set(creation.id, ctx.clientKey);
		return creation;
	},
	"workspace.dismissCreation": async (p) => {
		const dismissed = await dismissWorkspaceCreation(p.id);
		creationClients.delete(p.id);
		return dismissed;
	},
	"workspace.listExisting": (params) => {
		repositoryProject(params.projectId);
		return listExistingWorktrees(params.projectId);
	},
	"workspace.openExisting": async (p) => {
		return provisionInitialTerminal(
			await observeSetupAction("worktree_attach", () => openExistingWorktree(p.projectId, p.path)),
		);
	},
	"workspace.rename": (p) => {
		return renameWorkspace(p.id, p.name).workspace;
	},
	"workspace.resolvePath": async (p) => {
		const match = await resolveWorkspacePath(p.path);
		if (match) provisionInitialTerminal(getWorkspace(match.workspaceId));
		return match;
	},
	"workspace.list": async (p, ctx) => {
		if (!seesChats(ctx.protocolVersion) && isChatsContainerId(p.projectId)) return [];
		const rows = (
			await listWorkspaces(p.projectId, { includeDiffStats: p.includeDiffStats ?? true })
		).map((workspace) => ({ ...workspace, ...provisionInitialTerminal(workspace) }));
		void scheduleLifecyclePass(p.projectId).catch(() =>
			log.warn(`settled lifecycle pass failed for project ${p.projectId}`),
		);
		return rows;
	},
	"workspace.openReview": async (p, ctx) => {
		const ws = repositoryWorkspace(p.workspaceId, "reviewed");
		const fresh = shouldRefreshOpenReview(p.allowCached);
		const [outcome, divergence] = await Promise.all([
			findWorkspaceReviewOutcome(ws, { fresh }),
			// Only pay the network fetch on a fresh lookup (focus / explicit refresh), not a cached activation.
			countPushDivergence(ws.worktreePath, ws.branch, { fetch: fresh }),
		]);
		if (outcome.reliable) setWorkspaceReview(ws.id, outcome.value, ws.branch);
		const review = openReviewForClient(outcome.value, ctx.protocolVersion);
		if (!review) return review;
		const { details: _details, ...reference } = review;
		return {
			...reference,
			...(divergence && divergence.ahead > 0 ? { unpushedCommits: divergence.ahead } : {}),
			...(divergence && divergence.behind > 0 ? { behindCommits: divergence.behind } : {}),
		};
	},
	"workspace.branchStatus": async (p, ctx) => {
		const ws = repositoryWorkspace(p.workspaceId, "given a branch status");
		const fresh = shouldRefreshOpenReview(p.allowCached);
		const origin = await originUrls(ws.worktreePath);
		const splitPushUrl = origin.push !== origin.fetch ? origin.push : null;
		const [outcome, measured, aheadOfBase] = await Promise.all([
			findWorkspaceReviewOutcome(ws, { fresh }),
			(splitPushUrl
				? countPushTargetDivergence(ws.worktreePath, ws.branch, splitPushUrl)
				: countPushDivergence(ws.worktreePath, ws.branch, {
						fetch: fresh && p.skipFetch !== true,
					}).then(
						(divergence): PushTargetStatus =>
							divergence ? { published: true, ...divergence } : { published: false },
					)
			).catch(() => undefined),
			commitsAheadOf(ws.worktreePath, ws.baseBranch),
		]);
		if (outcome.reliable) setWorkspaceReview(ws.id, outcome.value, ws.branch);
		return {
			hasOrigin: origin.push !== null,
			provider: origin.push ? providerFromRemoteUrl(origin.push) : null,
			pushesElsewhere: splitPushUrl !== null,
			published:
				measured?.published ??
				(splitPushUrl
					? null
					: (await remoteRefOidAsync(ws.worktreePath, `origin/${ws.branch}`)) !== null),
			...(measured?.published && measured.ahead !== undefined && measured.behind !== undefined
				? { ahead: measured.ahead, behind: measured.behind }
				: {}),
			aheadOfBase,
			onBase: onBaseBranch(ws),
			review: openReviewForClient(outcome.value, ctx.protocolVersion),
		};
	},
	"workspace.push": async (p) => {
		repositoryWorkspace(p.workspaceId, "pushed");
		recordWorkspaceActivity(p.workspaceId);
		return pushBranch(p);
	},
	"workspace.deleteRemoteBranch": async (p) => {
		repositoryWorkspace(p.workspaceId, "pushed");
		recordWorkspaceActivity(p.workspaceId);
		await deleteRemoteBranch(p);
		return { ok: true } as const;
	},
	"workspace.settle": (params) => {
		const assertNotWorking = () => {
			if (hasActivelyWorkingSession(params.id)) throw new Error("Workspace has an active agent");
		};
		assertNotWorking();
		const initial = listAllWorkspaceRecords().find((row) => row.id === params.id);
		const seenActivity = Math.max(
			initial?.lastActiveAt ?? 0,
			observedWorkspaceActivity(params.id) ?? 0,
		);
		return withChangeLock(params.id, async () => {
			const current = getWorkspace(params.id);
			if (current.kind === "default") throw new Error("The Default workspace cannot be settled");
			assertNotChatWorkspace(current, "settled");
			const activityAdvanced = () => {
				const latest = listAllWorkspaceRecords().find((row) => row.id === params.id);
				return (
					!latest ||
					Math.max(latest.lastActiveAt ?? 0, observedWorkspaceActivity(params.id) ?? 0) >
						seenActivity
				);
			};
			assertNotWorking();
			if (activityAdvanced()) return current;
			let questions: Workspace["settledQuestions"];
			if (isSessionStateInitialized()) {
				const confirmed = await markWorkspaceRead(sessionStateWorkspace(current), {
					observedUnread: params.observedUnread ?? {},
					observedQuestions: params.observedQuestions ?? {},
					shouldCommit: () => {
						assertNotWorking();
						return !activityAdvanced();
					},
				});
				if (confirmed === null) return getWorkspace(params.id);
				questions = confirmed;
			}
			assertNotWorking();
			if (activityAdvanced()) return getWorkspace(params.id);
			return settleWorkspace(params.id, questions);
		});
	},
	"workspace.unsettle": (params) =>
		withChangeLock(params.id, async () => unsettleWorkspace(params.id)),
	"workspace.markUnread": (params) =>
		withChangeLock(params.id, async () => {
			const workspace = getWorkspace(params.id);
			const record = await markWorkspaceUnread(sessionStateWorkspace(workspace));
			if (record) clearWorkspaceSettledOverride(params.id);
			return { record };
		}),
	"workspace.markRead": async (params) => ({
		records: await markWorkspaceRead(sessionStateWorkspace(getWorkspace(params.id))),
	}),
	"workspace.remove": (params, ctx) => {
		try {
			const ws = getWorkspace(params.id);
			if (ws.worktreePath) removeProjectFromCodeIndex(ws.worktreePath);
		} catch {}
		void archiveWorkspace(params.id, true, ctx.acp);
		return { ok: true } as const;
	},
	"workspace.removalCheck": (params) => checkSettledRemoval(params.ids),
	"workspace.removeSettled": (params) => removeSettledWorkspace(params.id, params.lastActiveAt),
	"workspace.diffStats": (params) => workspaceDiffStats(params.id),
	"chat.create": (params) => createChat(params),
	"chat.delete": async (params) => {
		await deleteChat(params.workspaceId);
		return { ok: true } as const;
	},
	"chat.inspect": (params) => inspectChat(params.workspaceId),
	"chat.continue": (params) =>
		startContinuation(params.workspaceId, params.projectId, {
			...(params.baseRef ? { baseRef: params.baseRef } : {}),
			...(params.name ? { name: params.name } : {}),
			...(params.sessionId ? { sessionId: params.sessionId } : {}),
		}),
	"chat.continuationStatus": (params) => continuationStatus(params.operationId),
	"workspace.openIn": async (p) => {
		await openEditor(p.editor, getWorkspace(p.id).worktreePath);
		return { ok: true } as const;
	},
	"workspace.reveal": (params) => {
		revealInFileManager(getWorkspace(params.id).worktreePath);
		return { ok: true } as const;
	},
	"editor.list": () => listAvailableEditors(),
	"git.listBranches": (params) => {
		repositoryProject(params.projectId);
		return listBranches(params.projectId);
	},
	"git.prefetch": async (p) => {
		repositoryProject(p.projectId);
		const { ok, moved } = await prefetchBranch(p.projectId, p.ref);
		if (moved) nudgeBaseRefWorkspaces(p.projectId, p.ref);
		return { ok };
	},
	"pr.list": (params) =>
		listPullRequests(repositoryProject(params.projectId).path, {
			filter: params.filter,
			...(params.query ? { query: params.query } : {}),
			...(params.cursor ? { cursor: params.cursor } : {}),
		}),
	"pr.get": (params) => getPullRequest(repositoryProject(params.projectId).path, params.number),
	"pr.authors": (params) =>
		listPullRequestAuthors(repositoryProject(params.projectId).path, params.cursor),
	"pr.sizes": (params) =>
		pullRequestSizes(
			repositoryProject(params.projectId).path,
			Array.isArray(params.numbers) ? params.numbers : [],
		),
	"github.authStatus": () => githubAuthStatus(),
	"github.refresh": () => githubRefresh(),
	"pr.preview": (params, ctx) =>
		previewPr(
			params.sessionId && !params.source && !supportsBranchStatus(ctx.protocolVersion)
				? { ...params, source: "plan" }
				: params,
		),
	"pr.generate": async (params, ctx) => {
		const draft = await prDraftInput(params);
		const piBody = await suggestPrDescription(draft);
		if (piBody) return { body: piBody };
		const fallbackAcp = resolveFallbackAcpTarget();
		if (fallbackAcp && ctx.acp) {
			const promptText = buildPrDescriptionPrompt(draft);
			if (promptText) {
				const raw = await ctx.acp.runOneShotPrompt(params.workspaceId, {
					clientId: fallbackAcp.clientId,
					model: fallbackAcp.model,
					effort: fallbackAcp.effort,
					prompt: `${PR_DESCRIPTION_SYSTEM}\n\n${promptText}`,
				});
				if (raw) return { body: toPrDescription(raw) };
			}
		}
		return { body: null };
	},
	"pr.ready": async (p) => {
		recordWorkspaceActivity(p.workspaceId);
		await readyPr(p);
		return { ok: true } as const;
	},
	"pr.merge": (p) => {
		recordWorkspaceActivity(p.workspaceId);
		return mergePr(p);
	},
	"pr.reopen": async (p) => {
		recordWorkspaceActivity(p.workspaceId);
		await reopenPr(p);
		return { ok: true } as const;
	},
	"pr.open": async (p, ctx) => {
		recordWorkspaceActivity(p.workspaceId);
		const { branch, ...result } = await observePrAction(async () => {
			const opened = await openPr(p);
			if (
				opened.action === "compare" &&
				opened.omittedBody !== undefined &&
				ctx.protocolVersion !== undefined &&
				ctx.protocolVersion < PR_COMPARE_BODY_PROTOCOL_VERSION
			) {
				throw new Error(
					"Your branch was pushed, but the review page was not opened: the description is too long for the link and this client cannot show it separately. Copy or save your description before reloading ThinkRail, then try again.",
				);
			}
			return opened;
		}, p.source ?? "other");
		if (result.review) {
			setWorkspaceReview(
				p.workspaceId,
				{
					...result.review,
					state: "open",
					...(result.url ? { url: result.url } : {}),
				},
				branch,
			);
		}
		return result;
	},
	"dialog.selectDirectory": () =>
		observeSetupAction("directory_pick", selectDirectory, directoryPickOutcome),
	"fs.readDir": async (p) => {
		void ensureWatch(p.workspaceId);
		const nodes = readDir(p.workspaceId, p.path);
		const workspace = getWorkspace(p.workspaceId);
		if (isChatWorkspace(workspace)) return nodes;
		const ignored = await ignoredPaths(
			workspace.worktreePath,
			nodes.map((node) => node.path),
		);
		return ignored.size === 0
			? nodes
			: nodes.map((node) => (ignored.has(node.path) ? { ...node, gitignored: true } : node));
	},
	"fs.readFile": (p) => {
		void ensureWatch(p.workspaceId);
		return readFile(
			p.workspaceId,
			p.path,
			p.maxBytes === undefined ? {} : { maxBytes: p.maxBytes },
		);
	},
	"fs.writeFile": (p, ctx) => {
		void ensureWatch(p.workspaceId);
		return withChangeLock(p.workspaceId, async () => {
			const result = writeWorktreeFile(p.workspaceId, p.path, p.content, {
				...(p.expectedHash !== undefined ? { expectedHash: p.expectedHash } : {}),
				...(p.force ? { force: true } : {}),
			});
			const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
			if (workspaceRoot) reindexWorkspaceFile(workspaceRoot, p.path);
			notifyWorkspacePathsChanged(p.workspaceId, result.written);
			return { path: result.path, meta: result.meta };
		});
	},
	"editor.complete": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return [];
		const sandbox = lspSandboxFor(p.workspaceId);
		return completeEditorCode({
			workspaceRoot,
			path: p.path,
			text: p.text,
			line: p.line,
			character: p.character,
			...(p.triggerCharacter ? { triggerCharacter: p.triggerCharacter } : {}),
			...(sandbox ? { sandbox } : {}),
		});
	},
	"editor.diagnostics": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return [];
		const sandbox = lspSandboxFor(p.workspaceId);
		return diagnoseEditorCode({
			workspaceRoot,
			path: p.path,
			text: p.text,
			...(sandbox ? { sandbox } : {}),
		});
	},
	"lsp.list": () => listLspCatalogResolved(getRunningLspKeys()),
	"lsp.install": (p) => installLspServer(p.id, getRunningLspKeys()),
	"lsp.uninstall": (p) => uninstallLspServer(p.id, getRunningLspKeys()),
	"codeIndex.status": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) {
			return {
				workspaceRoot: "",
				phase: "idle" as const,
				filesIndexed: 0,
				filesTotal: 0,
				typesCount: 0,
				membersCount: 0,
				depsIndexed: 0,
				depsTotal: 0,
				sizeBytes: 0,
				updatedAt: 0,
			};
		}
		return getCodeIndexStatus(workspaceRoot);
	},
	"codeIndex.usage": () => getCodeIndexUsage(),
	"codeIndex.reindex": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (workspaceRoot) void runWorkspaceIndex(workspaceRoot, { force: true });
		return { ok: true };
	},
	"codeIndex.clear": (p, ctx) => {
		const workspaceRoot =
			p.workspaceId && ctx.resolveWorkspaceCwd ? ctx.resolveWorkspaceCwd(p.workspaceId) : undefined;
		return clearCodeIndex(p.scope, workspaceRoot, p.projectKey);
	},
	"ide.symbols": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return [];
		return searchWorkspaceSymbols(workspaceRoot, p.query, p.kind ?? "all", p.limit ?? 80);
	},
	"ide.usages": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return [];
		return findWorkspaceUsages(workspaceRoot, p.symbol, p.mode ?? "all", p.limit ?? 150);
	},
	"ide.definition": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return { locations: [], source: "index" as const };
		const sandbox = lspSandboxFor(p.workspaceId);
		return findEditorDefinition({ ...p, workspaceRoot, ...(sandbox ? { sandbox } : {}) });
	},
	"ide.references": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return { locations: [], source: "index" as const };
		const sandbox = lspSandboxFor(p.workspaceId);
		return findEditorReferences({ ...p, workspaceRoot, ...(sandbox ? { sandbox } : {}) });
	},
	"ide.implementations": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return { locations: [], source: "index" as const };
		const sandbox = lspSandboxFor(p.workspaceId);
		return findEditorImplementations({ ...p, workspaceRoot, ...(sandbox ? { sandbox } : {}) });
	},
	"ide.hover": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return null;
		const sandbox = lspSandboxFor(p.workspaceId);
		return editorHover({ ...p, workspaceRoot, ...(sandbox ? { sandbox } : {}) });
	},
	"ide.links": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return [];
		return resolveDocumentLinks(workspaceRoot, p.path, p.text);
	},
	"git.blame": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return [];
		return gitBlameFile(workspaceRoot, p.path);
	},
	"git.fileHistory": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return [];
		return gitFileHistory(workspaceRoot, p.path, p.limit ?? 25);
	},
	"git.commitChecks": (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return null;
		return commitChecks(workspaceRoot, p.sha);
	},
	"fs.createFile": (p) => {
		void ensureWatch(p.workspaceId);
		return withChangeLock(p.workspaceId, async () => {
			const result = createWorktreeFile(p.workspaceId, p.path, p.content ?? "");
			notifyWorkspacePathsChanged(p.workspaceId, result.written);
			return { path: result.path, meta: result.meta };
		});
	},
	"fs.createDir": (p) => {
		void ensureWatch(p.workspaceId);
		return withChangeLock(p.workspaceId, async () => {
			const result = createWorktreeDir(p.workspaceId, p.path);
			notifyWorkspacePathsChanged(p.workspaceId, result.written, { subtrees: true });
			return { path: result.path };
		});
	},
	"fs.copy": (p) => {
		void ensureWatch(p.destinationWorkspaceId);
		return withChangeLock(p.destinationWorkspaceId, async () => {
			prepareArtifactsDestination(p.destinationWorkspaceId, p.destinationDirectory);
			const { path, written } = await copyWorktreeEntry(p);
			notifyWorkspacePathsChanged(p.destinationWorkspaceId, written);
			return { path };
		});
	},
	"fs.delete": (p) => {
		void ensureWatch(p.workspaceId);
		return withChangeLock(p.workspaceId, async () => {
			const { path, directory } = await withUserRemoval(p.workspaceId, p.path, () =>
				deleteWorktreeEntry(p.workspaceId, p.path),
			);
			notifyWorkspacePathsChanged(p.workspaceId, [path], { subtrees: directory });
			return { ok: true } as const;
		});
	},
	"fs.rename": (p) => {
		void ensureWatch(p.workspaceId);
		return withChangeLock(p.workspaceId, async () => {
			const moved = await withUserRemoval(p.workspaceId, p.path, async () =>
				renameWorktreeEntry(p.workspaceId, p.path, p.name),
			);
			notifyWorkspacePathsChanged(p.workspaceId, [moved.from, ...moved.written], {
				subtrees: moved.directory,
			});
			return { path: moved.path };
		});
	},
	"fs.move": (p) => {
		void ensureWatch(p.sourceWorkspaceId);
		void ensureWatch(p.destinationWorkspaceId);
		const [first, second] =
			p.sourceWorkspaceId < p.destinationWorkspaceId
				? [p.sourceWorkspaceId, p.destinationWorkspaceId]
				: [p.destinationWorkspaceId, p.sourceWorkspaceId];
		const locked = <T>(operation: () => Promise<T>) =>
			first === second
				? withChangeLock(first, operation)
				: withChangeLock(first, () => withChangeLock(second, operation));
		return locked(async () => {
			prepareArtifactsDestination(p.destinationWorkspaceId, p.destinationDirectory);
			const moved = await withUserRemoval(p.sourceWorkspaceId, p.sourcePath, async () =>
				moveWorktreeEntry(p),
			);
			notifyWorkspacePathsChanged(p.sourceWorkspaceId, [moved.from], {
				subtrees: moved.directory,
			});
			notifyWorkspacePathsChanged(p.destinationWorkspaceId, moved.written);
			return { path: moved.path };
		});
	},
	"fs.reveal": (p) => {
		revealItemInFileManager(resolveWorktreeEntry(p.workspaceId, p.path).abs);
		return { ok: true };
	},
	"fs.openExternally": (p) => {
		openWithDefaultApp(resolveWorktreeFile(p.workspaceId, p.path));
		return { ok: true };
	},
	"fs.exportPdf": async (p, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(p.workspaceId);
		if (!workspaceRoot) return { ok: false, error: "INVALID_PATH" as const };
		const result = await exportHtmlToPdf({
			worktreeRoot: workspaceRoot,
			sourcePath: p.path,
			bodyHtml: p.bodyHtml,
			title: p.title,
		});
		if (result.ok && result.path) {
			notifyWorkspacePathsChanged(p.workspaceId, [result.path]);
		}
		return result;
	},
	"artifacts.list": (p) => {
		void ensureWatch(p.workspaceId);
		return listArtifacts(p.workspaceId);
	},
	"artifacts.restore": (p) =>
		withChangeLock(p.workspaceId, async () => {
			restoreArtifact(p.workspaceId, p.path);
			notifyWorkspacePathsChanged(p.workspaceId, [p.path]);
			return { ok: true } as const;
		}),
	"artifacts.discard": async (p) => {
		await discardArtifact(p.workspaceId, p.path);
		return { ok: true } as const;
	},
	"spec.graph": (p) => {
		void ensureWatch(p.workspaceId);
		return specGraph(p.workspaceId);
	},
	"todo.list": (p) => {
		if (p.opened)
			captureAdditional(additionalCapture(), {
				name: "plan_opened",
				params: { surface: p.opened },
			});
		return listTodos(p);
	},
	"todo.add": async (p) => {
		const capture = additionalCapture();
		const result = await addTodo(p);
		captureAdditional(capture, {
			name: "plan_item_added",
			params: { surface: p.surface ?? "chat" },
		});
		return result;
	},
	"todo.update": async (p) => {
		const observeCompletion = taskObservation.begin(p.workspaceId, p.sessionId);
		const result = await updateTodo(p);
		if (p.status === "done") await observeCompletion();
		return result;
	},
	"todo.remove": (p) => removeTodo(p, () => isItemUnderActiveReview(p.sessionId, p.id)),
	"todo.review": (params) => {
		const capture = additionalCapture();
		const result = approveTodoReview(params);
		captureAdditional(capture, {
			name: "review_decided",
			params: { actor: "user", verdict: "approved" },
		});
		return result;
	},
	"todo.startReview": async (p) => {
		const ws = getWorkspace(p.workspaceId);
		if (!(await ensureSessionAttached(p.sessionId, p.workspaceId, ws.worktreePath)))
			throw new Error("This plan's chat is no longer on disk — can't review.");
		if (!startPlanReview(p.workspaceId, p.sessionId, p.id))
			throw new Error("This step is already being reviewed.");
		return { ok: true };
	},
	"todo.reviewAll": async (p) => {
		const ws = getWorkspace(p.workspaceId);
		if (!(await ensureSessionAttached(p.sessionId, p.workspaceId, ws.worktreePath)))
			throw new Error("This plan's chat is no longer on disk — can't review.");
		const plan = await listTodos({ workspaceId: p.workspaceId, sessionId: p.sessionId });
		const items = [
			...plan.todos,
			...plan.groups.flatMap((g) => g.todos),
			...(plan.adoptedCommits ?? []),
		];
		const targets = items.filter((it) => {
			const r = it.review;
			return (
				r !== undefined &&
				!(r.state === "reviewed" && (r.unreviewedShas?.length ?? 0) === 0) &&
				r.reviewing !== true
			);
		});
		const started = targets.filter((it) => startPlanReview(p.workspaceId, p.sessionId, it.id));
		if (started.length === 0 && planReviewRunning(p.workspaceId, p.sessionId))
			return { ok: true, total: 0, alreadyRunning: true };
		return { ok: true, total: started.length };
	},
	"todo.generateSummary": (params) => generateTodoSummary(params),
	"todo.requestFix": async (p) => {
		const capture = additionalCapture();
		if (!claimItemFix(p.sessionId, p.id))
			throw new Error(`A fix request is already active for ${p.id}.`);
		try {
			const ws = getWorkspace(p.workspaceId);
			if (!(await ensureSessionAttached(p.sessionId, p.workspaceId, ws.worktreePath))) {
				throw new Error("This plan's chat is no longer on disk — can't send the fix request.");
			}
			const prepared = await withReviewLock(p.workspaceId, async () => {
				const request = requestTodoFix(p);
				try {
					const reviewId = (await getReviewSnapshot(p.workspaceId)).review.id;
					const findings = await itemFixFindings(p);
					const details = buildReviewFixDetails({
						itemId: p.id,
						itemTitle: request.itemTitle,
						reviewId,
						note: p.feedback.trim(),
						comments: findings,
					});
					if (findings.length === 0) return { ...request, fixText: request.pkg, details, findings };
					const fixText = `${request.pkg}\n\n${await buildSendPackage(p.workspaceId, findings)}`;
					await markCommentsSent(
						p.workspaceId,
						findings.map((c) => c.id),
						p.sessionId,
					);
					return { ...request, fixText, details, findings };
				} catch (error) {
					rollbackTodoFix(p, request.previous, request.requested);
					throw error;
				}
			});
			try {
				fireTodoFixPrompt(
					p,
					prepared.fixText,
					prepared.details,
					prepared.previous,
					prepared.requested,
					prepared.findings,
					capture,
				);
			} catch (error) {
				if (prepared.findings.length > 0)
					rollbackSend(
						p.workspaceId,
						prepared.findings.map((c) => c.id),
						p.sessionId,
					);
				rollbackTodoFix(p, prepared.previous, prepared.requested);
				throw error;
			}
			return { ok: true } as const;
		} catch (error) {
			releaseItemFix(p.sessionId, p.id);
			throw error;
		}
	},
	"git.status": (p) => {
		void ensureWatch(p.workspaceId);
		return gitStatus(p.workspaceId, p.scope);
	},

	"git.diffFile": (p) => {
		void ensureWatch(p.workspaceId);
		return gitDiffFile(p.workspaceId, p.path, p.scope);
	},
	"git.listCommits": (params) => listCommits(params.workspaceId),
	"workspace.turns": (p) => {
		getWorkspace(p.workspaceId);
		return { turns: listTurns(p.workspaceId) };
	},
	"change.revert": (p) => {
		void ensureWatch(p.workspaceId);
		return withChangeLock(p.workspaceId, async () => ({ receipt: await revertChange(p) }));
	},
	"change.undo": (p) => {
		void ensureWatch(p.workspaceId);
		return withChangeLock(p.workspaceId, async () => ({ receipt: await undoChange(p) }));
	},
	"terminal.reserve": (p) => {
		getWorkspace(p.workspaceId);
		return { tab: reserveTerminal(p.workspaceId, p.tabKey, p.title, p.scope) };
	},
	"terminal.attach": (p, ctx) => {
		return terminalAttachUsesSandbox(p.workspaceId, p.tabKey, p.scope)
			? attachTerminalInSandbox(p.workspaceId, p.tabKey, ctx.clientKey, p)
			: attachTerminal(p.workspaceId, p.tabKey, ctx.clientKey, p);
	},
	"terminal.list": (params) => ({
		tabs: listTerminals(params.workspaceId),
	}),
	"terminal.write": (p, ctx) => {
		const workspaceId = writeTerminal(p.id, p.data, ctx.clientKey, assertWorkspaceAcceptsInput);
		stampTerminalActivity(workspaceId, p.data);
		return { ok: true } as const;
	},
	"terminal.resize": (p, ctx) => {
		resizeTerminal(p.id, p.cols, p.rows, ctx.clientKey);
		return { ok: true } as const;
	},
	"terminal.close": (p) => {
		return closeTerminalTab(p.workspaceId, p.tabKey, p.force ?? false);
	},
	"terminal.resolvePaths": async (p, ctx) => ({
		targets: await resolveTerminalPaths(p.id, p.candidates, ctx.clientKey),
	}),
	"skill.list": async (params) => {
		const project = knownProject(params.projectId);
		return listSkillCommands(
			await projectPreviewCwd(project, params.baseRef),
			admissionContextFor(project, {}, getConfig().otherAgentSkills),
		);
	},
	"skills.state": (params) => {
		const { workspaceId } = params;
		const ws = getWorkspace(workspaceId);
		const project = listProjects().find((p) => p.id === ws.projectId);
		return listSkillCatalog(
			ws.worktreePath,
			admissionContextFor(project, ws.skillOverrides ?? {}, getConfig().otherAgentSkills),
		);
	},
	"subagent.setEnabled": (p) => {
		setSubagentEnabled(p?.name, p?.enabled);
		return { ok: true };
	},
	"subagent.list": (p) => {
		if (p.workspaceId === undefined) return listSubagentCatalog();
		const ws = getWorkspace(p.workspaceId);
		const project = listProjects().find((candidate) => candidate.id === ws.projectId);
		const admission = admissionContextFor(
			project,
			ws.skillOverrides ?? {},
			getConfig().otherAgentSkills,
		);
		return listSubagentCatalog(ws.worktreePath, admission.piResourceTrusted);
	},
	"extension.list": () => listExtensionCatalog(new Set(getConfig().disabledExtensions)),
	"extension.query": (p) => extensionQueries.query(p),
	"packages.list": (p) => packagesList(p),
	"packages.install": (p) => packagesInstall(p),
	"packages.remove": (p) => packagesRemove(p),
	"packages.update": (p) => packagesUpdate(p),
	"packages.checkUpdates": (p) => packagesCheckUpdates(p),
	"packages.setResourceEnabled": (p) => packagesSetResourceEnabled(p),
	"packages.reveal": (p) => packagesReveal(p),
	"extensions.remove": (p) => extensionsRemove(p),
	"extensions.update": (p) => extensionsUpdate(p),
	"extensions.checkUpdates": (p) => extensionsCheckUpdates(p),
	"extensions.browse": (p) => extensionsBrowse(p),
	"locales.list": () => readLocalLocales(),
	"locales.reveal": () => revealDataFolder(localesDir()),
	"themes.list": () => readUserThemes(),
	"themes.reveal": () => revealDataFolder(themesDir()),
	"fonts.list": () => readUserFonts(),
	"attachments.copyLocal": (p) => copyLocalAttachment(p.workspaceId, p.path),
	"fonts.installed": () => listInstalledFonts(),
	"fonts.reveal": () => revealDataFolder(fontsDir()),
	"speech.install": (p) => {
		if (!isSpeechModel(p.model)) throw new Error("unknown voice model");
		installSpeech(p.model);
		return { ok: true };
	},
	"speech.cancelInstall": () => {
		cancelSpeechInstall();
		return { ok: true };
	},
	"speech.remove": async () => {
		await removeSpeech();
		return { ok: true };
	},
	"tts.status": () => {
		const hardware = detectTtsHardware();
		const hasHfToken = hasHfTokenConfigured();
		const config = readTtsHostConfig();
		const models = TTS_CATALOG.map((spec) => {
			const compat = evaluateTtsCompatibility(spec, hardware);
			const runtime = getTtsModelRuntime(spec.id);
			return {
				id: spec.id,
				name: spec.name,
				org: spec.org,
				hfUrl: spec.hfUrl,
				hfRepo: spec.hfRepo,
				requiresHfToken: Boolean(spec.requiresHfToken),
				languages: spec.languages,
				multilingualNote: spec.multilingualNote,
				quantization: spec.quantization,
				diskMb: spec.diskMb,
				avgRamMb: spec.avgRamMb,
				minRamGb: spec.minRamGb,
				recommendedRamGb: spec.recommendedRamGb,
				prefersGpu: spec.prefersGpu,
				speakers: spec.speakers,
				...(spec.speakerLabels ? { speakerLabels: spec.speakerLabels } : {}),
				license: spec.license,
				installCommand: spec.installCommand,
				installed: isTtsModelInstalled(spec.id),
				downloadState: runtime.downloadState,
				...(runtime.downloadPhase ? { downloadPhase: runtime.downloadPhase } : {}),
				...(runtime.downloadProgress !== undefined
					? { downloadProgress: runtime.downloadProgress }
					: {}),
				...(runtime.downloadFile ? { downloadFile: runtime.downloadFile } : {}),
				...(runtime.downloadedBytes !== undefined
					? { downloadedBytes: runtime.downloadedBytes }
					: {}),
				...(runtime.totalBytes !== undefined ? { totalBytes: runtime.totalBytes } : {}),
				...(runtime.completedFiles !== undefined ? { completedFiles: runtime.completedFiles } : {}),
				...(runtime.totalFiles !== undefined ? { totalFiles: runtime.totalFiles } : {}),
				...(runtime.downloadError ? { downloadError: runtime.downloadError } : {}),
				...(runtime.needsHfToken ? { needsHfToken: true } : {}),
				compatibility: compat.level,
				compatibilityReason: compat.reason,
			};
		});
		return { hasHfToken, config, hardware, models };
	},
	"tts.setConfig": (params) => {
		return writeTtsHostConfig(params);
	},
	"tts.downloadModel": async (params) => {
		return startTtsModelDownload(params.id);
	},
	"tts.cancelDownload": (params) => {
		cancelTtsModelDownload(params.id);
		return { ok: true };
	},
	"tts.setHfToken": (params) => {
		const hasHfToken = saveHfToken(params.token);
		return { ok: true, hasHfToken };
	},
	"tts.synthesize": async (params) => {
		const base = params.baseUrl.replace(/\/+$/, "");
		const url = base.endsWith("/audio/speech")
			? base
			: base.endsWith("/v1")
				? `${base}/audio/speech`
				: `${base}/v1/audio/speech`;
		const headers: Record<string, string> = { "content-type": "application/json" };
		if (params.apiKey?.trim()) {
			headers.authorization = `Bearer ${params.apiKey.trim()}`;
		}
		const response = await fetch(url, {
			method: "POST",
			headers,
			body: JSON.stringify({
				model: params.model,
				voice: params.voice,
				input: params.input,
				response_format: "mp3",
			}),
			signal: AbortSignal.timeout(45_000),
		});
		if (!response.ok) {
			const body = await response.text().catch(() => "");
			throw new Error(`TTS provider error (${response.status}): ${body.slice(0, 200)}`);
		}
		const bytes = new Uint8Array(await response.arrayBuffer());
		return {
			audioBase64: Buffer.from(bytes).toString("base64"),
			mimeType: response.headers.get("content-type") || "audio/mpeg",
		};
	},
	"tts.synthesizeLocal": async (params) => {
		return synthesizeLocalTts(params);
	},
	"tts.cancelSynthesis": () => {
		stopLocalTtsWorker();
		return { ok: true };
	},
	"tts.prepareTables": async (params, ctx) => {
		const rawText = params.text.trim();
		if (!rawText) return { text: "" };
		// 1. Check 24h persistent message cache first (0 tokens).
		const cached = getCachedPreparedMessage(rawText);
		if (cached) return { text: cached };
		// 2. Apply local 24h pronunciation dictionaries in <1 ms.
		const dictApplied = applyPronunciationDictionaries(rawText);
		if (params.acp && ctx.acp && params.workspaceId) {
			try {
				const raw = await ctx.acp.runOneShotPrompt(params.workspaceId, {
					clientId: params.acp.clientId,
					model: params.acp.model,
					effort: params.acp.effort,
					prompt: buildTtsTablesPrompt(dictApplied),
				});
				const parsed = parsePreparedTtsResponse(raw ?? "", dictApplied);
				savePreparedMessageAndDict(rawText, parsed.text, parsed);
				return { text: parsed.text };
			} catch {
				return { text: dictApplied };
			}
		}
		const prepared = await prepareTtsTablesText({
			text: dictApplied,
			model: params.model,
			thinking: params.thinking,
		});
		if (prepared) {
			savePreparedMessageAndDict(rawText, prepared.text, prepared);
			return { text: prepared.text };
		}
		return { text: dictApplied };
	},
	"tts.dictList": () => {
		return getPronunciationDictSnapshot();
	},
	"tts.dictUpsert": (params) => {
		return upsertPronunciationEntry(params.dict, params.term, params.spoken);
	},
	"tts.dictDelete": (params) => {
		return deletePronunciationEntry(params.dict, params.term);
	},
	"tts.dictClear": (params) => {
		return clearPronunciationCache(params.scope);
	},
	"tts.removeModel": async (params) => {
		await removeTtsModel(params.id);
		return { ok: true };
	},
	"speech.cleanTranscript": async (params, ctx) => {
		const fallback = params.text.trim();
		if (!fallback) return { text: "" };
		if (params.acp && ctx.acp && params.workspaceId) {
			const built = buildVoiceCleanupRequest({ text: fallback });
			if (!built) return { text: fallback };
			try {
				const raw = await ctx.acp.runOneShotPrompt(params.workspaceId, {
					clientId: params.acp.clientId,
					model: params.acp.model,
					effort: params.acp.effort,
					prompt: `${built.system}\n\n${built.prompt}`,
				});
				return { text: (raw ? cleanVoiceTranscriptOutput(raw) : null) ?? fallback };
			} catch {
				return { text: fallback };
			}
		}
		const cleaned = await cleanVoiceTranscript({
			text: fallback,
			model: params.model,
			thinking: params.thinking,
		});
		return { text: cleaned ?? fallback };
	},
	"project.acknowledgeSkills": (p) => {
		repositoryProject(p.id);
		return acknowledgeProjectSkills(p.id, p.names);
	},
	"project.setSkillEnabled": (p) => {
		repositoryProject(p.id);
		return setProjectSkillEnabled(p.id, p.name, p.enabled);
	},
	"project.aliasSkills": (params) => {
		const { projectId } = params;
		const project = listProjects().find((p) => p.id === projectId);
		if (!project) throw new Error(`Unknown project: ${projectId}`);
		return listProjectAliasSkillNames(project.path);
	},
	"project.trustSummary": (params) => {
		const { projectId } = params;
		const project = listProjects().find((p) => p.id === projectId);
		if (!project) throw new Error(`Unknown project: ${projectId}`);
		return projectTrustSummary(project.path);
	},
	"project.setGroupEnabled": (p) => {
		repositoryProject(p.id);
		return setProjectGroupEnabled(p.id, p.group, p.enabled);
	},
	"project.skills": (params) => {
		const { projectId } = params;
		const project = listProjects().find((p) => p.id === projectId);
		if (!project) throw new Error(`Unknown project: ${projectId}`);
		return listSkillCatalog(
			project.path,
			admissionContextFor(project, {}, getConfig().otherAgentSkills),
		);
	},
	"workspace.setSkillOverride": (p) => {
		return setWorkspaceSkillOverride(p.id, p.name, p.override);
	},
	"workspace.setSubagentsOverride": (p) => {
		const workspace = setWorkspaceSubagentsOverride(p.id, p.override);
		refreshSubagentTools(p.id);
		return workspace;
	},
	"workspace.setSubagentMaxConcurrent": (p) => {
		const workspace = setWorkspaceSubagentMaxConcurrent(p.id, p.value);
		refreshSubagentConcurrency(p.id);
		return workspace;
	},
	"workspace.setDiffBase": (p) => {
		return setWorkspaceDiffBase(p.id, p.ref);
	},
	"workspace.watchReady": (p) => {
		return ensureWatch(p.workspaceId, { prewarm: p.prewarm === true });
	},
	"session.reloadResources": async (params) => {
		await reloadSessionResources(params.sessionId);
		return { ok: true } as const;
	},
	"session.create": async (p) => {
		const ws = getWorkspace(p.workspaceId);
		if (isChatWorkspace(ws)) {
			const { workspace: _workspace, ...created } = await recoverChatSession(ws.id, p);
			return created;
		}
		return startChatSession(ws, p, { pick: true });
	},
	"session.prompt": (p, ctx) => {
		return sendUserMessage("prompt", p.sessionId, p.text, ctx.clientKey, (stage) =>
			promptSession(p.sessionId, p.text, p.images, { stage }),
		);
	},
	"session.steer": (p, ctx) => {
		return sendUserMessage("steer", p.sessionId, p.text, ctx.clientKey, (stage) =>
			steerSession(p.sessionId, p.text, p.images, { stage }),
		);
	},
	"session.followUp": (p, ctx) => {
		return sendUserMessage("follow_up", p.sessionId, p.text, ctx.clientKey, (stage) =>
			followUpSession(p.sessionId, p.text, p.images, { stage }),
		);
	},
	"session.clearQueue": (p) => clearQueueSession(p.sessionId, p.requireTextOnly),
	"session.removeQueued": (p) => removeQueuedSession(p.sessionId, p.kind, p.index),
	"session.abort": async (p) => {
		const stopping = abortSession(p.sessionId, p.restoreQueue);
		if (p.restoreQueue) runObservation.clearQueue(p.sessionId);
		const restoredQueue = await stopping;
		return {
			ok: true,
			...(restoredQueue ? { restoredQueue } : {}),
		} as const;
	},
	"session.dispose": async (params) => {
		const { sessionId } = params;
		await removeSession(sessionId);
		runObservation.forget(sessionId);
		taskObservation.forget(sessionId);
		return { ok: true } as const;
	},
	"session.delete": async (p) => {
		assertSessionDeletable(p.workspaceId);
		await deleteSession(p.sessionId, p.workspaceId, getWorkspace(p.workspaceId).worktreePath);
		await removeSessionTodoWindows(p);
		return { ok: true } as const;
	},
	"session.rename": async (p) => {
		await renameSession(
			p.sessionId,
			p.workspaceId,
			getWorkspace(p.workspaceId).worktreePath,
			p.title,
		);
		return { ok: true } as const;
	},
	"session.setModel": async (p) => {
		noteRecentModel(await setSessionModel(p.sessionId, p.model));
		return { ok: true } as const;
	},
	"session.disableServerFallback": (p) => disableSessionServerFallback(p.sessionId),
	"session.setThinkingLevel": (p) => {
		setSessionThinkingLevel(p.sessionId, p.level);
		return { ok: true } as const;
	},
	"session.setExtraParams": async (p) => {
		if (!isModelExtraParamValues(p.extraParams)) {
			throw new Error("Invalid extra parameters");
		}
		return setSessionExtraParams(p.sessionId, p.extraParams);
	},
	"session.compact": async (p) => {
		await compactSession(p.sessionId, p.instructions);
		return { ok: true } as const;
	},
	"session.getStats": (params) => getSessionStats(params.sessionId),
	"session.getContextBreakdown": (params) => getContextBreakdown(params.sessionId),
	"session.getCommands": (params) => getSessionCommands(params.sessionId),
	"session.list": async (params, ctx) => {
		const { workspaceId } = params;
		if (!seesChats(ctx.protocolVersion) && isChatWorkspaceId(workspaceId)) {
			throw new Error(`Unknown workspace: ${workspaceId}`);
		}
		const summaries = await listSessions(workspaceId, getWorkspace(workspaceId).worktreePath);
		return summaries.map((summary) => {
			try {
				return {
					...summary,
					openTodos: countOpenTodos({ workspaceId, sessionId: summary.sessionId }),
				};
			} catch {
				return summary;
			}
		});
	},
	"session.stateList": async (_params, ctx) => {
		const records = await sharedSessionStateList();
		return seesChats(ctx.protocolVersion)
			? records
			: records.filter((record) => !isChatWorkspaceId(record.workspaceId));
	},
	"session.acknowledgeCompletion": (p) => {
		return acknowledgeCompletion(p.sessionId, p.completionId);
	},
	"session.nudge": async (p) => {
		const workspace = getWorkspace(p.workspaceId);
		const attachedWorkspaceId = getSessionWorkspaceId(p.sessionId);
		if (
			(attachedWorkspaceId !== undefined && attachedWorkspaceId !== p.workspaceId) ||
			(attachedWorkspaceId === undefined &&
				!(await ensureSessionAttached(p.sessionId, p.workspaceId, workspace.worktreePath)))
		) {
			throw new Error(`Unknown session: ${p.sessionId}`);
		}
		if (!isControlMessage(p.text)) throw new Error("Session nudge must be a control message");
		const nudge = nudgeSession(p.sessionId, p.text, p.images);
		if (nudge.disposition !== "needs_input") {
			await ackSend(runObservation.send(p.sessionId, "internal", nudge.send));
		}
		return { disposition: nudge.disposition };
	},
	"session.activityList": () => [],
	"session.getMessages": (p) => {
		return getSessionMessages(p.sessionId, p.workspaceId, getWorkspace(p.workspaceId).worktreePath);
	},
	"mcp.list": (params) => mcpList(params),
	"mcp.add": (params) => mcpAdd(params),
	"mcp.update": (params) => mcpUpdate(params),
	"mcp.remove": (params) => mcpRemove(params),
	"mcp.setProjectOverride": (params) => mcpSetProjectOverride(params),
	"mcp.revokeToolGrant": (params) => mcpRevokeToolGrant(params),
	"mcp.setSessionOverride": (params) => mcpSetSessionOverride(params),
	"mcp.approve": (params) => mcpApprove(params),
	"mcp.shareWithRepo": (params) => mcpShareWithRepo(params),
	"mcp.setUserServer": (params) => mcpSetUserServer(params),
	"mcp.reconnect": (params) => mcpReconnect(params),
	"mcp.login": (params, ctx) => mcpLogin(params, ctx.clientKey),
	"mcp.logout": (params, ctx) => mcpLogout(params, ctx.clientKey),
	"mcp.readOutput": (params) => mcpReadOutput(params),
	"mcp.readLog": (params) => mcpReadLog(params),
	"mcp.testConnection": (params, ctx) => mcpTestConnection(params, ctx.clientKey),
	"android.avds.list": () => getAndroidEmulatorManager().listAvds(),
	"android.emulator.status": () => getAndroidEmulatorManager().status(),
	"android.emulator.start": (params) =>
		getAndroidEmulatorManager().start(params.avdName, {
			...(params.performanceMode ? { performanceMode: params.performanceMode } : {}),
			...(params.displayMode ? { displayMode: params.displayMode } : {}),
		}),
	"android.emulator.stop": () => getAndroidEmulatorManager().stop(),
	"android.emulator.details": () => getAndroidEmulatorManager().details(),
	"android.emulator.screen": () => getAndroidEmulatorManager().screenshot(),
	"android.emulator.tap": async (params) => {
		await getAndroidEmulatorManager().tap(params.x, params.y);
		return { ok: true };
	},
	"android.emulator.type": async (params) => {
		await getAndroidEmulatorManager().typeText(params.text);
		return { ok: true };
	},
	"android.emulator.swipe": async (params) => {
		await getAndroidEmulatorManager().swipe(
			params.x1,
			params.y1,
			params.x2,
			params.y2,
			params.durationMs,
		);
		return { ok: true };
	},
	"android.emulator.installApk": async (params, ctx) => {
		const workspaceRoot = ctx.resolveWorkspaceCwd?.(params.workspaceId);
		if (!workspaceRoot) throw new Error("Android APK installation requires an active workspace.");
		await getAndroidEmulatorManager().installApk(workspaceRoot, params.path);
		return { ok: true };
	},
	"android.emulator.logs": (params) => getAndroidEmulatorManager().logs(params.lines),
	"android.emulator.record.start": (params) => {
		getWorkspace(params.workspaceId);
		return getAndroidEmulatorManager().recordStart(params.workspaceId, params.durationMs);
	},
	"android.emulator.record.stop": async (params) => {
		getWorkspace(params.workspaceId);
		const recording = await getAndroidEmulatorManager().recordStop(params.workspaceId);
		return saveCapture({
			workspaceId: params.workspaceId,
			kind: "video",
			data: recording.data.toString("base64"),
			mimeType: "video/mp4",
			width: recording.width,
			height: recording.height,
			durationMs: recording.durationMs,
		});
	},
	"android.emulator.keyevent": async (params) => {
		await getAndroidEmulatorManager().keyevent(params.key);
		return { ok: true } as const;
	},
	"android.emulator.stream.start": (params) => {
		getAndroidEmulatorManager().startStream(params?.performanceMode);
		return { ok: true } as const;
	},
	"android.emulator.stream.stop": () => {
		getAndroidEmulatorManager().stopStream();
		return { ok: true } as const;
	},
	"android.emulator.performance.set": (params) =>
		getAndroidEmulatorManager().setPerformanceMode(params.mode),
	"android.emulator.logcat.start": async () => {
		await getAndroidEmulatorManager().startLogcatStream();
		return { ok: true } as const;
	},
	"android.emulator.logcat.stop": () => {
		getAndroidEmulatorManager().stopLogcatStream();
		return { ok: true } as const;
	},
	"android.emulator.logcat.clear": async () => {
		await getAndroidEmulatorManager().clearLogcat();
		return { ok: true } as const;
	},
	"android.emulator.reverse": async (params) => {
		await getAndroidEmulatorManager().reversePort(params.devicePort, params.hostPort);
		return { ok: true } as const;
	},
	"android.emulator.ttl.set": (params) =>
		getAndroidEmulatorManager().setIdleTtlMinutes(params.minutes),
	"android.emulator.prefs.get": () => getAndroidEmulatorManager().getPreferences(),
	"android.emulator.prefs.set": (params) => getAndroidEmulatorManager().setPreferences(params),
	"browser.state": (params) => {
		getWorkspace(params.workspaceId);
		return browserSession(params.workspaceId);
	},
	"browser.prefs.get": () => getBrowserPreferences(),
	"browser.prefs.set": (params) => setBrowserPreferences(params),
	"browser.navigate": (params) => {
		getWorkspace(params.workspaceId);
		return navigateBrowser(params.workspaceId, params.url);
	},
	"browser.openTab": (params) => {
		getWorkspace(params.workspaceId);
		return openBrowserTab(params.workspaceId, params.url);
	},
	"browser.closeTab": (params) => {
		getWorkspace(params.workspaceId);
		return closeBrowserTab(params.workspaceId, params.tabId);
	},
	"browser.selectTab": (params) => {
		getWorkspace(params.workspaceId);
		return selectBrowserTab(params.workspaceId, params.tabId);
	},
	"browser.ports": () => listDevServerPorts(),
	"browser.snapshot": async (params) => {
		getWorkspace(params.workspaceId);
		const url = params.url ?? activeBrowserUrl(params.workspaceId);
		if (url === "about:blank") throw new Error("Open a page in the browser first");
		return fetchPageSnapshot(url);
	},
	"browser.engine.status": (params) => {
		getWorkspace(params.workspaceId);
		return browserEngineStatus(params.workspaceId);
	},
	"browser.stream.start": (params) => {
		getWorkspace(params.workspaceId);
		return startBrowserStream(params.workspaceId, params.width, params.height, {
			...(params.deviceScaleFactor !== undefined
				? { deviceScaleFactor: params.deviceScaleFactor }
				: {}),
			...(params.performanceMode !== undefined ? { performanceMode: params.performanceMode } : {}),
			...(params.losslessText !== undefined ? { losslessText: params.losslessText } : {}),
		});
	},
	"browser.stream.stop": async (params) => {
		getWorkspace(params.workspaceId);
		await stopBrowserStream(params.workspaceId);
		return { ok: true } as const;
	},
	"browser.resize": async (params) => {
		getWorkspace(params.workspaceId);
		await resizeBrowserEngine(
			params.workspaceId,
			params.width,
			params.height,
			params.deviceScaleFactor,
			{
				...(params.performanceMode !== undefined
					? { performanceMode: params.performanceMode }
					: {}),
				...(params.losslessText !== undefined ? { losslessText: params.losslessText } : {}),
			},
		);
		return { ok: true } as const;
	},
	"browser.back": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineBack(params.workspaceId);
		return browserSession(params.workspaceId);
	},
	"browser.forward": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineForward(params.workspaceId);
		return browserSession(params.workspaceId);
	},
	"browser.reload": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineReload(params.workspaceId);
		return { ok: true } as const;
	},
	"browser.pointer": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEnginePointer(
			params.workspaceId,
			params.action,
			params.x,
			params.y,
			params.button,
			params.clickCount,
		);
		return { ok: true } as const;
	},
	"browser.wheel": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineWheel(params.workspaceId, params.x, params.y, params.deltaX, params.deltaY);
		return { ok: true } as const;
	},
	"browser.key": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineKey(
			params.workspaceId,
			params.action,
			params.key,
			params.code,
			params.keyCode,
			params.modifiers,
		);
		return { ok: true } as const;
	},
	"browser.text": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineText(params.workspaceId, params.text);
		return { ok: true } as const;
	},
	"browser.dialog.reply": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineReplyDialog(params.workspaceId, params.accept, params.promptText);
		return { ok: true } as const;
	},
	"browser.screenshot": (params) => {
		getWorkspace(params.workspaceId);
		return browserEngineScreenshot(params.workspaceId, params.fullPage);
	},
	"browser.evaluate": (params) => {
		getWorkspace(params.workspaceId);
		return browserEngineEvaluate(params.workspaceId, params.expression);
	},
	"browser.elements": (params) => {
		getWorkspace(params.workspaceId);
		return browserEngineElements(params.workspaceId, params.selector, params.limit);
	},
	"browser.console.logs": (params) => {
		getWorkspace(params.workspaceId);
		return browserEngineConsoleLogs(params.workspaceId, params.limit, params.level);
	},
	"browser.console.clear": (params) => {
		getWorkspace(params.workspaceId);
		browserEngineClearConsole(params.workspaceId);
		return { ok: true } as const;
	},
	"browser.network.logs": (params) => {
		getWorkspace(params.workspaceId);
		return browserEngineNetworkLogs(params.workspaceId, params.limit, params.failedOnly);
	},
	"browser.network.clear": (params) => {
		getWorkspace(params.workspaceId);
		browserEngineClearNetwork(params.workspaceId);
		return { ok: true } as const;
	},
	"browser.storage": (params) => {
		getWorkspace(params.workspaceId);
		return browserEngineStorage(params.workspaceId);
	},
	"browser.highlight": async (params) => {
		getWorkspace(params.workspaceId);
		await browserEngineHighlight(
			params.workspaceId,
			params.selector,
			params.label,
			params.durationMs,
		);
		return { ok: true } as const;
	},
	"capture.save": (params) => {
		getWorkspace(params.workspaceId);
		return saveCapture(params);
	},
	"capture.delete": (params) => {
		getWorkspace(params.workspaceId);
		deleteCapture(params.workspaceId, params.id);
		return { ok: true } as const;
	},
	"http.request.send": async (params) => {
		getWorkspace(params.workspaceId);
		return executeHttpRequest({
			workspaceId: params.workspaceId,
			request: params.request,
			source: params.source ?? "user",
		});
	},
	"http.request.history": (params) => {
		getWorkspace(params.workspaceId);
		return listHttpHistory(
			params.workspaceId,
			params.limit ?? HTTP_REQUEST_LIMITS.historyPerWorkspace,
		);
	},
	"http.request.historyDetail": (params) => {
		getWorkspace(params.workspaceId);
		return getHttpHistory(params.workspaceId, params.id);
	},
	"http.request.historyClear": (params) => {
		getWorkspace(params.workspaceId);
		clearHttpHistory(params.workspaceId, params.id);
		return { ok: true } as const;
	},
	"http.request.saved.list": (params) => {
		getWorkspace(params.workspaceId);
		return listSavedHttpRequests(params.workspaceId);
	},
	"http.request.saved.save": (params) => {
		getWorkspace(params.workspaceId);
		return saveHttpRequest(params);
	},
	"http.request.saved.delete": (params) => {
		getWorkspace(params.workspaceId);
		deleteSavedHttpRequest(params.workspaceId, params.id);
		return { ok: true } as const;
	},
	"ssh.host.list": () => listSshHosts(),
	"ssh.host.save": ({ host }) => saveSshHost(host),
	"ssh.host.delete": async ({ id }) => {
		await stopTunnel(id, "user").catch(() => {});
		await deleteSshHost(id);
		return { ok: true } as const;
	},
	"ssh.host.test": ({ id }) => testHost(id),
	"ssh.exec": ({ id, command, timeoutMs }) =>
		execOnHost({
			host: id,
			command,
			source: "user",
			...(timeoutMs !== undefined ? { timeoutMs } : {}),
		}),
	"ssh.tunnel.status": () => listTunnelStatus(),
	"ssh.tunnel.start": ({ id }) => startTunnel(id, "user"),
	"ssh.tunnel.stop": ({ id }) => stopTunnel(id, "user"),
	"ssh.audit": ({ limit }) => listSshAudit(limit),
	"ssh.audit.clear": () => {
		clearSshAudit();
		return { ok: true } as const;
	},
	"db.connection.list": () => listDbConnectionItems(),
	"db.connection.save": ({ input }) => saveDbConnection(input),
	"db.connection.delete": async ({ id }) => {
		await disconnectDb(id).catch(() => {});
		await deleteDbConnection(id);
		return { ok: true } as const;
	},
	"db.connection.test": (params) => testDbConnection(params),
	"db.connection.connect": ({ id }) => connectDb(id),
	"db.connection.disconnect": ({ id }) => disconnectDb(id),
	"db.connection.disconnectAll": async () => {
		await disconnectAllDatabases();
		return { ok: true } as const;
	},
	"db.schema.inspect": ({ id, schema }) => inspectDbSchema(id, schema),
	"db.query.run": ({ id, sql, limit, offset, dryRun }) =>
		runDbQuery({
			id,
			sql,
			source: "user",
			...(limit !== undefined ? { limit } : {}),
			...(offset !== undefined ? { offset } : {}),
			...(dryRun !== undefined ? { dryRun } : {}),
		}),
	"db.query.explain": ({ id, sql, analyze }) =>
		explainDbQuery({ id, sql, ...(analyze !== undefined ? { analyze } : {}) }),
	"db.history.list": ({ connectionId, limit }) =>
		listDbHistory({
			...(connectionId ? { connectionId } : {}),
			...(limit !== undefined ? { limit } : {}),
		}),
	"db.history.clear": ({ connectionId }) => {
		clearDbHistory(connectionId);
		return { ok: true } as const;
	},
	"db.saved.list": (params) => listDbSavedQueries(params),
	"db.saved.save": ({ input }) => saveDbSavedQuery(input),
	"db.saved.delete": ({ id }) => {
		deleteDbSavedQuery(id);
		return { ok: true } as const;
	},
	"db.ai.generateSql": async (params, ctx) => {
		if (params.acp && ctx.acp && params.workspaceId) {
			const built = buildDbCopilotRequest({
				engine: params.engine,
				schemaSummary: params.schemaSummary,
				request: params.request,
				currentSql: params.currentSql,
				lastError: params.lastError,
			});
			if (!built) return { sql: null };
			try {
				const raw = await ctx.acp.runOneShotPrompt(params.workspaceId, {
					clientId: params.acp.clientId,
					model: params.acp.model,
					effort: params.acp.effort,
					prompt: `${built.system}\n\n${built.prompt}`,
				});
				return { sql: raw ? cleanDbCopilotSql(raw) : null };
			} catch {
				return { sql: null };
			}
		}
		const sql = await generateDbCopilotSql({
			engine: params.engine,
			schemaSummary: params.schemaSummary,
			request: params.request,
			currentSql: params.currentSql,
			lastError: params.lastError,
			model: params.model,
			thinking: params.thinking,
		});
		return { sql };
	},
	"db.schema.diff": async ({ sourceId, targetId, schema }) => {
		const srcProfile = requireDbConnection(sourceId);
		const tgtProfile = requireDbConnection(targetId);
		const [source, target] = await Promise.all([
			inspectDbSchema(sourceId, schema),
			inspectDbSchema(targetId, schema),
		]);
		return compareDbSchemas({
			source,
			sourceName: srcProfile.name,
			target,
			targetName: tgtProfile.name,
		});
	},
	"db.config.detect": ({ workspaceId }) => {
		const ws = getWorkspace(workspaceId);
		return detectProjectDbConfigs(ws.worktreePath);
	},
	"db.table.sample": (params) => sampleDbTable(params),
	"studio.report.list": (params) => listReports(params),
	"studio.report.get": ({ id, projectId, workspaceId }) => getReport(id, projectId, workspaceId),
	"studio.report.create": (params) => createReport(params),
	"studio.report.update": (params) => updateReport(params),
	"studio.report.delete": ({ id, projectId, workspaceId }) => {
		deleteReport(id, projectId, workspaceId);
		return { ok: true } as const;
	},
	"studio.report.exportPdf": ({ id, projectId, workspaceId, renderedHtml, outputRelativePath }) => {
		let worktreeRoot: string | undefined;
		if (workspaceId) {
			try {
				worktreeRoot = getWorkspace(workspaceId).worktreePath;
			} catch {}
		}
		return exportReportToPdf({
			id,
			projectId,
			...(workspaceId ? { workspaceId } : {}),
			...(renderedHtml ? { renderedHtml } : {}),
			...(worktreeRoot ? { worktreeRoot } : {}),
			...(outputRelativePath ? { outputRelativePath } : {}),
		});
	},
	"studio.presentation.list": (params) => listPresentations(params),
	"studio.presentation.get": ({ id, projectId, workspaceId }) =>
		getPresentation(id, projectId, workspaceId),
	"studio.presentation.create": (params) => createPresentation(params),
	"studio.presentation.update": (params) => updatePresentation(params),
	"studio.presentation.delete": ({ id, projectId, workspaceId }) => {
		deletePresentation(id, projectId, workspaceId);
		return { ok: true } as const;
	},
	"studio.presentation.addSlide": (params) => addPresentationSlide(params),
	"studio.presentation.updateSlide": (params) => updatePresentationSlide(params),
	"studio.presentation.deleteSlide": (params) => deletePresentationSlide(params),
	"studio.presentation.reorderSlides": (params) => reorderPresentationSlides(params),
	"studio.presentation.exportPptx": ({ id, projectId, workspaceId, outputRelativePath }) => {
		let worktreeRoot: string | undefined;
		if (workspaceId) {
			try {
				worktreeRoot = getWorkspace(workspaceId).worktreePath;
			} catch {}
		}
		return exportPresentationToPptx({
			id,
			projectId,
			...(workspaceId ? { workspaceId } : {}),
			...(worktreeRoot ? { worktreeRoot } : {}),
			...(outputRelativePath ? { outputRelativePath } : {}),
		});
	},
	"studio.presentation.exportPdf": ({ id, projectId, workspaceId, outputRelativePath }) => {
		let worktreeRoot: string | undefined;
		if (workspaceId) {
			try {
				worktreeRoot = getWorkspace(workspaceId).worktreePath;
			} catch {}
		}
		return exportPresentationToPdf({
			id,
			projectId,
			...(workspaceId ? { workspaceId } : {}),
			...(worktreeRoot ? { worktreeRoot } : {}),
			...(outputRelativePath ? { outputRelativePath } : {}),
		});
	},
	"studio.media.list": (params) => listStudioMedia(params),
	"studio.media.save": (params) => saveStudioMedia(params),
	"studio.media.annotate": (params) => annotateStudioImage(params),
	"studio.media.captureHttp": (params) => captureHttpRequestVisual(params),
	"studio.media.delete": ({ id, projectId, workspaceId }) => {
		deleteStudioMedia(id, projectId, workspaceId);
		return { ok: true } as const;
	},
	"system.resources": (params) => {
		if (params.workspaceId) getWorkspace(params.workspaceId);
		return systemResourceSnapshot(params.workspaceId);
	},
	"system.resources.checkpoint": (params) => {
		if (params.workspaceId) getWorkspace(params.workspaceId);
		return captureMemoryCheckpoint(params);
	},
	"system.resources.checkpoints": (params) => {
		if (params.workspaceId) getWorkspace(params.workspaceId);
		return listMemoryCheckpoints(params.workspaceId);
	},
	"system.resources.analyze": (params) => {
		if (params.workspaceId) getWorkspace(params.workspaceId);
		return analyzeMemory(params.workspaceId);
	},
	"system.process.kill": async (params) => {
		await killMonitoredProcess(params.pid, params.signal);
		return { ok: true } as const;
	},
	"sandbox.status": () => sandboxManager().status(),
	"sandbox.engine.install": () => sandboxManager().installEngine(),
	"sandbox.engine.start": () => sandboxManager().startEngineDaemon(),
	"sandbox.settings.update": async (params) => {
		sandboxManager().updateSettings(params);
		await sandboxManager().syncRunningAllowlists();
		return sandboxManager().status();
	},
	"sandbox.start": async (params) => {
		const manager = sandboxManager();
		if (params.environmentId) {
			const environment = manager.environment(params.environmentId);
			const target =
				environment.workspaceIds.map((id) => sandboxTargetForWorkspace(id)).find(Boolean) ?? null;
			await manager.start(params.environmentId, target ?? undefined);
		} else if (params.workspaceId) {
			const target = sandboxTargetForWorkspace(params.workspaceId);
			if (!target) throw new Error(`Unknown workspace: ${params.workspaceId}`);
			const environment = await manager.ensureEnvironment(target);
			if (!environment) throw new Error("This workspace is not sandboxed.");
		} else {
			throw new Error("sandbox.start needs an environmentId or workspaceId.");
		}
		return manager.status();
	},
	"sandbox.stop": (params) => sandboxManager().stop(params.environmentId),
	"sandbox.remove": async (params) => {
		await sandboxManager().remove(params.environmentId);
		return { ok: true } as const;
	},
	"sandbox.prune": () => sandboxManager().prune(),
	"sandbox.usage": (params) => sandboxManager().usage(params.environmentId),
	"sandbox.denials": (params) => sandboxManager().denials(params.environmentId, params.limit),
	"sandbox.links.list": () => sandboxManager().serviceLinks(),
	"sandbox.links.create": (params) => sandboxManager().createServiceLink(params),
	"sandbox.links.remove": async (params) => {
		await sandboxManager().removeServiceLink(params.id);
		return { ok: true } as const;
	},
	"sandbox.terminal.status": (params) => {
		getWorkspace(params.workspaceId);
		const target = sandboxTargetForWorkspace(params.workspaceId);
		if (!target) return { workspaceId: params.workspaceId, state: "disabled" as const };
		return sandboxTerminalStatus(sandboxManager(), target);
	},
	"sandbox.terminal.open": (params) => {
		getWorkspace(params.workspaceId);
		const target = sandboxTargetForWorkspace(params.workspaceId);
		if (!target) throw new Error(`Unknown workspace: ${params.workspaceId}`);
		return openSandboxTerminal(sandboxManager(), target, {
			cols: params.cols ?? 80,
			rows: params.rows ?? 24,
		});
	},
	"sandbox.terminal.write": (params) => {
		writeSandboxTerminal(params.id, params.data);
		return { ok: true } as const;
	},
	"sandbox.terminal.resize": (params) => {
		resizeSandboxTerminal(params.id, params.cols, params.rows);
		return { ok: true } as const;
	},
	"sandbox.terminal.close": (params) => {
		closeSandboxTerminal(params.id);
		return { ok: true } as const;
	},
	"git.control.branches": (params) => gitControlBranches(params.workspaceId),
	"git.control.status": (params) => gitControlStatus(params.workspaceId),
	"git.control.log": (params) => gitControlLog(params.workspaceId, params.limit),
	"git.control.diff": (params) => gitControlDiff(params.workspaceId, params.path, params.staged),
	"git.control.stage": (params) => gitControlStage(params.workspaceId, params.paths),
	"git.control.unstage": (params) => gitControlUnstage(params.workspaceId, params.paths),
	"git.control.commit": (params) =>
		gitControlCommit(params.workspaceId, params.message, params.amend),
	"git.control.suggestCommitMessage": async (params, ctx) => {
		const status = await gitControlStatus(params.workspaceId);
		const staged = status.files.filter((f) => f.staged);
		const targetFiles = staged.length > 0 ? staged : status.files;
		const diffChunks: string[] = [];
		let totalChars = 0;
		for (const file of targetFiles.slice(0, 12)) {
			if (totalChars >= 8500) break;
			try {
				const d = await gitControlDiff(params.workspaceId, file.path, file.staged);
				if (d.diff) {
					const piece = `--- ${file.path} ---\n${d.diff.slice(0, 2500)}`;
					diffChunks.push(piece);
					totalChars += piece.length;
				}
			} catch {}
		}
		const input = {
			branch: status.branch,
			files: targetFiles.map((f) => `${f.status}: ${f.path}`),
			diff: diffChunks.join("\n\n"),
			systemPrompt: params.systemPrompt,
			model: params.model,
			thinking: params.thinking,
			extraParams: params.extraParams,
		};
		const acpTarget = params.acp ?? (!params.model ? resolveFallbackAcpTarget() : undefined);
		if (params.acp && ctx.acp) {
			const built = buildCommitMessageRequest(input);
			if (!built) return { message: null };
			const raw = await ctx.acp.runOneShotPrompt(params.workspaceId, {
				clientId: params.acp.clientId,
				model: params.acp.model,
				effort: params.acp.effort,
				prompt: `${built.system}\n\n${built.prompt}`,
			});
			return { message: raw ? cleanCommitMessage(raw) : null };
		}
		const message = await suggestCommitMessage(input);
		if (message) return { message };
		if (acpTarget && ctx.acp) {
			const built = buildCommitMessageRequest(input);
			if (built) {
				const raw = await ctx.acp.runOneShotPrompt(params.workspaceId, {
					clientId: acpTarget.clientId,
					model: acpTarget.model,
					effort: acpTarget.effort,
					prompt: `${built.system}\n\n${built.prompt}`,
				});
				return { message: raw ? cleanCommitMessage(raw) : null };
			}
		}
		return { message: null };
	},
	"git.control.fetch": (params) => gitControlFetch(params.workspaceId),
	"git.control.pull": (params) => gitControlPull(params.workspaceId),
	"git.control.push": (params) => gitControlPush(params.workspaceId),
	"git.control.createBranch": (params) =>
		gitControlCreateBranch(params.workspaceId, params.name, params.baseRef),
	"git.control.switchBranch": (params) =>
		gitControlSwitchBranch(params.workspaceId, params.name, params.carryChanges),
	"git.control.showCommit": (params) => gitControlShowCommit(params.workspaceId, params.sha),
	"git.control.merge": (params) => gitControlMerge(params.workspaceId, params.branch, params.into),
	"git.control.abort": (params) => gitControlAbort(params.workspaceId),
	"git.control.revert": (params) => gitControlRevert(params.workspaceId, params.sha),
	"git.control.cherryPick": (params) => gitControlCherryPick(params.workspaceId, params.sha),
	"git.control.discard": (params) => gitControlDiscard(params.workspaceId, params.paths),
	"git.control.deleteBranch": (params) =>
		gitControlDeleteBranch(params.workspaceId, params.name, params.force),
	"git.control.renameBranch": (params) =>
		gitControlRenameBranch(params.workspaceId, params.name, params.newName),
	"git.control.removeWorktree": async (params, ctx) => {
		if (typeof params.path !== "string" || !params.path.trim()) {
			throw new Error("Invalid worktree path");
		}
		const current = getWorkspace(params.workspaceId);
		const target = canonicalPath(params.path);
		const record = listWorkspaceRecords(current.projectId).find(
			(candidate) => canonicalPath(candidate.worktreePath) === target,
		);
		if (record) {
			if (canonicalPath(current.worktreePath) === target) {
				throw new Error("The current worktree cannot be removed");
			}
			if (record.kind === "default") throw new Error("The project folder cannot be removed");
			await archiveWorkspace(record.id, record.kind !== "external", ctx.acp);
			if (record.kind === "external") {
				await gitControlRemoveWorktree(params.workspaceId, params.path);
			}
			return { ok: true } as const;
		}
		await gitControlRemoveWorktree(params.workspaceId, params.path);
		return { ok: true } as const;
	},
	"git.control.resetSoft": (params) => gitControlResetSoft(params.workspaceId),
	"git.control.stashList": (params) => gitControlStashList(params.workspaceId),
	"git.control.stashPush": (params) => gitControlStashPush(params.workspaceId, params.message),
	"git.control.stashPop": (params) => gitControlStashPop(params.workspaceId, params.ref),
	"git.control.stashDrop": (params) => gitControlStashDrop(params.workspaceId, params.ref),
	"git.control.getChangelists": (params) => readWorkspaceChangelists(params.workspaceId),
	"git.control.setChangelists": (params) =>
		writeWorkspaceChangelists(params.workspaceId, params.lists),
	"debug.configs.list": (params) => listDebugState(params.workspaceId, params.currentFile),
	"debug.configs.save": (params) => saveDebugConfigs(params.workspaceId, params.configs),
	"debug.resolveAuto": (params) =>
		resolveWorkspaceAutoDebug(params.workspaceId, params.currentFile, params.mode),
	"debug.breakpoints.list": (params) => ({
		breakpoints: listDebugBreakpoints(params.workspaceId),
	}),
	"debug.breakpoints.set": async (params) => ({
		breakpoints: await setDebugBreakpoints(params.workspaceId, params.breakpoints),
	}),
	"debug.run": (params) =>
		runWorkspaceTargets(params.workspaceId, {
			...(params.configId !== undefined ? { configId: params.configId } : {}),
			...(params.configIds !== undefined ? { configIds: params.configIds } : {}),
			...(params.all ? { all: true } : {}),
			...(params.currentFile !== undefined ? { currentFile: params.currentFile } : {}),
		}),
	"debug.start": (params) =>
		startDebugSessions(params.workspaceId, {
			...(params.configId !== undefined ? { configId: params.configId } : {}),
			...(params.configIds !== undefined ? { configIds: params.configIds } : {}),
			...(params.all ? { all: true } : {}),
			...(params.currentFile !== undefined ? { currentFile: params.currentFile } : {}),
		}),
	"debug.stop": async (params) => {
		await stopDebugSession(params.workspaceId, params.sessionId, params.stopAll);
		return { ok: true } as const;
	},
	"debug.restart": async (params) => ({
		session: await restartDebugSession(params.workspaceId, params.sessionId),
	}),
	"debug.continue": async (params) => {
		await continueDebugSession(params.workspaceId, params.sessionId);
		return { ok: true } as const;
	},
	"debug.pause": async (params) => {
		await pauseDebugSession(params.workspaceId, params.sessionId);
		return { ok: true } as const;
	},
	"debug.stepOver": async (params) => {
		await stepOverDebugSession(params.workspaceId, params.sessionId);
		return { ok: true } as const;
	},
	"debug.stepInto": async (params) => {
		await stepIntoDebugSession(params.workspaceId, params.sessionId);
		return { ok: true } as const;
	},
	"debug.stepOut": async (params) => {
		await stepOutDebugSession(params.workspaceId, params.sessionId);
		return { ok: true } as const;
	},
	"debug.stackTrace": async (params) => ({
		frames: await getDebugStackTrace(params.workspaceId, params.sessionId),
	}),
	"debug.scopes": async (params) => ({
		scopes: await getDebugScopes(params.workspaceId, params.frameId, params.sessionId),
	}),
	"debug.variables": async (params) => ({
		variables: await getDebugVariables(
			params.workspaceId,
			params.variablesReference,
			params.sessionId,
		),
	}),
	"debug.evaluate": (params) =>
		evaluateDebugExpression(
			params.workspaceId,
			params.expression,
			params.frameId,
			params.context,
			params.sessionId,
		),
	"file.executables.state": (params) => listFileExecutionContext(params.workspaceId),
	"file.executables.rule.create": (params) =>
		createFileExecutableRule(params.workspaceId, params.input),
	"file.executables.rule.update": (params) =>
		updateFileExecutableRule(params.workspaceId, params.ruleId, params.patch),
	"file.executables.rule.delete": (params) =>
		deleteFileExecutableRule(params.workspaceId, params.ruleId),
	"file.executables.detect": (params) =>
		detectWorkspaceExecutables(params.workspaceId, params.limit),
	"file.executables.match": (params) => matchFileExecutables(params.workspaceId, params.file),
	"file.executables.run": (params) =>
		runFileExecutable(params.workspaceId, {
			ruleId: params.ruleId,
			file: params.file,
			...(params.placement ? { placement: params.placement } : {}),
		}),
	"file.executables.stop": async (params) => {
		await stopFileExecutable(params.workspaceId, params.runId, params.stopAll);
		return { ok: true } as const;
	},
	"file.executables.output.clear": (params) => {
		clearFileExecutableOutput(params.workspaceId, params.runId);
		return { ok: true } as const;
	},
	"file.executables.analyze": async (params, ctx) => {
		const acpManager = ctx.acp;
		const acp = params.acp && acpManager ? params.acp : undefined;
		const acpOneShot =
			acp && acpManager
				? (prompt: string) =>
						acpManager.runOneShotPrompt(params.workspaceId, {
							clientId: acp.clientId,
							model: acp.model,
							effort: acp.effort,
							prompt,
						})
				: undefined;
		return runFileExecutableAnalysis(params.workspaceId, params.prompt, {
			...(params.model ? { model: params.model } : {}),
			...(params.thinking ? { thinking: params.thinking } : {}),
			...(params.extraParams ? { extraParams: params.extraParams } : {}),
			...(acp ? { acp } : {}),
			...(acpOneShot ? { acpOneShot } : {}),
		});
	},
	"file.executables.analyze.start": (params, ctx) => {
		const acpManager = ctx.acp;
		const acp = params.acp && acpManager ? params.acp : undefined;
		const acpOneShot =
			acp && acpManager
				? (prompt: string) =>
						acpManager.runOneShotPrompt(params.workspaceId, {
							clientId: acp.clientId,
							model: acp.model,
							effort: acp.effort,
							prompt,
						})
				: undefined;
		return startFileExecutableAnalysisJob(params.workspaceId, params.prompt, {
			...(params.model ? { model: params.model } : {}),
			...(params.thinking ? { thinking: params.thinking } : {}),
			...(params.extraParams ? { extraParams: params.extraParams } : {}),
			...(acp ? { acp } : {}),
			...(acpOneShot ? { acpOneShot } : {}),
		});
	},
	"file.executables.analyze.cancel": (params) => {
		cancelFileExecutableAnalysisJob(params.workspaceId, params.jobId);
		return { ok: true } as const;
	},
	"acp.client.check": (params, ctx) => acpManager(ctx).checkClient(params.clientId),
	"acp.client.models": (params, ctx) => {
		const fallbackCwd =
			!params.workspaceId && params.projectId ? knownProject(params.projectId).path : undefined;
		return acpManager(ctx).listClientModels(params.workspaceId, params.clientId, fallbackCwd);
	},
	"acp.client.authenticate": (params, ctx) =>
		acpManager(ctx).authenticateClient(params.clientId, params.methodId, ctx.clientKey),
	"acp.client.authenticate.cancel": (params, ctx) =>
		acpManager(ctx).cancelClientAuthentication(params.clientId, ctx.clientKey),
	"acp.client.logout": (params, ctx) =>
		acpManager(ctx).logoutClient(params.clientId, ctx.clientKey),
	"acp.client.authTerminal.start": (params, ctx) =>
		acpManager(ctx).startAuthTerminal(params, ctx.clientKey),
	"acp.client.authTerminal.cancelStart": (params, ctx) =>
		acpManager(ctx).cancelAuthTerminalStart(params.clientId, ctx.clientKey),
	"acp.client.authTerminal.write": (params, ctx) =>
		acpManager(ctx).writeAuthTerminal(params.id, params.data, ctx.clientKey),
	"acp.client.authTerminal.resize": (params, ctx) =>
		acpManager(ctx).resizeAuthTerminal(params.id, params.cols, params.rows, ctx.clientKey),
	"acp.client.authTerminal.stop": (params, ctx) =>
		acpManager(ctx).stopAuthTerminal(params.id, ctx.clientKey),
	"acp.store.list": async (params) =>
		listAcpStoreCatalog({
			clients: getConfig().acpClients,
			...(params.force !== undefined ? { force: params.force } : {}),
			claudeAuth: await probeClaudeSubscriptionAuth(),
		}),
	"acp.store.install": async (params) => {
		const currentClients = getConfig().acpClients;
		const client = await installAcpStoreAgent({
			registryId: params.registryId,
			...(params.method !== undefined ? { method: params.method } : {}),
			clients: currentClients,
		});
		const existingIndex = currentClients.findIndex((item) => item.id === client.id);
		const nextClients =
			existingIndex >= 0
				? currentClients.map((item, idx) => (idx === existingIndex ? client : item))
				: [...currentClients, client];
		updateConfig({ acpClients: nextClients });
		const catalog = await listAcpStoreCatalog({
			clients: getConfig().acpClients,
			claudeAuth: await probeClaudeSubscriptionAuth(),
		});
		return { client, catalog };
	},
	"acp.store.uninstall": async (params) => {
		await uninstallAcpStoreAgent({ registryId: params.registryId });
		const currentClients = getConfig().acpClients;
		const catalogBefore = await listAcpStoreCatalog({
			clients: currentClients,
			claudeAuth: await probeClaudeSubscriptionAuth(),
		});
		const entry = catalogBefore.agents.find((item) => item.id === params.registryId);
		if (entry) {
			const defaultEntry = DEFAULT_ACP_CLIENTS.find((item) => item.id === entry.clientId);
			const nextClients = defaultEntry
				? currentClients.map((item) =>
						item.id === entry.clientId ? { ...defaultEntry, enabled: false } : item,
					)
				: currentClients.filter((item) => item.id !== entry.clientId);
			updateConfig({ acpClients: nextClients });
		}
		return listAcpStoreCatalog({
			clients: getConfig().acpClients,
			claudeAuth: await probeClaudeSubscriptionAuth(),
		});
	},
	"acp.store.installClaudeCli": async () => {
		await installClaudeCliCompanion();
		return listAcpStoreCatalog({
			clients: getConfig().acpClients,
			claudeAuth: await probeClaudeSubscriptionAuth(),
		});
	},
	"acp.claude.authTerminal.start": (params, ctx) =>
		acpManager(ctx).startClaudeAuthTerminal(params, ctx.clientKey),
	"acp.session.list": (params, ctx) => acpManager(ctx).list(params.workspaceId),
	"acp.session.get": (params, ctx) => acpManager(ctx).get(params.workspaceId, params.sessionId),
	"acp.session.create": (params, ctx) =>
		acpManager(ctx).create(params.workspaceId, params.clientId),
	"acp.session.resume": (params, ctx) =>
		acpManager(ctx).resume(params.workspaceId, params.sessionId),
	"acp.session.prompt": (params, ctx) =>
		acpManager(ctx).prompt(params.workspaceId, params.sessionId, params.text, params.images),
	"acp.session.cancel": (params, ctx) =>
		acpManager(ctx).cancel(params.workspaceId, params.sessionId),
	"acp.session.delete": (params, ctx) =>
		acpManager(ctx).delete(params.workspaceId, params.sessionId),
	"acp.permission.reply": (params, ctx) =>
		acpManager(ctx).replyPermission(
			params.workspaceId,
			params.sessionId,
			params.requestId,
			params.optionId,
		),
	"acp.interaction.reply": (params, ctx) =>
		acpManager(ctx).replyInteraction(params.workspaceId, params.sessionId, {
			requestId: params.requestId,
			action: params.action,
			...(params.values ? { values: params.values } : {}),
		}),
	"acp.session.setMode": (params, ctx) =>
		acpManager(ctx).setMode(params.workspaceId, params.sessionId, params.modeId),
	"acp.session.setConfigOption": (params, ctx) =>
		acpManager(ctx).setConfigOption(
			params.workspaceId,
			params.sessionId,
			params.configId,
			params.value,
		),
	"runs.list": (params) => getHostRunsManager().store.list(params.projectId),
	"runs.get": (params) => {
		const def = getHostRunsManager().store.get(params.id, params.scope, params.projectId);
		if (!def) throw new Error("Run not found.");
		return def;
	},
	"runs.save": (params) => getHostRunsManager().store.save(params),
	"runs.updateEnv": (params) =>
		getHostRunsManager().store.updateEnv(params.id, params.scope, params.envText, params.projectId),
	"runs.delete": (params) => {
		getHostRunsManager().store.delete(params.id, params.scope, params.projectId);
		return { ok: true };
	},
	"runs.execute": (params) => getHostRunsManager().execute(params),
	"runs.stop": (params) => {
		getHostRunsManager().stop(params.executionId);
		return { ok: true };
	},
	"runs.history": (params) =>
		getHostRunsManager().store.history(params.id, params.scope, params.projectId),
	"runs.draft.get": (params) => getHostRunsManager().getDraft(params.draftId),
	"runs.draft.discard": (params) => {
		getHostRunsManager().discardDraft(params.draftId);
		return { ok: true };
	},
	"runs.generate": async (params, ctx) => {
		const manager = getHostRunsManager();
		const existingDraft = params.draftId ? manager.getDraft(params.draftId) : null;
		const draftId = existingDraft?.draftId ?? randomUUID();
		const nextRevision = (existingDraft?.revision ?? 0) + 1;
		const steps: string[] = [];
		const baseDraft = {
			draftId,
			title: existingDraft?.title ?? params.title,
			summary: existingDraft?.summary ?? "",
			scope: params.scope,
			...(params.scope === "project" ? { projectId: params.projectId } : {}),
			environment: params.environment,
			tag: params.tag || existingDraft?.tag || "automation",
			script: existingDraft?.script ?? "",
			envText: existingDraft?.envText ?? "",
			paramsSchema: existingDraft?.paramsSchema ?? null,
			subScripts: existingDraft?.subScripts ?? [],
			revision: nextRevision,
		};
		const pushStep = (step: string) => {
			const trimmed = step.trim();
			if (!trimmed) return;
			if (steps[steps.length - 1] !== trimmed) {
				steps.push(trimmed);
				if (steps.length > 40) steps.shift();
			}
			manager.setDraft({
				...baseDraft,
				status: "generating",
				activity: trimmed,
				steps: [...steps],
				updatedAt: Date.now(),
			});
		};
		manager.setDraft({
			...baseDraft,
			status: "generating",
			activity: "Preparing agent...",
			steps: [],
			updatedAt: Date.now(),
		});

		const prompt = buildRunGenerationPrompt({
			title: params.title,
			instruction: params.instruction,
			environment: params.environment,
			scope: params.scope,
			tag: params.tag,
			existingDraft,
			...(params.feedback ? { feedback: params.feedback } : {}),
		});

		let cwd = process.cwd();
		try {
			cwd = resourceCwd(params.workspaceId);
		} catch {
			try {
				if (params.projectId && params.projectId !== "global") {
					cwd = knownProject(params.projectId).path;
				}
			} catch {}
		}

		void (async () => {
			try {
				let raw: string | null = null;
				const runViaAcp = async (selection: AcpModelSelection): Promise<string> => {
					if (!ctx.acp) throw new Error("ACP manager is not available on this host.");
					const prepared = prepareRunAttachments(params.attachments);
					try {
						const text = await ctx.acp.runOneShotPrompt(params.workspaceId, {
							clientId: selection.clientId,
							model: selection.model,
							effort: selection.effort,
							prompt: `${prompt}${prepared.promptAppendix}`,
							images: prepared.images,
							allowTools: true,
							onStep: pushStep,
							throwOnError: true,
							timeoutMs: 240_000,
						});
						if (!text) {
							throw new Error("The ACP agent returned an empty response.");
						}
						return text;
					} finally {
						prepared.cleanup();
					}
				};
				const runViaProvider = async (modelId?: string): Promise<string> =>
					runDraftGenerationWithAgent({
						workspaceId: params.workspaceId,
						cwd,
						prompt,
						...(modelId ? { model: modelId } : {}),
						...(params.thinking ? { thinking: params.thinking } : {}),
						...(params.attachments?.length ? { attachments: params.attachments } : {}),
						onStep: pushStep,
					});

				if (params.acpSelection) {
					raw = await runViaAcp(params.acpSelection);
				} else if (params.model) {
					raw = await runViaProvider(params.model);
				} else {
					try {
						raw = await runViaProvider();
					} catch (providerError) {
						const fallbackAcp = resolveFallbackAcpTarget();
						if (fallbackAcp && ctx.acp) {
							pushStep("Falling back to configured ACP client...");
							raw = await runViaAcp(fallbackAcp);
						} else {
							throw providerError;
						}
					}
				}
				if (!raw) throw new Error("The AI model returned an empty response.");
				const parsed = parseRunGenerationResponse(raw, {
					title: params.title,
					tag: params.tag,
				});
				const resolvedReportConfig =
					parsed.reportConfig?.enabled &&
					parsed.reportConfig.mode === "ai" &&
					!parsed.reportConfig.model &&
					!parsed.reportConfig.acpSelection
						? {
								...parsed.reportConfig,
								...(params.acpSelection
									? { acpSelection: params.acpSelection }
									: params.model
										? { model: params.model }
										: {}),
								...(params.thinking && !params.acpSelection ? { thinking: params.thinking } : {}),
							}
						: parsed.reportConfig;
				manager.setDraft({
					draftId,
					status: "ready",
					title: parsed.title,
					summary: parsed.summary,
					scope: params.scope,
					...(params.scope === "project" ? { projectId: params.projectId } : {}),
					environment: params.environment,
					tag: parsed.tag,
					script: parsed.script,
					envText: parsed.envText,
					paramsSchema: parsed.paramsSchema,
					subScripts: parsed.subScripts,
					...(resolvedReportConfig !== undefined ? { reportConfig: resolvedReportConfig } : {}),
					steps: [...steps],
					revision: nextRevision,
					updatedAt: Date.now(),
				});
			} catch (error) {
				manager.setDraft({
					...baseDraft,
					status: "failed",
					error: error instanceof Error ? error.message : String(error),
					...(error instanceof RunGenerationParseError ? { rawResponse: error.rawResponse } : {}),
					steps: [...steps],
					updatedAt: Date.now(),
				});
			}
		})();

		return { draftId };
	},
	"session.resources": (params) => {
		const p = resourceParams(params, ["workspaceId", "sessionId"]);
		return getSessionResources(p.workspaceId, p.sessionId, resourceCwd(p.workspaceId));
	},
	"session.resourceHistory": (params) => {
		const { workspaceId, sessionId, ...request } = resourceHistoryParams(params);
		return getResourceHistoryPage(workspaceId, sessionId, resourceCwd(workspaceId), request);
	},
	"backgroundCommand.output": (params) => {
		const p = resourceParams(params, ["workspaceId", "sessionId", "commandId"]);
		return readBackgroundCommandOutput(
			p.workspaceId,
			p.sessionId,
			p.commandId,
			resourceCwd(p.workspaceId),
		);
	},
	"backgroundCommand.stop": async (params) => {
		const p = resourceParams(params, ["workspaceId", "sessionId", "commandId"]);
		await stopBackgroundCommand(
			p.workspaceId,
			p.sessionId,
			p.commandId,
			resourceCwd(p.workspaceId),
		);
		return { ok: true } as const;
	},
	"subagent.stop": async (params) => {
		const p = resourceParams(params, ["workspaceId", "parentSessionId", "childSessionId"]);
		await stopSubagent(
			p.workspaceId,
			p.parentSessionId,
			p.childSessionId,
			resourceCwd(p.workspaceId),
		);
		return { ok: true } as const;
	},
	"subagent.stopAll": async (params) => {
		const p = resourceParams(params, ["workspaceId", "parentSessionId"]);
		const targeted = await stopAllSubagents(
			p.workspaceId,
			p.parentSessionId,
			resourceCwd(p.workspaceId),
		);
		return { ok: true, targeted } as const;
	},
	"subagent.getTranscript": async (p) => {
		const workspace = getWorkspace(p.workspaceId);
		await ensureSessionAttached(p.parentSessionId, p.workspaceId, workspace.worktreePath).catch(
			() => false,
		);
		return readChildTranscript(p.workspaceId, p.parentSessionId, p.childSessionId);
	},
	"session.extUiReply": (params) => {
		resolveExtUi(params.response);
		return { ok: true } as const;
	},
	"session.respondToTool": (p) => deliverToolResponse(p.sessionId, p.toolCallId, p.response),
	"session.answerQuestion": (p) => deliverToolResponse(p.sessionId, p.toolCallId, p.result),
	"model.list": () =>
		observeSetupRead(listAvailableModels, (models) => ({
			model_available: models.length > 0 ? "yes" : "no",
		})),
	"model.clampThinking": async (p) => {
		return { level: await clampThinkingForModel({ provider: p.provider, id: p.id }, p.level) };
	},
	"model.refresh": (p) => {
		return observeSetupRead(
			() => refreshAvailableModels(p.force === true),
			(result) => ({
				model_available: result.models.length > 0 ? "yes" : result.complete ? "no" : "unknown",
			}),
		);
	},
	"model.contextSettings": () => listModelContextSettings(),
	"model.setContextWindow": (p) => {
		return setModelContextWindow(p.target, p.contextWindow);
	},
	"cacheWarming.get": () => readCacheWarmingSetting(),
	"cacheWarming.set": (p) => writeCacheWarmingMode(p.mode),
	"customEndpoints.list": () => listCustomEndpoints(),
	"customEndpoints.probe": (p) => probeCustomEndpoint(p),
	"customEndpoints.save": (p) => saveCustomEndpoint(p),
	"customEndpoints.remove": (p) => removeCustomEndpoint(p.id),
	"model.default": () =>
		observeSetupRead(
			() => resolveNewChatModel({}),
			(result) => (result.model ? { model_available: "yes" } : {}),
		),
	"provider.status": () =>
		observeSetupRead(
			() => getProviderStatus(new Set(getConfig().disabledPackages)),
			(report) => ({
				provider_available: providerAvailability(report),
			}),
		),
	"provider.models.list": (params) => listProviderModelDefinitions(params.providerId),
	"provider.models.save": (params) =>
		saveProviderModelDefinitions(params.providerId, params.models),
	"provider.config.get": (params) => getProviderConfig(params.providerId),
	"provider.config.save": (params) => saveProviderConfig(params),
	"provider.config.open": () => ({ ok: true, path: openModelsJson() }) as const,
	"provider.detect": async () => ({ accounts: await detectAccounts() }),
	"provider.loginStart": (p) => {
		const type = p.type ?? "oauth";
		const capture = additionalCapture();
		const handle = startLogin(p.providerId, type, dropLogin);
		recordLoginStart(handle.loginId, type, capture);
		return handle;
	},
	"provider.loginReply": (reply, ctx) => {
		if (isMcpLoginId(reply.loginId)) replyMcpProbe(reply.loginId, ctx.clientKey, reply.value);
		else resolveLogin(reply);
		return { ok: true } as const;
	},
	"provider.loginCancel": (params, ctx) => {
		const { loginId } = params;
		if (isMcpLoginId(loginId)) {
			cancelMcpProbe(loginId, ctx.clientKey);
			return { ok: true } as const;
		}
		dropLogin(loginId);
		cancelLogin(loginId);
		return { ok: true } as const;
	},
	"provider.logout": async (params) => {
		await logoutProvider(params.providerId);
		return { ok: true } as const;
	},
	"provider.disableWarning": async () => {
		await disableAnthropicExtraUsageWarning();
		return { ok: true } as const;
	},
	"provider.jbcentralConnect": () =>
		observeSetupAction("provider_connect", connectJbcentral, centralConnectOutcome),
	"provider.jbcentralDisconnect": () => disconnectJbcentral(),
	"provider.jbcentralStartProxy": () => startProxyJbcentral(),
	"provider.jbcentralLogin": () => jbcentralLogin(),
	"provider.jbcentralUpdate": () => updateJbcentral(),
	"provider.jbcentralQuota": (params) => {
		const config = getConfig();
		if (!config.jbcentralQuotaEnabled) return { state: "hidden" } as const;
		return getJbcentralQuota({
			maxAgeMs: config.jbcentralQuotaRefreshSeconds * 1_000,
			force: params.force === true,
		});
	},
	"provider.antigravityStatus": () =>
		getAntigravityProviderStatus(new Set(getConfig().disabledPackages)),
	"provider.antigravityInstall": async () => {
		const currentDisabled = new Set(getConfig().disabledPackages);
		try {
			const pkgInfo = await getAntigravityPackageInfo(currentDisabled);
			if (pkgInfo.packageInstalled && !pkgInfo.packageEnabled) {
				const keys = new Set(pkgInfo.switchKeys);
				const nextDisabled = getConfig().disabledPackages.filter((entry) => !keys.has(entry));
				updateConfig({ disabledPackages: nextDisabled });
			} else if (!pkgInfo.packageInstalled) {
				await packagesInstall({ source: ANTIGRAVITY_PACKAGE_SOURCE, scope: "user" });
			}
			refreshPiPackages();
			const rebuilt = await rebuildPiRuntimeGeneration();
			const updatedDisabled = new Set(getConfig().disabledPackages);
			if (rebuilt.outcome !== "prepared") {
				const status = await getAntigravityProviderStatus(updatedDisabled, { forceProbe: true });
				return {
					ok: false,
					status,
					error: "Failed to reload Pi runtime after installing pi-antigravity.",
				};
			}
			return await refreshAntigravityProvider(updatedDisabled);
		} catch (error) {
			const status = await getAntigravityProviderStatus(new Set(getConfig().disabledPackages), {
				forceProbe: true,
			});
			return {
				ok: false,
				status,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	},
	"provider.antigravityUninstall": async () => {
		const currentDisabled = new Set(getConfig().disabledPackages);
		try {
			const pkgInfo = await getAntigravityPackageInfo(currentDisabled);
			if (pkgInfo.installedSource) {
				await piPackagesRemove(
					{ projectTrusted: () => false },
					{ source: pkgInfo.installedSource, scope: "user" },
				);
			}
			if (pkgInfo.switchKeys.length > 0) {
				const keys = new Set(pkgInfo.switchKeys);
				const nextDisabled = getConfig().disabledPackages.filter((entry) => !keys.has(entry));
				if (nextDisabled.length !== getConfig().disabledPackages.length) {
					updateConfig({ disabledPackages: nextDisabled });
				}
			}
			refreshPiPackages();
			await rebuildPiRuntimeGeneration();
			invalidateAntigravityProbeCache();
			return await refreshAntigravityProvider(new Set(getConfig().disabledPackages));
		} catch (error) {
			const status = await getAntigravityProviderStatus(new Set(getConfig().disabledPackages), {
				forceProbe: true,
			});
			return {
				ok: false,
				status,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	},
	"provider.antigravityRefresh": () =>
		refreshAntigravityProvider(new Set(getConfig().disabledPackages)),
	"provider.antigravityLogin": () => loginAntigravityCli(new Set(getConfig().disabledPackages)),
	"provider.antigravityLogout": () =>
		logoutAntigravityProvider(new Set(getConfig().disabledPackages)),
	"provider.opencodeStatus": () => getOpencodeProviderStatus(new Set(getConfig().disabledPackages)),
	"provider.opencodeInstall": async () => {
		const currentDisabled = new Set(getConfig().disabledPackages);
		try {
			const pkgInfo = await getOpencodePackageInfo(currentDisabled);
			if (pkgInfo.packageInstalled && !pkgInfo.packageEnabled) {
				const keys = new Set(pkgInfo.switchKeys);
				const nextDisabled = getConfig().disabledPackages.filter((entry) => !keys.has(entry));
				updateConfig({ disabledPackages: nextDisabled });
			} else if (!pkgInfo.packageInstalled) {
				await packagesInstall({ source: OPENCODE_PACKAGE_SOURCE, scope: "user" });
			}
			refreshPiPackages();
			const rebuilt = await rebuildPiRuntimeGeneration();
			const updatedDisabled = new Set(getConfig().disabledPackages);
			if (rebuilt.outcome !== "prepared") {
				const status = await getOpencodeProviderStatus(updatedDisabled, { forceProbe: true });
				return {
					ok: false,
					status,
					error: "Failed to reload Pi runtime after installing opencode-pi.",
				};
			}
			return await refreshOpencodeProvider(updatedDisabled);
		} catch (error) {
			const status = await getOpencodeProviderStatus(new Set(getConfig().disabledPackages), {
				forceProbe: true,
			});
			return {
				ok: false,
				status,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	},
	"provider.opencodeUninstall": async () => {
		const currentDisabled = new Set(getConfig().disabledPackages);
		try {
			const pkgInfo = await getOpencodePackageInfo(currentDisabled);
			if (pkgInfo.installedSource) {
				await piPackagesRemove(
					{ projectTrusted: () => false },
					{ source: pkgInfo.installedSource, scope: "user" },
				);
			}
			if (pkgInfo.switchKeys.length > 0) {
				const keys = new Set(pkgInfo.switchKeys);
				const nextDisabled = getConfig().disabledPackages.filter((entry) => !keys.has(entry));
				if (nextDisabled.length !== getConfig().disabledPackages.length) {
					updateConfig({ disabledPackages: nextDisabled });
				}
			}
			refreshPiPackages();
			await rebuildPiRuntimeGeneration();
			invalidateOpencodeProbeCache();
			return await refreshOpencodeProvider(new Set(getConfig().disabledPackages));
		} catch (error) {
			const status = await getOpencodeProviderStatus(new Set(getConfig().disabledPackages), {
				forceProbe: true,
			});
			return {
				ok: false,
				status,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	},
	"provider.opencodeRefresh": async () => {
		const currentDisabled = new Set(getConfig().disabledPackages);
		const pkgInfo = await getOpencodePackageInfo(currentDisabled);
		if (pkgInfo.packageInstalled && pkgInfo.packageEnabled) {
			await rebuildPiRuntimeGeneration();
		}
		return await refreshOpencodeProvider(new Set(getConfig().disabledPackages));
	},
	"host.update": (_params, ctx) => {
		if (!ctx.runHostUpdate) throw new Error("Host update is unavailable.");
		ctx.runHostUpdate();
		return { ok: true } as const;
	},
	"settings.update": (params, ctx) => {
		const config = params.config;
		if (ctx.protocolVersion !== undefined) {
			if (ctx.protocolVersion < ACP_PROTOCOL_VERSION && Object.hasOwn(config, "acpClients")) {
				throw new Error("ACP settings require a newer host protocol.");
			}
			if (
				ctx.protocolVersion < ACP_START_TIMEOUT_PROTOCOL_VERSION &&
				Object.hasOwn(config, "acpStartTimeoutMs")
			) {
				throw new Error("ACP settings require a newer host protocol.");
			}
		}
		return updateConfig(config);
	},
	"environment.get": () => hostEnvironmentStatus(),
	"environment.update": (params) => updateHostEnvironment(params.environment),
	"feedback.respond": (params) => {
		respondToInvitation(params.action);
		return { ok: true } as const;
	},
	"feedback.survey": async (params) => {
		await refreshInAppSurvey();
		const survey = currentInAppSurvey();
		if (!survey || surveyIsCompleted(survey.id, survey.iteration)) return { survey: null };
		const language =
			typeof params?.language === "string" && params.language.length <= 35
				? params.language
				: undefined;
		return { survey: localizeSurvey(survey, language) };
	},
	"feedback.survey.submit": async (params) => {
		const submission = invalidSurveyOnThrow(() => parseSurveySubmission(params));
		const survey = await confirmInAppSurvey().catch(() => {
			throw new CodedError("SURVEY_NOT_SENT", "Survey could not be confirmed");
		});
		if (!survey || surveyIsCompleted(survey.id, survey.iteration)) {
			throw new CodedError("SURVEY_UNAVAILABLE", "Survey is unavailable");
		}
		if (
			survey.id !== submission.surveyId ||
			survey.iteration !== submission.iteration ||
			localizeSurvey(survey, submission.language).language !== submission.language
		) {
			throw new CodedError("SURVEY_CHANGED", "Survey changed");
		}
		const properties = invalidSurveyOnThrow(() => surveyResponse(survey, submission));
		if (!captureSurveyResponse(properties)) {
			throw new CodedError("SURVEY_NOT_SENT", "Survey answers were not sent");
		}
		try {
			completeSurvey(survey.id, survey.iteration);
		} catch (error) {
			log.warn("survey completion was not persisted", error);
		}
		return { ok: true } as const;
	},
	"client.reportError": (params) => {
		reportClientError(typeof params === "object" && params !== null ? params : {});
		return { ok: true } as const;
	},
	"history.search": (p, ctx) => {
		const { filter, labels } = buildHistoryScope(
			p.scope,
			listProjects(),
			(projectId) => listWorkspaceRecords(projectId),
			historyHiddenCwd(ctx.protocolVersion),
		);
		return getHistoryIndex().search({
			query: p.query,
			filter,
			labels,
			limit: clampLimit(p.limit),
		});
	},

	"history.repeat": (p) =>
		checkRepeat({
			text: p.text,
			...(p.sessionId ? { sessionId: p.sessionId } : {}),
			...authoringCwd(p),
		}),
	"repeatHint.report": (p) => {
		reportRepeatHint(p.action, p.fingerprint);
		return { ok: true } as const;
	},
	"authoring.targets": (p) => authoringTargetsFor(authoringCwd(p, true).cwd),
	"skill.create": (p) =>
		createSkillFor({
			scope: p.scope,
			name: p.name,
			content: p.content,
			...authoringCwd(p, true),
			...(p.sessionId ? { sessionId: p.sessionId } : {}),
		}),
	"rule.append": (p) =>
		appendRuleFor({
			scope: p.scope,
			text: p.text,
			...authoringCwd(p, true),
			...(p.sessionId ? { sessionId: p.sessionId } : {}),
		}),

	"search.query": (p, ctx) => hostSearch().query(p, { chats: seesChats(ctx.protocolVersion) }),
	"search.text": (p, ctx) =>
		hostSearch().text(ctx.clientKey, p, (batch) => publishSearchText(ctx.clientKey, batch)),
	"search.preview": (p, ctx) => hostSearch().preview(p, { chats: seesChats(ctx.protocolVersion) }),

	"review.get": async (p) => {
		void ensureWatch(p.workspaceId);
		return markClientStale(await getReviewSnapshot(p.workspaceId), p.workspaceId);
	},
	"review.commentAdd": (p) => {
		const capture = additionalCapture();
		return withReviewLock(p.workspaceId, async () => {
			const comment = await addComment(p);
			captureReviewCommentAdded(capture, comment);
			return comment;
		});
	},
	"review.commentUpdate": (p) => {
		const capture = additionalCapture();
		return withReviewLock(p.workspaceId, async () => {
			const terminal = p.status === "resolved" || p.status === "dismissed" ? p.status : null;
			const before = terminal
				? (await getReviewSnapshot(p.workspaceId)).comments.find((c) => c.id === p.id)?.status
				: undefined;
			const updated = await updateComment(p);
			if (terminal && before !== terminal && updated.status === terminal)
				captureReviewCommentResolved(capture, "user", terminal);
			// Resolving/dismissing the item's last open finding must clear its changes_requested verdict
			// too (no-op while findings remain), the same invariant as commentDelete.
			if (updated.origin?.todoId)
				await clearChangesRequestedIfResolved({
					workspaceId: p.workspaceId,
					sessionId: updated.origin.sessionId,
					id: updated.origin.todoId,
				});
			return updated;
		});
	},
	"review.commentDelete": (p) => {
		return withReviewLock(p.workspaceId, async () => {
			const origin = (await getReviewSnapshot(p.workspaceId)).comments.find(
				(c) => c.id === p.id,
			)?.origin;
			await deleteComment(p.workspaceId, p.id);
			// A changes_requested verdict must not outlive its findings: if this was the item's last open
			// finding, drop the verdict back to unreviewed.
			if (origin?.todoId)
				await clearChangesRequestedIfResolved({
					workspaceId: p.workspaceId,
					sessionId: origin.sessionId,
					id: origin.todoId,
				});
			return { ok: true } as const;
		});
	},
	"review.fileDone": (p) => {
		return withReviewLock(p.workspaceId, async () => {
			await markFileDone(p.workspaceId, p.path);
			return { ok: true } as const;
		});
	},
	"review.close": (p) => {
		return withReviewLock(p.workspaceId, async () => {
			await clearReview(p.workspaceId);
			return { ok: true } as const;
		});
	},
	"review.sendComment": (p) => {
		const capture = additionalCapture();
		return withReviewLock(p.workspaceId, async () =>
			sendToFileChat(p.workspaceId, await sendableComments(p.workspaceId, [p.id]), p, capture),
		);
	},
	"review.sendBatch": (p) => {
		const capture = additionalCapture();
		return withReviewLock(p.workspaceId, async () => {
			const comments = await sendableComments(p.workspaceId, p.commentIds);
			const sessions: ReviewSendResult[] = [];
			for (const group of reviewSendGroups(comments, p.sessionId)) {
				sessions.push(await sendToFileChat(p.workspaceId, group, p, capture));
			}
			if (sessions.length === 0) throw new Error("No draft comments to send.");
			return { sessions };
		});
	},
	"template.list": async (params) => ({
		templates: listTemplates(await resolveTemplateReadDirs(params)),
	}),
	"template.get": async (p) => getTemplate(await resolveTemplateReadDirs(p), p.name, p.scope),
	"template.save": async (p) => {
		const dirs = templateDirs(p.workspaceId ? getWorkspace(p.workspaceId).worktreePath : undefined);
		const template = saveTemplate(dirs, p.scope, p.name, p.content, { create: p.create === true });
		if (!p.sessionId) return template;
		const expect = { command: template.name, path: template.filePath };
		return { ...template, reload: await reloadAfterSave(p.sessionId, expect) };
	},
	"template.delete": (p) => {
		const dirs = templateDirs(p.workspaceId ? getWorkspace(p.workspaceId).worktreePath : undefined);
		deleteTemplate(dirs, p.scope, p.name);
		return { ok: true } as const;
	},
};

function isWsMethod(method: string): method is WsMethodName {
	return Object.hasOwn(handlers, method);
}

async function probeClaudeSubscriptionAuth(): Promise<ClaudeAuthProbeResult> {
	const [accounts, cliStatus] = await Promise.all([
		detectAccounts(),
		probeClaudeCliStatus().catch(() => null),
	]);
	const claude = accounts.find((account) => account.source === "claude-code");
	const plan = cliStatus?.accountPlan ?? claude?.plan;
	const authenticated = cliStatus?.authenticated ?? Boolean(claude);
	return authenticated
		? { authenticated: true, ...(plan ? { plan } : {}) }
		: { authenticated: false };
}

function acpManager(ctx: RequestContext): AcpSessionManager {
	if (!ctx.acp) throw new Error("ACP chat service is unavailable.");
	return ctx.acp;
}

function dispatch<M extends WsMethodName>(method: M, params: WsParams<M>, ctx: RequestContext) {
	return handlers[method](params, ctx);
}

export function requestMethodDiagnostic(method: string): string {
	return isWsMethod(method) ? method : "unknown method";
}

export function requestErrorReport(method: string): ErrorReport {
	return {
		source: "request",
		handled: true,
		...(isWsMethod(method) ? { requestMethod: method } : {}),
	};
}

function supportsBranchStatus(protocolVersion: number | undefined): boolean {
	return protocolVersion === undefined || protocolVersion >= BRANCH_STATUS_PROTOCOL_VERSION;
}

export function shouldRefreshOpenReview(allowCached: boolean | undefined): boolean {
	return allowCached !== true;
}

export function openReviewForClient(
	review: OpenBranchReview | null,
	protocolVersion: number | undefined,
): OpenBranchReview | null {
	if (
		!review ||
		protocolVersion === undefined ||
		protocolVersion >= WORKSPACE_SETTLE_PROTOCOL_VERSION
	)
		return review;
	return review.state === undefined || review.state === "open" ? review : null;
}

/** Git- and review-backed methods keyed by a workspace: a chat without a project is refused at the door, before any git work. */
const REPOSITORY_ONLY_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
	"git.status",
	"git.diffFile",
	"git.listCommits",
	"workspace.turns",
	"workspace.diffStats",
	"workspace.setDiffBase",
	"change.revert",
	"change.undo",
	"pr.preview",
	"pr.generate",
	"pr.ready",
	"pr.merge",
	"pr.reopen",
	"pr.open",
	"review.get",
	"review.commentAdd",
	"review.commentUpdate",
	"review.commentDelete",
	"review.fileDone",
	"review.close",
	"review.sendComment",
	"review.sendBatch",
	"todo.review",
	"todo.startReview",
	"todo.reviewAll",
	"todo.requestFix",
	"spec.graph",
]);

/** Doors that start or attach a session or a terminal: a chat being deleted, or whose deletion is pending, refuses them. */
const CHAT_RESOURCE_DOORS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
	"chat.continue",
	"session.create",
	"session.getMessages",
	"session.nudge",
	"session.resources",
	"backgroundCommand.output",
	"backgroundCommand.stop",
	"subagent.stop",
	"subagent.stopAll",
	"terminal.reserve",
	"terminal.attach",
]);

function paramWorkspaceId(params: unknown, orId: boolean): string | null {
	if (!params || typeof params !== "object") return null;
	const { workspaceId, id } = params as { workspaceId?: unknown; id?: unknown };
	if (typeof workspaceId === "string") return workspaceId;
	return orId && typeof id === "string" ? id : null;
}

function refuseRepositoryOnlyForChats(method: WsMethodName, params: unknown): void {
	if (!REPOSITORY_ONLY_METHODS.has(method)) return;
	const candidate = paramWorkspaceId(params, true);
	if (candidate === null) return;
	let workspace: Workspace;
	try {
		workspace = getWorkspace(candidate);
	} catch {
		return;
	}
	assertNotChatWorkspace(workspace, "asked about git, changes, reviews or pull requests");
}

export async function handleRequest(
	method: string,
	params: unknown,
	ctx: RequestContext,
): Promise<unknown> {
	if (!isWsMethod(method)) throw new Error(`Unknown method: ${method}`);
	if (
		method.startsWith("android.") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < ANDROID_EMULATOR_PROTOCOL_VERSION
	) {
		throw new Error("Android emulator controls require a newer host protocol.");
	}
	if (
		(method === "android.emulator.keyevent" || method.startsWith("android.emulator.stream.")) &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < ANDROID_STREAM_PROTOCOL_VERSION
	) {
		throw new Error("Android real-time streaming controls require a newer host protocol.");
	}
	if (
		method.startsWith("acp.") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < ACP_PROTOCOL_VERSION
	) {
		throw new Error("ACP chats require a newer host protocol.");
	}
	if (
		method.startsWith("sandbox.") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < SANDBOX_PROTOCOL_VERSION
	) {
		throw new Error("Sandbox controls require a newer host protocol.");
	}
	if (
		method === "acp.client.models" &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < ACP_MODEL_CATALOG_PROTOCOL_VERSION
	) {
		throw new Error("ACP model discovery requires a newer host protocol.");
	}
	if (
		method.startsWith("acp.client.auth") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < ACP_AUTH_PROTOCOL_VERSION
	) {
		throw new Error("ACP authentication requires a newer host protocol.");
	}
	if (
		(method.startsWith("acp.store.") || method === "acp.claude.authTerminal.start") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < ACP_STORE_PROTOCOL_VERSION
	) {
		throw new Error("ACP Store requires a newer host protocol.");
	}
	if (
		method === "provider.config.open" &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < PROVIDER_CONFIG_OPEN_PROTOCOL_VERSION
	) {
		throw new Error("Provider configuration opening requires a newer host protocol.");
	}
	if (
		(method === "provider.config.get" || method === "provider.config.save") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < PROVIDER_CONFIG_PROTOCOL_VERSION
	) {
		throw new Error("Provider configuration editing requires a newer host protocol.");
	}
	if (
		(method.startsWith("browser.") ||
			method.startsWith("http.request.") ||
			method.startsWith("system.resources") ||
			method === "system.process.kill" ||
			method.startsWith("git.control.")) &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < WORKSPACE_TOOLS_PROTOCOL_VERSION
	) {
		throw new Error("Workspace tools require a newer host protocol.");
	}
	if (
		(method === "git.control.renameBranch" || method === "git.control.removeWorktree") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < GIT_WORKTREE_ACTIONS_PROTOCOL_VERSION
	) {
		throw new Error("Git worktree actions require a newer host protocol.");
	}
	if (
		(method === "browser.engine.status" ||
			method.startsWith("browser.stream.") ||
			method === "browser.resize" ||
			method === "browser.back" ||
			method === "browser.forward" ||
			method === "browser.reload" ||
			method === "browser.pointer" ||
			method === "browser.wheel" ||
			method === "browser.key" ||
			method === "browser.text" ||
			method.startsWith("browser.dialog.") ||
			method === "browser.screenshot" ||
			method === "browser.evaluate" ||
			method === "browser.elements" ||
			method.startsWith("browser.console.") ||
			method.startsWith("browser.network.") ||
			method === "browser.storage" ||
			method === "browser.highlight") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < BROWSER_DEVTOOLS_PROTOCOL_VERSION
	) {
		throw new Error("Browser DevTools require a newer host protocol.");
	}
	if (
		method.startsWith("provider.models.") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < PROVIDER_MODELS_PROTOCOL_VERSION
	) {
		throw new Error("Provider model editing requires a newer host protocol.");
	}
	if (
		method.startsWith("file.executables.") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < FILE_EXECUTABLES_PROTOCOL_VERSION
	) {
		throw new Error("File executables require a newer host protocol.");
	}
	if (
		method.startsWith("runs.") &&
		ctx.protocolVersion !== undefined &&
		ctx.protocolVersion < RUNS_PROTOCOL_VERSION
	) {
		throw new Error("Runs require a newer host protocol.");
	}
	refuseRepositoryOnlyForChats(method, params);
	if (CHAT_RESOURCE_DOORS.has(method)) {
		const workspaceId = paramWorkspaceId(params, false);
		if (workspaceId !== null) assertChatOpen(workspaceId);
	}
	return dispatch(method, params as WsParams<typeof method>, ctx);
}
