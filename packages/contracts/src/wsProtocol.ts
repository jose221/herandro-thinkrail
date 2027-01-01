import type { ChatAttachmentResult } from "./attachments";
import type {
	DbConnectionInput,
	DbConnectionListItem,
	DbConnectionProfile,
	DbConnectionStatus,
	DbDetectedConfig,
	DbEngine,
	DbExplainResult,
	DbHistoryEntry,
	DbQueryResult,
	DbSavedQuery,
	DbSavedQueryInput,
	DbSchemaDiffResult,
	DbSchemaInfo,
	DbTableSampleResult,
	DbTestResult,
} from "./database";
import type {
	AcpClientCheckResult,
	AcpConfigOption,
	AcpDistributionKind,
	AcpInteractionReply,
	AcpModelSelection,
	AcpSessionEvent,
	AcpSessionSnapshot,
	AcpSessionSummary,
	AcpStoreCatalog,
	AcpStoreInstallResult,
	AndroidDisplayMode,
	AndroidEmulatorDetails,
	AndroidEmulatorLogs,
	AndroidEmulatorPreferences,
	AndroidEmulatorRecordingStatus,
	AndroidEmulatorScreenshot,
	AndroidEmulatorStatus,
	AndroidKeyEvent,
	AndroidPerformanceMode,
	AntigravityProviderActionResult,
	AntigravityProviderStatus,
	AppConfig,
	AppConfigUpdate,
	AppSurvey,
	AuthoredFile,
	AuthoringReload,
	AuthoringScope,
	AuthoringTargets,
	BackgroundCommandCompletionDetails,
	BackgroundCommandOutputResult,
	BranchList,
	BranchStatus,
	BrowserConsoleEntry,
	BrowserElementInfo,
	BrowserEngineStatus,
	BrowserNetworkEntry,
	BrowserPageSnapshot,
	BrowserPerformanceMode,
	BrowserPreferences,
	BrowserSession,
	BrowserStorageSnapshot,
	CaptureFrame,
	CaptureKind,
	CaptureMimeType,
	ChangeReceipt,
	CompletionDelivery,
	DebugAdapterAvailability,
	DebugBreakpoint,
	DebugConfiguration,
	DebugEnvironmentInfo,
	DebugOutputEntry,
	DebugScope,
	DebugSessionMode,
	DebugSessionSnapshot,
	DebugStackFrame,
	DebugVariable,
	DelegationRunStatus,
	DetectedAccount,
	DevServerPort,
	DiffStats,
	EditorCompletionItem,
	EditorDiagnostic,
	EditorInfo,
	ExistingWorktreeCandidate,
	ExtensionBrowseResult,
	ExtensionCatalogEntry,
	ExtensionQueryParams,
	FileExecutableDetectionResult,
	FileExecutableEnvironment,
	FileExecutableEvent,
	FileExecutableInput,
	FileExecutableMatchResult,
	FileExecutablePromptJob,
	FileExecutableRule,
	FileExecutableRun,
	FileExecutableUpdateResult,
	FileExecutionContext,
	FileNode,
	GitBlameLine,
	GitChangelist,
	GitCommit,
	GitCommitChecks,
	GitControlBranches,
	GitControlCommitFile,
	GitControlCommitResult,
	GitControlDiff,
	GitControlLogEntry,
	GitControlOperationResult,
	GitControlStashEntry,
	GitControlStatus,
	GitDiffScope,
	GitFileCommit,
	GithubAuthStatus,
	GitStatus,
	HistoryScope,
	HistorySearchResult,
	HostEnvironment,
	HostEnvironmentStatus,
	HostEnvironmentUpdateResult,
	HttpHistoryDetail,
	HttpHistoryEntry,
	HttpRequestInput,
	HttpResponseResult,
	IdeDocumentLink,
	IdeHover,
	IdeLocations,
	IdeReferenceItem,
	IdeSymbolItem,
	InstalledFontsResult,
	JbcentralActionResult,
	JbcentralConnectResult,
	JbcentralLoginResult,
	JbcentralQuotaSnapshot,
	LocalLocalesSnapshot,
	LoginReply,
	LspServerCatalogItem,
	McpExposure,
	McpListResult,
	McpReadOutputResult,
	McpServerEntryInput,
	McpServerLog,
	McpServerScope,
	McpStatusSnapshot,
	MediaCapture,
	MemoryAnalysis,
	MemoryCheckpoint,
	MergeMethod,
	MergePrResult,
	OpenBranchReview,
	OpencodeProviderActionResult,
	OpencodeProviderStatus,
	OpenPrResult,
	PackageInstallResult,
	PiPackageResourceType,
	PiPackageScope,
	PiPackagesCatalog,
	PrBodySource,
	Project,
	ProjectPathStatus,
	ProjectTrustSummary,
	ProviderConfig,
	ProviderConfigUpdate,
	ProviderModelDefinition,
	ProviderStatusReport,
	ProviderWarning,
	PrPreview,
	PullRequestAuthorPage,
	PullRequestFilter,
	PullRequestPage,
	PullRequestSizeEntry,
	PullRequestSummary,
	RepeatHintAction,
	RepeatMatch,
	ResourceHistoryCursor,
	ResourceHistoryPage,
	ResourceKind,
	ResourceMeta,
	RevertTarget,
	ReviewAnchor,
	ReviewComment,
	ReviewCommentKind,
	ReviewCommentStatus,
	ReviewFixDetails,
	ReviewSnapshot,
	RunAttachment,
	RunDefinition,
	RunDraft,
	RunEnvironment,
	RunExecutionRecord,
	RunListResult,
	RunParamsSchema,
	RunReportConfig,
	RunScope,
	RunSubScript,
	SavedHttpRequest,
	SearchContext,
	SearchKind,
	SearchPreviewResult,
	SearchPreviewTarget,
	SearchQueryResult,
	SessionResources,
	SessionStateRecord,
	SettledRemovalResult,
	SpecGraphSnapshot,
	SshAuditEntry,
	SshExecResult,
	SshHost,
	SshHostInput,
	SshTestResult,
	SshTunnelStatus,
	SubagentCatalogEntry,
	SubagentCompletionDetails,
	SubagentOverride,
	SurveyInvitationResponse,
	SurveySubmitParams,
	SystemResourceSnapshot,
	Template,
	TemplateInfo,
	TemplateScope,
	TodoItem,
	TodoPlan,
	TodoStatus,
	TurnChangeSet,
	UserFontsSnapshot,
	UserThemesSnapshot,
	Workspace,
	WorkspaceArtifactsSnapshot,
	WorkspacePathMatch,
	WorkspaceRemovalCheck,
} from "./domain";
import { isControlMessage, isDelegationRunDetails } from "./domain";
import type {
	ContextBreakdown,
	ExtUiResponse,
	ImageContent,
	ModelExtraParamValues,
	QueueLane,
	RefreshedModels,
	RemovedQueuedMessage,
	SessionQueueContent,
	SessionStats,
	SessionSummary,
	SkillCatalogEntry,
	SlashCommandInfo,
	ThinkingLevel,
	ToolResponseDetails,
	ToolResponsePendingDetails,
	TranscriptMessage,
	WireCustomMessage,
	WireModel,
} from "./piProtocol";
import type {
	SandboxDenials,
	SandboxEngineActionResult,
	SandboxEnvironment,
	SandboxMode,
	SandboxPruneResult,
	SandboxServiceLink,
	SandboxSettings,
	SandboxStatus,
	SandboxUsage,
} from "./sandbox";
import type { SpeechErrorCode, SpeechModel, SpeechStatus } from "./speech";
import type {
	HttpRequestVisualInput,
	MediaAnnotationOp,
	PresentationCreateInput,
	PresentationDeck,
	PresentationExportResult,
	PresentationListPage,
	PresentationListQuery,
	PresentationUpdateInput,
	ReportCreateInput,
	ReportDocument,
	ReportExportPdfResult,
	ReportListPage,
	ReportListQuery,
	ReportUpdateInput,
	SlideData,
	StudioMediaAsset,
	StudioMediaSource,
	StudioScope,
} from "./studio";

export interface TerminalDataPush {
	id: string;
	data: string;
	truncated?: boolean;
}

export interface TerminalExitPush {
	id: string;
	exitCode: number;
}

export interface TerminalDetachedPush {
	workspaceId: string;
	tabKey: string;
}

export const INITIAL_TERMINAL_TAB_KEY = "thinkrail-initial";

export type TerminalScope = "workspace" | "host";

export interface TerminalTabInfo {
	tabKey: string;
	title: string;
	scope?: TerminalScope;
}

export interface TerminalTabsPush {
	workspaceId: string;
	tabs: TerminalTabInfo[];
}

export type SandboxTerminalState = "disabled" | "starting" | "running" | "not-running";

export interface SandboxTerminalStatus {
	workspaceId: string;
	state: SandboxTerminalState;
	environmentId?: string;
	environmentName?: string;
	lastError?: string;
}

export interface SandboxTerminalOpenResult {
	id: string;
	created: boolean;
	replay?: string;
	environmentName?: string;
}

export type AuthoringLocation =
	| { workspaceId: string; projectId?: never }
	| { projectId: string; workspaceId?: never }
	| { workspaceId?: never; projectId?: never };

export const MAX_TERMINAL_PATH_CANDIDATES = 64;
export const MAX_TERMINAL_PATH_LENGTH = 4096;

export type TerminalPathTarget =
	{ kind: "file" | "dir"; relPath: string } | { kind: null; relPath: null };

export type TemplateReadLocation =
	| { workspaceId: string; projectId?: never; baseRef?: never }
	| { projectId: string; workspaceId?: never; baseRef?: string }
	| { workspaceId?: never; projectId?: never; baseRef?: never };

export const PROTOCOL_VERSION = 164;
export const OPENCODE_PROVIDER_PROTOCOL_VERSION = 164;
export const ANTIGRAVITY_PROVIDER_PROTOCOL_VERSION = 163;
export const DATABASE_PROTOCOL_VERSION = 162;
export const RUNS_PROTOCOL_VERSION = 161;
export const GIT_WORKTREE_ACTIONS_PROTOCOL_VERSION = 160;
export const ACP_INTERACTION_PROTOCOL_VERSION = 159;
export const WORKSPACE_SETTLE_ATTENTION_PROTOCOL_VERSION = 158;
export const FILE_EXECUTABLES_PROTOCOL_VERSION = 157;
export const ACP_STORE_PROTOCOL_VERSION = 156;
export const SSH_PROTOCOL_VERSION = 155;
export const SANDBOX_METRICS_PROTOCOL_VERSION = 152;
export const SANDBOX_PROTOCOL_VERSION = 153;
export const SANDBOX_TERMINAL_PROTOCOL_VERSION = 154;
export const GIT_CHECKS_PROTOCOL_VERSION = 150;
export const IDE_NAVIGATION_PROTOCOL_VERSION = 149;
export const TOOL_SYNC_PROTOCOL_VERSION = 148;
export const DEBUG_PROTOCOL_VERSION = 147;
export const RESOURCES_TOOL_PROTOCOL_VERSION = 147;
export const EDITOR_CODING_PROTOCOL_VERSION = 146;
export const CONTEXT_BREAKDOWN_PROTOCOL_VERSION = 146;
export const WORKTREE_DIRECTORY_PROTOCOL_VERSION = 145;
export const SETTLED_REMOVAL_PROTOCOL_VERSION = 144;
export const TERMINAL_FONT_SIZE_PROTOCOL_VERSION = 143;
export const TERMINAL_LINKS_PROTOCOL_VERSION = 142;
export const REPEAT_HINT_PROTOCOL_VERSION = 141;
export const FS_OPEN_EXTERNALLY_PROTOCOL_VERSION = 140;
export const PR_COMPARE_BODY_PROTOCOL_VERSION = 139;
export const CUSTOM_ENDPOINT_API_PROTOCOL_VERSION = 138;
export const REVIEW_FIX_ROUNDS_SETTING_PROTOCOL_VERSION = 137;
export const PROJECTS_FOLDER_PROTOCOL_VERSION = 136;
export const REF_RESOURCE_PREVIEW_PROTOCOL_VERSION = 135;
export const FS_REVEAL_PROTOCOL_VERSION = 134;
export const PULL_REQUEST_REVIEW_PROTOCOL_VERSION = 133;
export const EXTENSION_BROWSE_PROTOCOL_VERSION = 132;
export const INSTALLED_EXTENSIONS_PROTOCOL_VERSION = 131;
export const EXTENSION_QUERY_PROTOCOL_VERSION = 130;
export const CHAT_ATTACHMENTS_PROTOCOL_VERSION = 129;
export const BROWSER_DEVTOOLS_PROTOCOL_VERSION = 129;
export const ANDROID_STREAM_PROTOCOL_VERSION = 129;
export const EXTRA_PARAMS_PROTOCOL_VERSION = 128;
export const ARTIFACT_OUTPUTS_PROTOCOL_VERSION = 128;
export const SUBAGENT_CATALOG_PROTOCOL_VERSION = 127;
export const SERVER_FALLBACK_PROTOCOL_VERSION = 126;
export const MCP_USER_SERVERS_PROTOCOL_VERSION = 125;
export const ARTIFACT_ROLES_PROTOCOL_VERSION = 124;
export const KEYBINDINGS_PROTOCOL_VERSION = 123;
export const BROWSER_VIEW_PROTOCOL_VERSION = 122;
export const ARTIFACTS_PROTOCOL_VERSION = 121;
export const IMAGE_REFS_PROTOCOL_VERSION = 120;
export const IMAGES_ROUTE = "/images/";
export const WORKSPACE_PATH_RESOLVE_PROTOCOL_VERSION = 119;
export const FS_MUTATIONS_PROTOCOL_VERSION = 118;
export const EXTENSION_EDITOR_TEXT_PROTOCOL_VERSION = 115;
export const CUSTOM_MODEL_CONTEXT_PROTOCOL_VERSION = 116;
export const PROJECT_ORDER_PROTOCOL_VERSION = 117;
export const QUESTION_PANEL_PROTOCOL_VERSION = 114;
export const SPEC_SECTIONS_PROTOCOL_VERSION = 113;
export const TEXT_SEARCH_PROTOCOL_VERSION = 112;
export const CACHE_WARMING_SETTINGS_PROTOCOL_VERSION = 111;
export const CONTINUATION_PROTOCOL_VERSION = 110;
export const CHATS_PROTOCOL_VERSION = 109;
export const OTHER_AGENT_SKILLS_PROTOCOL_VERSION = 108;
export const SPEECH_PROTOCOL_VERSION = 107;
export const SEARCH_PROTOCOL_VERSION = 106;
export const ACP_PROTOCOL_VERSION = 96;
export const ACP_CONFIG_OPTIONS_PROTOCOL_VERSION = 98;
export const ACP_MODEL_CATALOG_PROTOCOL_VERSION = 99;
export const ANDROID_EMULATOR_PROTOCOL_VERSION = 100;
export const ACP_AUTH_PROTOCOL_VERSION = 102;
export const ACP_SESSION_TITLE_PROTOCOL_VERSION = 103;
export const ACP_START_TIMEOUT_PROTOCOL_VERSION = 104;
export const PROVIDER_CONFIG_OPEN_PROTOCOL_VERSION = 105;
export const PROVIDER_CONFIG_PROTOCOL_VERSION = 106;
export const WORKSPACE_TOOLS_PROTOCOL_VERSION = 107;
export const MEDIA_CAPTURE_PROTOCOL_VERSION = 108;
export const ANDROID_EMULATOR_CAPTURE_PROTOCOL_VERSION = 108;
export const PROVIDER_MODELS_PROTOCOL_VERSION = 97;
export const WORKSPACE_CREATION_PROTOCOL_VERSION = 104;
export const EXTENSION_SETTINGS_PROTOCOL_VERSION = 105;
export const ASK_DISCUSS_PROTOCOL_VERSION = 105;
export const GITHUB_STAR_PROTOCOL_VERSION = 103;
export const FONTS_PROTOCOL_VERSION = 102;
export const CUSTOM_ENDPOINTS_PROTOCOL_VERSION = 101;
export const PI_PACKAGES_PROTOCOL_VERSION = 100;
export const PROVIDER_WARNINGS_PROTOCOL_VERSION = 99;
export const SURVEY_TRANSLATIONS_PROTOCOL_VERSION = 98;
export const RESOURCE_HISTORY_PROTOCOL_VERSION = 96;
export const PROJECT_CLONE_PROTOCOL_VERSION = 95;
export const ONBOARDING_PROTOCOL_VERSION = 94;
export const LAYOUT_PLAN_PRESET_PROTOCOL_VERSION = 94;
export const TOOL_RESPONSE_PROTOCOL_VERSION = 93;
export const USER_THEMES_PROTOCOL_VERSION = 92;
export const HOST_ENVIRONMENT_PROTOCOL_VERSION = 91;
export const CLIENT_ERROR_REPORT_PROTOCOL_VERSION = 90;
export const LOCALES_PROTOCOL_VERSION = 89;
export const REVIEW_ACTIONS_PROTOCOL_VERSION = 88;
export const BRANCH_STATUS_PROTOCOL_VERSION = 87;
export const WORKSPACE_READ_STATE_PROTOCOL_VERSION = 86;
export const PROJECT_RENAME_PROTOCOL_VERSION = 85;
export const MCP_TOOL_GRANTS_PROTOCOL_VERSION = 84;
export const MCP_PROTOCOL_VERSION = 83;
export const EXTENSION_CATALOG_PROTOCOL_VERSION = 82;
export const PROJECT_TRUST_PROTOCOL_VERSION = 81;
export const TURN_CHANGES_PROTOCOL_VERSION = 80;
export const SUBAGENT_CONCURRENCY_PROTOCOL_VERSION = 79;
export const WORKSPACE_SETTLE_PROTOCOL_VERSION = 78;
export const MODEL_PICKER_PROTOCOL_VERSION = 77;
export const CONTEXT_WINDOW_SETTINGS_PROTOCOL_VERSION = 76;
export const CHANGE_MUTATIONS_PROTOCOL_VERSION = 75;
export const RESOURCE_META_PROTOCOL_VERSION = 75;
export const REVIEW_RICH_ANCHORS_PROTOCOL_VERSION = 74;
export const DEFAULT_MODEL_PROTOCOL_VERSION = 72;
export const CHAT_RESOURCES_PROTOCOL_VERSION = 71;
export const HOST_UPDATE_RUN_PROTOCOL_VERSION = 70;
export const PLAN_REVIEW_SUBAGENT_PROTOCOL_VERSION = 67;
export const AGENT_REVIEW_SETTING_PROTOCOL_VERSION = 68;
export const PLAN_SUMMARY_GENERATION_PROTOCOL_VERSION = 69;
export const SESSION_STATE_PROTOCOL_VERSION = 73;
export const ANALYTICS_CONSENT_PROTOCOL_VERSION = 65;
export const SESSION_RENAME_PROTOCOL_VERSION = 66;
export const SESSION_TITLE_MAX_LENGTH = 80;

export function normalizeSessionTitle(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const title = value.replace(/[\r\n]+/g, " ").trim();
	return title.length > 0 && title.length <= SESSION_TITLE_MAX_LENGTH ? title : null;
}

export const WINDOWS_SHELL_SETTINGS_PROTOCOL_VERSION = 62;
export const PROJECT_TEMPLATE_PREVIEW_PROTOCOL_VERSION = 63;
export const THEME_SYSTEM_PROTOCOL_VERSION = 58;
export const SUBAGENT_SETTINGS_PROTOCOL_VERSION = 57;
export const JBCENTRAL_QUOTA_PROTOCOL_VERSION = 59;
export const WORKSPACE_RENAME_PROTOCOL_VERSION = 55;
export const FEEDBACK_SURVEY_PROTOCOL_VERSION = 97;

export type HostPlatform = "darwin" | "linux" | "win32";

export type HostUpdateStatus = "available" | "running" | "succeeded" | "failed";

export interface HostUpdateNotice {
	currentVersion: string;
	availableVersion: string;
	channel: string;
	status?: HostUpdateStatus;
}

export interface ServerWelcome {
	protocolVersion: number;
	appVersion?: string;
	hostPlatform?: HostPlatform;
	hostUpdate?: HostUpdateNotice;
	projects: Project[];
	recentProjects: Project[];
	config: AppConfig;
	/** Voice input state, from `SPEECH_PROTOCOL_VERSION`; later changes arrive on `speech.changed`. */
	speech?: SpeechStatus;
}

/** A projectless chat: its `kind: "chat"` workspace in the Chats container plus the one session it owns. */
export interface ChatCreateResult {
	workspace: Workspace;
	sessionId: string;
	model: WireModel | null;
	thinkingLevel: ThinkingLevel;
	extraParams?: ModelExtraParamValues;
}

/** What deleting a chat would trash besides its transcripts: the files its folder holds (bounded count). */
export interface ChatInspection {
	files: number;
	/** The walk stopped at its entry or time budget; the folder may hold more. */
	truncated: boolean;
}

export type ChatContinuationPhase =
	"requested" | "summarizing" | "creating" | "started" | "failed" | "lost";

/**
 * Continue in workspace: one in-memory operation per user gesture. The source chat's agent writes the
 * summary and calls `continue_in_workspace`; the host creates the workspace, its chat and the handoff.
 */
export interface ChatContinuation {
	operationId: string;
	sourceWorkspaceId: string;
	sourceSessionId: string;
	projectId: string;
	phase: ChatContinuationPhase;
	workspaceId?: string;
	sessionId?: string;
	/** Reported apart from the phase: the handoff reached the new chat, or it did not. */
	firstMessage?: "sent" | "failed";
	reason?: string;
}

export const CONTINUE_IN_WORKSPACE_REQUEST_CUSTOM_TYPE = "continue-in-workspace-request";

export interface ContinueInWorkspaceRequestDetails {
	operationId: string;
	projectId: string;
	projectName: string;
}

/** The host's request to the source chat's agent: write the summary and hand over — a card, never a user turn. */
export interface ContinueInWorkspaceRequestMessage
	extends WireCustomMessage<ContinueInWorkspaceRequestDetails> {
	customType: typeof CONTINUE_IN_WORKSPACE_REQUEST_CUSTOM_TYPE;
	display: true;
	details: ContinueInWorkspaceRequestDetails;
}

export function isContinueInWorkspaceRequestMessage(
	message: unknown,
): message is ContinueInWorkspaceRequestMessage {
	if (!message || typeof message !== "object") return false;
	const m = message as { role?: unknown; customType?: unknown; details?: unknown };
	if (m.role !== "custom" || m.customType !== CONTINUE_IN_WORKSPACE_REQUEST_CUSTOM_TYPE)
		return false;
	const d = m.details as Partial<ContinueInWorkspaceRequestDetails> | undefined;
	return (
		typeof d?.operationId === "string" &&
		typeof d.projectId === "string" &&
		typeof d.projectName === "string"
	);
}

export const CHAT_HANDOFF_CUSTOM_TYPE = "chat-handoff";

export interface ChatHandoffDetails {
	operationId: string;
	sourceWorkspaceId: string;
	sourceSessionId: string;
	sourceTitle?: string;
	summary: string;
}

/** The new workspace chat's first message: the summary plus a link back to the chat it continues. */
export interface ChatHandoffMessage extends WireCustomMessage<ChatHandoffDetails> {
	customType: typeof CHAT_HANDOFF_CUSTOM_TYPE;
	display: true;
	details: ChatHandoffDetails;
}

export function isChatHandoffMessage(message: unknown): message is ChatHandoffMessage {
	if (!message || typeof message !== "object") return false;
	const m = message as { role?: unknown; customType?: unknown; details?: unknown };
	if (m.role !== "custom" || m.customType !== CHAT_HANDOFF_CUSTOM_TYPE) return false;
	const d = m.details as Partial<ChatHandoffDetails> | undefined;
	return (
		typeof d?.operationId === "string" &&
		typeof d.sourceWorkspaceId === "string" &&
		typeof d.sourceSessionId === "string" &&
		typeof d.summary === "string"
	);
}

export const CHAT_HANDOFF_SUMMARY_MAX_LENGTH = 4000;

export interface WorkspaceSettleObservations {
	observedUnread: Record<string, string>;
	observedQuestions: NonNullable<Workspace["settledQuestions"]>;
}

export interface WorkspaceRemoved {
	projectId: string;
	id: string;
}

export type WorkspaceCreationState = "running" | "interrupted" | "failed";
export type WorkspaceCreationPhase = "preparing" | "checking-out";

export type WorkspaceAcpKickoff = AcpModelSelection;

export interface WorkspaceKickoff {
	text: string;
	images?: ImageContent[];
	model?: WireModel;
	thinkingLevel?: ThinkingLevel;
	extraParams?: ModelExtraParamValues;
	acp?: WorkspaceAcpKickoff;
}

export interface WorkspaceCreation {
	id: string;
	projectId: string;
	name: string;
	branch: string;
	baseBranch: string;
	state: WorkspaceCreationState;
	phase: WorkspaceCreationPhase;
	progress?: { done: number; total: number };
	failure?: { message: string; code?: string; cleanedUp?: true };
	kickoff?: { text: string; imageCount: number };
	startedAt: number;
}

export interface WorkspaceCreationRemoved {
	id: string;
	projectId: string;
	workspace?: Workspace;
	sessionId?: string;
	acpSessionId?: string;
	kickoffError?: string;
}

export type SessionCreatedPayload = SessionSummary;

export interface SessionDeletedPayload {
	workspaceId: string;
	sessionId: string;
}

export const WS_METHODS = {
	projectOpen: "project.open",
	projectList: "project.list",
	projectClose: "project.close",
	projectRename: "project.rename",
	projectMove: "project.move",
	projectInspect: "project.inspect",
	projectInit: "project.init",
	projectCreate: "project.create",
	projectCloneDestination: "project.cloneDestination",
	projectClone: "project.clone",
	projectCancelClone: "project.cancelClone",
	projectHasSpecs: "project.hasSpecs",
	projectSetTrust: "project.setTrust",
	projectAcknowledgeSkills: "project.acknowledgeSkills",
	projectSetSkillEnabled: "project.setSkillEnabled",
	projectAliasSkills: "project.aliasSkills",
	projectTrustSummary: "project.trustSummary",
	projectSetGroupEnabled: "project.setGroupEnabled",
	projectSkills: "project.skills",
	workspaceCreate: "workspace.create",
	workspaceStartCreate: "workspace.startCreate",
	workspaceListCreations: "workspace.listCreations",
	workspaceRetryCreation: "workspace.retryCreation",
	workspaceDismissCreation: "workspace.dismissCreation",
	workspaceRename: "workspace.rename",
	workspaceListExisting: "workspace.listExisting",
	workspaceOpenExisting: "workspace.openExisting",
	workspaceResolvePath: "workspace.resolvePath",
	workspaceList: "workspace.list",
	workspaceOpenReview: "workspace.openReview",
	workspaceBranchStatus: "workspace.branchStatus",
	workspacePush: "workspace.push",
	workspaceDeleteRemoteBranch: "workspace.deleteRemoteBranch",
	workspaceRemove: "workspace.remove",
	workspaceDiffStats: "workspace.diffStats",
	workspaceSetSkillOverride: "workspace.setSkillOverride",
	workspaceSetSubagentsOverride: "workspace.setSubagentsOverride",
	workspaceSetSubagentMaxConcurrent: "workspace.setSubagentMaxConcurrent",
	workspaceSetDiffBase: "workspace.setDiffBase",
	chatCreate: "chat.create",
	chatDelete: "chat.delete",
	chatInspect: "chat.inspect",
	chatContinue: "chat.continue",
	chatContinuationStatus: "chat.continuationStatus",
	workspaceSettle: "workspace.settle",
	workspaceUnsettle: "workspace.unsettle",
	workspaceRemovalCheck: "workspace.removalCheck",
	workspaceRemoveSettled: "workspace.removeSettled",
	workspaceMarkUnread: "workspace.markUnread",
	workspaceMarkRead: "workspace.markRead",
	workspaceWatchReady: "workspace.watchReady",
	workspaceOpenIn: "workspace.openIn",
	workspaceReveal: "workspace.reveal",
	editorList: "editor.list",
	gitListBranches: "git.listBranches",
	gitPrefetch: "git.prefetch",
	githubAuthStatus: "github.authStatus",
	githubRefresh: "github.refresh",
	prPreview: "pr.preview",
	prOpen: "pr.open",
	prGenerate: "pr.generate",
	prReady: "pr.ready",
	prMerge: "pr.merge",
	prReopen: "pr.reopen",
	prList: "pr.list",
	prGet: "pr.get",
	prSizes: "pr.sizes",
	prAuthors: "pr.authors",
	fsReadDir: "fs.readDir",
	fsReadFile: "fs.readFile",
	fsWriteFile: "fs.writeFile",
	editorComplete: "editor.complete",
	editorDiagnostics: "editor.diagnostics",
	lspList: "lsp.list",
	lspInstall: "lsp.install",
	lspUninstall: "lsp.uninstall",
	codeIndexStatus: "codeIndex.status",
	codeIndexUsage: "codeIndex.usage",
	codeIndexReindex: "codeIndex.reindex",
	codeIndexClear: "codeIndex.clear",
	ideSymbols: "ide.symbols",
	ideUsages: "ide.usages",
	ideDefinition: "ide.definition",
	ideReferences: "ide.references",
	ideImplementations: "ide.implementations",
	ideHover: "ide.hover",
	ideLinks: "ide.links",
	gitBlame: "git.blame",
	gitFileHistory: "git.fileHistory",
	gitCommitChecks: "git.commitChecks",
	fsCreateFile: "fs.createFile",
	fsCreateDir: "fs.createDir",
	fsCopy: "fs.copy",
	fsDelete: "fs.delete",
	fsRename: "fs.rename",
	fsMove: "fs.move",
	fsReveal: "fs.reveal",
	fsOpenExternally: "fs.openExternally",
	fsExportPdf: "fs.exportPdf",
	artifactsList: "artifacts.list",
	artifactsRestore: "artifacts.restore",
	artifactsDiscard: "artifacts.discard",
	specGraph: "spec.graph",
	todoList: "todo.list",
	todoAdd: "todo.add",
	todoUpdate: "todo.update",
	todoRemove: "todo.remove",
	todoReview: "todo.review",
	todoRequestFix: "todo.requestFix",
	todoStartReview: "todo.startReview",
	todoReviewAll: "todo.reviewAll",
	todoGenerateSummary: "todo.generateSummary",
	gitStatus: "git.status",
	gitDiffFile: "git.diffFile",
	gitListCommits: "git.listCommits",
	workspaceTurns: "workspace.turns",
	changeRevert: "change.revert",
	changeUndo: "change.undo",
	terminalReserve: "terminal.reserve",
	terminalAttach: "terminal.attach",
	terminalList: "terminal.list",
	terminalWrite: "terminal.write",
	terminalResize: "terminal.resize",
	terminalClose: "terminal.close",
	terminalResolvePaths: "terminal.resolvePaths",
	sandboxTerminalStatus: "sandbox.terminal.status",
	sandboxTerminalOpen: "sandbox.terminal.open",
	sandboxTerminalWrite: "sandbox.terminal.write",
	sandboxTerminalResize: "sandbox.terminal.resize",
	sandboxTerminalClose: "sandbox.terminal.close",
	dialogSelectDirectory: "dialog.selectDirectory",
	skillList: "skill.list",
	skillsState: "skills.state",
	extensionList: "extension.list",
	extensionQuery: "extension.query",
	packagesList: "packages.list",
	packagesInstall: "packages.install",
	packagesRemove: "packages.remove",
	packagesUpdate: "packages.update",
	packagesCheckUpdates: "packages.checkUpdates",
	packagesSetResourceEnabled: "packages.setResourceEnabled",
	packagesReveal: "packages.reveal",
	extensionsRemove: "extensions.remove",
	extensionsUpdate: "extensions.update",
	extensionsCheckUpdates: "extensions.checkUpdates",
	extensionsBrowse: "extensions.browse",
	localesList: "locales.list",
	localesReveal: "locales.reveal",
	themesList: "themes.list",
	themesReveal: "themes.reveal",
	fontsList: "fonts.list",
	attachmentsCopyLocal: "attachments.copyLocal",
	fontsInstalled: "fonts.installed",
	fontsReveal: "fonts.reveal",
	speechInstall: "speech.install",
	speechCancelInstall: "speech.cancelInstall",
	speechRemove: "speech.remove",
	speechCleanTranscript: "speech.cleanTranscript",
	ttsStatus: "tts.status",
	ttsSynthesize: "tts.synthesize",
	ttsSynthesizeLocal: "tts.synthesizeLocal",
	ttsCancelSynthesis: "tts.cancelSynthesis",
	ttsPrepareTables: "tts.prepareTables",
	ttsDownloadModel: "tts.downloadModel",
	ttsCancelDownload: "tts.cancelDownload",
	ttsSetHfToken: "tts.setHfToken",
	ttsSetConfig: "tts.setConfig",
	ttsDictList: "tts.dictList",
	ttsDictUpsert: "tts.dictUpsert",
	ttsDictDelete: "tts.dictDelete",
	ttsDictClear: "tts.dictClear",
	ttsRemoveModel: "tts.removeModel",
	sessionCreate: "session.create",
	sessionPrompt: "session.prompt",
	sessionSteer: "session.steer",
	sessionFollowUp: "session.followUp",
	sessionClearQueue: "session.clearQueue",
	sessionRemoveQueued: "session.removeQueued",
	sessionAbort: "session.abort",
	sessionDispose: "session.dispose",
	sessionDelete: "session.delete",
	sessionRename: "session.rename",
	sessionSetModel: "session.setModel",
	sessionDisableServerFallback: "session.disableServerFallback",
	sessionSetThinkingLevel: "session.setThinkingLevel",
	sessionSetExtraParams: "session.setExtraParams",
	sessionCompact: "session.compact",
	sessionGetStats: "session.getStats",
	sessionGetContextBreakdown: "session.getContextBreakdown",
	sessionGetCommands: "session.getCommands",
	sessionReloadResources: "session.reloadResources",
	sessionExtUiReply: "session.extUiReply",
	sessionRespondToTool: "session.respondToTool",
	sessionAnswerQuestion: "session.answerQuestion",
	sessionList: "session.list",
	sessionStateList: "session.stateList",
	sessionAcknowledgeCompletion: "session.acknowledgeCompletion",
	sessionNudge: "session.nudge",
	sessionActivityList: "session.activityList",
	sessionGetMessages: "session.getMessages",
	subagentList: "subagent.list",
	subagentSetEnabled: "subagent.setEnabled",
	subagentGetTranscript: "subagent.getTranscript",
	sessionResources: "session.resources",
	sessionResourceHistory: "session.resourceHistory",
	backgroundCommandOutput: "backgroundCommand.output",
	backgroundCommandStop: "backgroundCommand.stop",
	subagentStop: "subagent.stop",
	subagentStopAll: "subagent.stopAll",
	modelList: "model.list",
	modelRefresh: "model.refresh",
	modelDefault: "model.default",
	modelContextSettings: "model.contextSettings",
	modelSetContextWindow: "model.setContextWindow",
	cacheWarmingGet: "cacheWarming.get",
	cacheWarmingSet: "cacheWarming.set",
	customEndpointsList: "customEndpoints.list",
	customEndpointsProbe: "customEndpoints.probe",
	customEndpointsSave: "customEndpoints.save",
	customEndpointsRemove: "customEndpoints.remove",
	modelClampThinking: "model.clampThinking",
	providerStatus: "provider.status",
	providerModelsList: "provider.models.list",
	providerModelsSave: "provider.models.save",
	providerConfigGet: "provider.config.get",
	providerConfigSave: "provider.config.save",
	providerConfigOpen: "provider.config.open",
	providerDetect: "provider.detect",
	providerLoginStart: "provider.loginStart",
	providerLoginReply: "provider.loginReply",
	providerLoginCancel: "provider.loginCancel",
	providerLogout: "provider.logout",
	providerDisableWarning: "provider.disableWarning",
	providerJbcentralConnect: "provider.jbcentralConnect",
	providerJbcentralDisconnect: "provider.jbcentralDisconnect",
	providerJbcentralStartProxy: "provider.jbcentralStartProxy",
	providerJbcentralLogin: "provider.jbcentralLogin",
	providerJbcentralUpdate: "provider.jbcentralUpdate",
	providerJbcentralQuota: "provider.jbcentralQuota",
	providerAntigravityStatus: "provider.antigravityStatus",
	providerAntigravityInstall: "provider.antigravityInstall",
	providerAntigravityUninstall: "provider.antigravityUninstall",
	providerAntigravityRefresh: "provider.antigravityRefresh",
	providerAntigravityLogin: "provider.antigravityLogin",
	providerAntigravityLogout: "provider.antigravityLogout",
	providerOpencodeStatus: "provider.opencodeStatus",
	providerOpencodeInstall: "provider.opencodeInstall",
	providerOpencodeUninstall: "provider.opencodeUninstall",
	providerOpencodeRefresh: "provider.opencodeRefresh",
	hostUpdate: "host.update",
	settingsUpdate: "settings.update",
	environmentGet: "environment.get",
	environmentUpdate: "environment.update",
	feedbackRespond: "feedback.respond",
	feedbackSurvey: "feedback.survey",
	feedbackSurveySubmit: "feedback.survey.submit",
	clientReportError: "client.reportError",
	historySearch: "history.search",
	historyRepeat: "history.repeat",
	repeatHintReport: "repeatHint.report",
	authoringTargets: "authoring.targets",
	skillCreate: "skill.create",
	ruleAppend: "rule.append",
	searchQuery: "search.query",
	searchPreview: "search.preview",
	searchText: "search.text",
	reviewGet: "review.get",
	reviewCommentAdd: "review.commentAdd",
	reviewCommentUpdate: "review.commentUpdate",
	reviewCommentDelete: "review.commentDelete",
	reviewFileDone: "review.fileDone",
	reviewSendComment: "review.sendComment",
	reviewSendBatch: "review.sendBatch",
	reviewClose: "review.close",
	templateList: "template.list",
	templateGet: "template.get",
	templateSave: "template.save",
	templateDelete: "template.delete",
	mcpList: "mcp.list",
	mcpAdd: "mcp.add",
	mcpUpdate: "mcp.update",
	mcpRemove: "mcp.remove",
	mcpSetProjectOverride: "mcp.setProjectOverride",
	mcpSetSessionOverride: "mcp.setSessionOverride",
	mcpApprove: "mcp.approve",
	mcpRevokeToolGrant: "mcp.revokeToolGrant",
	mcpShareWithRepo: "mcp.shareWithRepo",
	mcpSetUserServer: "mcp.setUserServer",
	mcpLogin: "mcp.login",
	mcpLogout: "mcp.logout",
	mcpTestConnection: "mcp.testConnection",
	mcpReconnect: "mcp.reconnect",
	mcpReadOutput: "mcp.readOutput",
	mcpReadLog: "mcp.readLog",
	acpClientCheck: "acp.client.check",
	acpClientModels: "acp.client.models",
	acpClientAuthenticate: "acp.client.authenticate",
	acpClientAuthenticateCancel: "acp.client.authenticate.cancel",
	acpClientLogout: "acp.client.logout",
	acpAuthTerminalStart: "acp.client.authTerminal.start",
	acpAuthTerminalCancelStart: "acp.client.authTerminal.cancelStart",
	acpAuthTerminalWrite: "acp.client.authTerminal.write",
	acpAuthTerminalResize: "acp.client.authTerminal.resize",
	acpAuthTerminalStop: "acp.client.authTerminal.stop",
	acpStoreList: "acp.store.list",
	acpStoreInstall: "acp.store.install",
	acpStoreUninstall: "acp.store.uninstall",
	acpStoreInstallClaudeCli: "acp.store.installClaudeCli",
	acpClaudeAuthTerminalStart: "acp.claude.authTerminal.start",
	androidAvdsList: "android.avds.list",
	androidEmulatorStatus: "android.emulator.status",
	androidEmulatorStart: "android.emulator.start",
	androidEmulatorStop: "android.emulator.stop",
	androidEmulatorDetails: "android.emulator.details",
	androidEmulatorScreen: "android.emulator.screen",
	androidEmulatorTap: "android.emulator.tap",
	androidEmulatorType: "android.emulator.type",
	androidEmulatorSwipe: "android.emulator.swipe",
	androidEmulatorInstallApk: "android.emulator.installApk",
	androidEmulatorLogs: "android.emulator.logs",
	androidEmulatorRecordStart: "android.emulator.record.start",
	androidEmulatorRecordStop: "android.emulator.record.stop",
	androidEmulatorKeyevent: "android.emulator.keyevent",
	androidEmulatorStreamStart: "android.emulator.stream.start",
	androidEmulatorStreamStop: "android.emulator.stream.stop",
	androidEmulatorPerformanceSet: "android.emulator.performance.set",
	androidEmulatorLogcatStart: "android.emulator.logcat.start",
	androidEmulatorLogcatStop: "android.emulator.logcat.stop",
	androidEmulatorLogcatClear: "android.emulator.logcat.clear",
	androidEmulatorReverse: "android.emulator.reverse",
	androidEmulatorTtlSet: "android.emulator.ttl.set",
	androidEmulatorPrefsGet: "android.emulator.prefs.get",
	androidEmulatorPrefsSet: "android.emulator.prefs.set",
	browserState: "browser.state",
	browserPrefsGet: "browser.prefs.get",
	browserPrefsSet: "browser.prefs.set",
	browserNavigate: "browser.navigate",
	browserOpenTab: "browser.openTab",
	browserCloseTab: "browser.closeTab",
	browserSelectTab: "browser.selectTab",
	browserPorts: "browser.ports",
	browserSnapshot: "browser.snapshot",
	browserEngineStatus: "browser.engine.status",
	browserStreamStart: "browser.stream.start",
	browserStreamStop: "browser.stream.stop",
	browserResize: "browser.resize",
	browserBack: "browser.back",
	browserForward: "browser.forward",
	browserReload: "browser.reload",
	browserPointer: "browser.pointer",
	browserWheel: "browser.wheel",
	browserKey: "browser.key",
	browserText: "browser.text",
	browserDialogReply: "browser.dialog.reply",
	browserScreenshot: "browser.screenshot",
	browserEvaluate: "browser.evaluate",
	browserElements: "browser.elements",
	browserConsoleLogs: "browser.console.logs",
	browserConsoleClear: "browser.console.clear",
	browserNetworkLogs: "browser.network.logs",
	browserNetworkClear: "browser.network.clear",
	browserStorage: "browser.storage",
	browserHighlight: "browser.highlight",
	captureSave: "capture.save",
	captureDelete: "capture.delete",
	httpRequestSend: "http.request.send",
	httpRequestHistory: "http.request.history",
	httpRequestHistoryDetail: "http.request.historyDetail",
	httpRequestHistoryClear: "http.request.historyClear",
	httpRequestSavedList: "http.request.saved.list",
	httpRequestSavedSave: "http.request.saved.save",
	httpRequestSavedDelete: "http.request.saved.delete",
	sshHostList: "ssh.host.list",
	sshHostSave: "ssh.host.save",
	sshHostDelete: "ssh.host.delete",
	sshHostTest: "ssh.host.test",
	sshExec: "ssh.exec",
	sshTunnelStatus: "ssh.tunnel.status",
	sshTunnelStart: "ssh.tunnel.start",
	sshTunnelStop: "ssh.tunnel.stop",
	sshAudit: "ssh.audit",
	sshAuditClear: "ssh.audit.clear",
	dbConnectionList: "db.connection.list",
	dbConnectionSave: "db.connection.save",
	dbConnectionDelete: "db.connection.delete",
	dbConnectionTest: "db.connection.test",
	dbConnectionConnect: "db.connection.connect",
	dbConnectionDisconnect: "db.connection.disconnect",
	dbConnectionDisconnectAll: "db.connection.disconnectAll",
	dbSchemaInspect: "db.schema.inspect",
	dbQueryRun: "db.query.run",
	dbQueryExplain: "db.query.explain",
	dbHistoryList: "db.history.list",
	dbHistoryClear: "db.history.clear",
	dbSavedList: "db.saved.list",
	dbSavedSave: "db.saved.save",
	dbSavedDelete: "db.saved.delete",
	dbAiGenerateSql: "db.ai.generateSql",
	dbSchemaDiff: "db.schema.diff",
	dbConfigDetect: "db.config.detect",
	dbTableSample: "db.table.sample",
	studioReportList: "studio.report.list",
	studioReportGet: "studio.report.get",
	studioReportCreate: "studio.report.create",
	studioReportUpdate: "studio.report.update",
	studioReportDelete: "studio.report.delete",
	studioReportExportPdf: "studio.report.exportPdf",
	studioPresentationList: "studio.presentation.list",
	studioPresentationGet: "studio.presentation.get",
	studioPresentationCreate: "studio.presentation.create",
	studioPresentationUpdate: "studio.presentation.update",
	studioPresentationDelete: "studio.presentation.delete",
	studioPresentationAddSlide: "studio.presentation.addSlide",
	studioPresentationUpdateSlide: "studio.presentation.updateSlide",
	studioPresentationDeleteSlide: "studio.presentation.deleteSlide",
	studioPresentationReorderSlides: "studio.presentation.reorderSlides",
	studioPresentationExportPptx: "studio.presentation.exportPptx",
	studioPresentationExportPdf: "studio.presentation.exportPdf",
	studioMediaList: "studio.media.list",
	studioMediaSave: "studio.media.save",
	studioMediaAnnotate: "studio.media.annotate",
	studioMediaCaptureHttp: "studio.media.captureHttp",
	studioMediaDelete: "studio.media.delete",
	systemResources: "system.resources",
	systemResourcesCheckpoint: "system.resources.checkpoint",
	systemResourcesCheckpoints: "system.resources.checkpoints",
	systemResourcesAnalyze: "system.resources.analyze",
	systemProcessKill: "system.process.kill",
	sandboxStatus: "sandbox.status",
	sandboxEngineInstall: "sandbox.engine.install",
	sandboxEngineStart: "sandbox.engine.start",
	sandboxSettingsUpdate: "sandbox.settings.update",
	sandboxStart: "sandbox.start",
	sandboxStop: "sandbox.stop",
	sandboxRemove: "sandbox.remove",
	sandboxPrune: "sandbox.prune",
	sandboxUsage: "sandbox.usage",
	sandboxDenials: "sandbox.denials",
	sandboxLinksList: "sandbox.links.list",
	sandboxLinksCreate: "sandbox.links.create",
	sandboxLinksRemove: "sandbox.links.remove",
	gitControlBranches: "git.control.branches",
	gitControlStatus: "git.control.status",
	gitControlLog: "git.control.log",
	gitControlDiff: "git.control.diff",
	gitControlStage: "git.control.stage",
	gitControlUnstage: "git.control.unstage",
	gitControlCommit: "git.control.commit",
	gitControlSuggestCommitMessage: "git.control.suggestCommitMessage",
	gitControlFetch: "git.control.fetch",
	gitControlPull: "git.control.pull",
	gitControlPush: "git.control.push",
	gitControlCreateBranch: "git.control.createBranch",
	gitControlSwitchBranch: "git.control.switchBranch",
	gitControlShowCommit: "git.control.showCommit",
	gitControlMerge: "git.control.merge",
	gitControlAbort: "git.control.abort",
	gitControlRevert: "git.control.revert",
	gitControlCherryPick: "git.control.cherryPick",
	gitControlDiscard: "git.control.discard",
	gitControlDeleteBranch: "git.control.deleteBranch",
	gitControlRenameBranch: "git.control.renameBranch",
	gitControlRemoveWorktree: "git.control.removeWorktree",
	gitControlResetSoft: "git.control.resetSoft",
	gitControlStashList: "git.control.stashList",
	gitControlStashPush: "git.control.stashPush",
	gitControlStashPop: "git.control.stashPop",
	gitControlStashDrop: "git.control.stashDrop",
	gitControlGetChangelists: "git.control.getChangelists",
	gitControlSetChangelists: "git.control.setChangelists",
	acpSessionList: "acp.session.list",
	acpSessionGet: "acp.session.get",
	acpSessionCreate: "acp.session.create",
	acpSessionResume: "acp.session.resume",
	acpSessionPrompt: "acp.session.prompt",
	acpSessionCancel: "acp.session.cancel",
	acpSessionDelete: "acp.session.delete",
	acpPermissionReply: "acp.permission.reply",
	acpInteractionReply: "acp.interaction.reply",
	acpSessionSetMode: "acp.session.setMode",
	acpSessionSetConfigOption: "acp.session.setConfigOption",
	debugConfigsList: "debug.configs.list",
	debugConfigsSave: "debug.configs.save",
	debugResolveAuto: "debug.resolveAuto",
	debugBreakpointsList: "debug.breakpoints.list",
	debugBreakpointsSet: "debug.breakpoints.set",
	debugRun: "debug.run",
	debugStart: "debug.start",
	debugStop: "debug.stop",
	debugRestart: "debug.restart",
	debugContinue: "debug.continue",
	debugPause: "debug.pause",
	debugStepOver: "debug.stepOver",
	debugStepInto: "debug.stepInto",
	debugStepOut: "debug.stepOut",
	debugStackTrace: "debug.stackTrace",
	debugScopes: "debug.scopes",
	debugVariables: "debug.variables",
	debugEvaluate: "debug.evaluate",
	fileExecutablesState: "file.executables.state",
	fileExecutablesRuleCreate: "file.executables.rule.create",
	fileExecutablesRuleUpdate: "file.executables.rule.update",
	fileExecutablesRuleDelete: "file.executables.rule.delete",
	fileExecutablesDetect: "file.executables.detect",
	fileExecutablesMatch: "file.executables.match",
	fileExecutablesRun: "file.executables.run",
	fileExecutablesStop: "file.executables.stop",
	runsList: "runs.list",
	runsGet: "runs.get",
	runsSave: "runs.save",
	runsUpdateEnv: "runs.updateEnv",
	runsDelete: "runs.delete",
	runsExecute: "runs.execute",
	runsStop: "runs.stop",
	runsHistory: "runs.history",
	runsGenerate: "runs.generate",
	runsDraftGet: "runs.draft.get",
	runsDraftDiscard: "runs.draft.discard",
	fileExecutablesClearOutput: "file.executables.output.clear",
	fileExecutablesAnalyze: "file.executables.analyze",
	fileExecutablesAnalyzeStart: "file.executables.analyze.start",
	fileExecutablesAnalyzeCancel: "file.executables.analyze.cancel",
} as const;

export const WS_CHANNELS = {
	serverWelcome: "server.welcome",
	projectUpdated: "project.updated",
	debugEvent: "debug.event",
	fileExecutablesEvent: "file.executables.event",
	browserChanged: "browser.changed",
	browserFrame: "browser.frame",
	browserConsole: "browser.console",
	browserNetwork: "browser.network",
	browserDialog: "browser.dialog",
	androidFrame: "android.frame",
	androidLog: "android.log",
	androidStatus: "android.status",
	toolReveal: "tool.reveal",
	runsOutput: "runs.output",
	runsState: "runs.state",
	runsGeneration: "runs.generation",
	editorDiagnostics: "editor.diagnostics",
	codeIndexStatus: "codeIndex.status",
	piEvent: "pi.event",
	piExtensionUi: "pi.extensionUi",
	sessionCreated: "session.created",
	sessionDeleted: "session.deleted",
	sessionResourcesChanged: "session.resourcesChanged",
	sessionState: "session.state",
	providerLogin: "provider.login",
	providerChanged: "provider.changed",
	terminalData: "terminal.data",
	terminalExit: "terminal.exit",
	terminalDetached: "terminal.detached",
	terminalTabs: "terminal.tabs",
	sandboxTerminalData: "sandbox.terminal.data",
	sandboxTerminalExit: "sandbox.terminal.exit",
	workspaceCreated: "workspace.created",
	workspaceUpdated: "workspace.updated",
	workspaceRemoved: "workspace.removed",
	workspaceFsChanged: "workspace.fsChanged",
	workspaceArtifactsChanged: "workspace.artifactsChanged",
	workspaceCreationChanged: "workspace.creationChanged",
	workspaceCreationRemoved: "workspace.creationRemoved",
	chatContinuation: "chat.continuation",
	searchTextResults: "search.textResults",
	settingsChanged: "settings.changed",
	hostUpdateAvailable: "host.updateAvailable",
	feedbackInterview: "feedback.interview",
	feedbackGithubStar: "feedback.githubStar",
	reviewChanged: "review.changed",
	reviewFailed: "review.failed",
	turnChanged: "turn.changed",
	mcpStatus: "mcp.status",
	localesChanged: "locales.changed",
	themesChanged: "themes.changed",
	acpEvent: "acp.event",
	acpAuthTerminalData: "acp.authTerminal.data",
	acpAuthTerminalExit: "acp.authTerminal.exit",
	acpAuthEvent: "acp.auth.event",
	packagesChanged: "packages.changed",
	extensionsChanged: "extensions.changed",
	fontsChanged: "fonts.changed",
	speechChanged: "speech.changed",
} as const;

type SameUnion<A extends B, B extends C, C = A> = A;
export type WsChannel = (typeof WS_CHANNELS)[keyof typeof WS_CHANNELS];

export const TOOL_RESPONSE_CUSTOM_TYPE = "tool-response";
const LEGACY_ASK_ANSWERS_CUSTOM_TYPE = "ask-user-answers";

export interface ToolResponseMessage extends WireCustomMessage<ToolResponseDetails> {
	customType: typeof TOOL_RESPONSE_CUSTOM_TYPE;
	details: ToolResponseDetails;
}

export function isToolResponsePending(details: unknown): details is ToolResponsePendingDetails {
	return (
		!!details &&
		typeof details === "object" &&
		(details as ToolResponsePendingDetails).kind === "ack"
	);
}

export function readToolResponseMessage(message: unknown): ToolResponseDetails | null {
	if (!message || typeof message !== "object") return null;
	const m = message as { role?: unknown; customType?: unknown; details?: unknown };
	if (m.role !== "custom" || !m.details || typeof m.details !== "object") return null;
	const details = m.details as { toolCallId?: unknown; response?: unknown; result?: unknown };
	if (typeof details.toolCallId !== "string") return null;
	if (m.customType === TOOL_RESPONSE_CUSTOM_TYPE && "response" in details)
		return { toolCallId: details.toolCallId, response: details.response };
	if (m.customType === LEGACY_ASK_ANSWERS_CUSTOM_TYPE && details.result !== undefined)
		return { toolCallId: details.toolCallId, response: details.result };
	return null;
}

export const SUBAGENT_COMPLETION_CUSTOM_TYPE = "subagent-completion";

export interface SubagentCompletionMessage extends WireCustomMessage<SubagentCompletionDetails> {
	customType: typeof SUBAGENT_COMPLETION_CUSTOM_TYPE;
	details: SubagentCompletionDetails;
}

export function completionDelivery(details: {
	delivery?: unknown;
}): CompletionDelivery | undefined {
	const { delivery } = details;
	return delivery === "wake" || delivery === "run" || delivery === "appended"
		? delivery
		: undefined;
}

export function isSubagentCompletionMessage(
	message: unknown,
): message is SubagentCompletionMessage {
	if (!message || typeof message !== "object") return false;
	const m = message as { role?: unknown; customType?: unknown; details?: unknown };
	if (m.role !== "custom" || m.customType !== SUBAGENT_COMPLETION_CUSTOM_TYPE) return false;
	return isDelegationRunDetails(m.details);
}

export const TODO_REVIEW_FIX_CUSTOM_TYPE = "todo-review-fix";

export interface TodoReviewFixMessage extends WireCustomMessage<ReviewFixDetails> {
	customType: typeof TODO_REVIEW_FIX_CUSTOM_TYPE;
	details: ReviewFixDetails;
}

export function isTodoReviewFixMessage(message: unknown): message is TodoReviewFixMessage {
	if (!message || typeof message !== "object") return false;
	const m = message as { role?: unknown; customType?: unknown; details?: unknown };
	if (m.role !== "custom" || m.customType !== TODO_REVIEW_FIX_CUSTOM_TYPE) return false;
	const details = m.details as Partial<ReviewFixDetails> | undefined;
	return (
		typeof details?.itemId === "string" &&
		typeof details.itemTitle === "string" &&
		Array.isArray(details.comments)
	);
}

export const BACKGROUND_COMMAND_COMPLETION_CUSTOM_TYPE = "background-command-completion";

export interface BackgroundCommandCompletionMessage
	extends WireCustomMessage<BackgroundCommandCompletionDetails> {
	customType: typeof BACKGROUND_COMMAND_COMPLETION_CUSTOM_TYPE;
	display: true;
	details: BackgroundCommandCompletionDetails;
}

export function isBackgroundCommandCompletionMessage(
	message: unknown,
): message is BackgroundCommandCompletionMessage {
	if (!message || typeof message !== "object") return false;
	const m = message as {
		role?: unknown;
		customType?: unknown;
		display?: unknown;
		details?: unknown;
	};
	if (
		m.role !== "custom" ||
		m.customType !== BACKGROUND_COMMAND_COMPLETION_CUSTOM_TYPE ||
		m.display !== true
	)
		return false;
	if (!m.details || typeof m.details !== "object") return false;
	const d = m.details as Partial<BackgroundCommandCompletionDetails>;
	if ([d.id, d.sessionId, d.name].some((field) => typeof field !== "string")) return false;
	if (d.status !== "completed" && d.status !== "error" && d.status !== "stopped") return false;
	if (
		typeof d.startedAt !== "number" ||
		!Number.isFinite(d.startedAt) ||
		typeof d.finishedAt !== "number" ||
		!Number.isFinite(d.finishedAt)
	)
		return false;
	if (
		d.exitCode !== undefined &&
		d.exitCode !== null &&
		(typeof d.exitCode !== "number" || !Number.isFinite(d.exitCode))
	)
		return false;
	if (d.errorMessage !== undefined && typeof d.errorMessage !== "string") return false;
	return !!d.output && typeof d.output.text === "string" && typeof d.output.truncated === "boolean";
}

function plainText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block: unknown) =>
			block &&
			typeof block === "object" &&
			"type" in block &&
			block.type === "text" &&
			"text" in block &&
			typeof block.text === "string"
				? block.text
				: "",
		)
		.join("");
}

export function opensChatRound(message: unknown): boolean {
	if (!message || typeof message !== "object") return false;
	const { role, content } = message as { role?: unknown; content?: unknown };
	if (role === "user") return !isControlMessage(plainText(content));
	if (isBackgroundCommandCompletionMessage(message) || isSubagentCompletionMessage(message))
		return completionDelivery(message.details) !== "run";
	return (
		isTodoReviewFixMessage(message) ||
		isContinueInWorkspaceRequestMessage(message) ||
		isChatHandoffMessage(message)
	);
}

export function customMessageText(content: WireCustomMessage["content"]): string {
	if (typeof content === "string") return content;
	return content
		.filter((c): c is Extract<typeof c, { type: "text" }> => c.type === "text")
		.map((c) => c.text)
		.join("");
}

export type ClientErrorKind = "render" | "window" | "rejection";

export interface ClientErrorReport {
	kind: ClientErrorKind;
	type: string;
	stack?: string;
	boundary?: string;
	chunkIds?: Record<string, string>;
}

export interface Ack {
	ok: true;
}

export interface CodeIndexStatus {
	workspaceRoot: string;
	phase: "idle" | "indexing-project" | "indexing-deps" | "ready" | "error";
	filesIndexed: number;
	filesTotal: number;
	typesCount: number;
	membersCount: number;
	depsIndexed: number;
	depsTotal: number;
	sizeBytes: number;
	updatedAt: number;
}

export interface CodeIndexProjectUsage {
	key: string;
	workspaceRoot: string;
	sizeBytes: number;
	filesCount: number;
	typesCount: number;
	membersCount: number;
	depsCount: number;
	updatedAt: number;
}

export interface CodeIndexLibraryUsage {
	key: string;
	ecosystem: string;
	packageName: string;
	version: string;
	sizeBytes: number;
	typesCount: number;
	membersCount: number;
	referencedBy: number;
	updatedAt: number;
}

export interface CodeIndexUsageSnapshot {
	rootDir: string;
	totalBytes: number;
	projectsBytes: number;
	librariesBytes: number;
	orphanLibrariesCount: number;
	orphanLibrariesBytes: number;
	projects: CodeIndexProjectUsage[];
	libraries: CodeIndexLibraryUsage[];
}

export interface ReviewSendResult {
	sessionId: string;
	model: WireModel | null;
	thinkingLevel: ThinkingLevel;
	reused: boolean;
}

export interface WorkspaceWatchReadyResult {
	startupNudge: boolean;
}

export interface ModelDefault {
	model: WireModel | null;
	thinkingLevel: ThinkingLevel;
}

export interface ModelContextWindowLimits {
	readonly min: number;
	readonly max: number;
}

export const MODEL_CONTEXT_WINDOW_LIMITS = { min: 272_000, max: 1_000_000 } as const;
export const CUSTOM_MODEL_CONTEXT_WINDOW_LIMITS = { min: 1_024, max: 10_000_000 } as const;

export function isModelContextWindow(
	value: unknown,
	limits: ModelContextWindowLimits = MODEL_CONTEXT_WINDOW_LIMITS,
): value is number {
	return (
		typeof value === "number" &&
		Number.isSafeInteger(value) &&
		value >= limits.min &&
		value <= limits.max
	);
}

export type ModelContextTarget = "available" | Pick<WireModel, "provider" | "id">;

export interface ModelContextSetting
	extends Pick<WireModel, "provider" | "id" | "name" | "contextWindow"> {
	override: number | null;
}

/** Pi's `cacheWarming` setting: `off`, `streaming` (only while a run is active) or `idle` (also between runs). */
export const CACHE_WARMING_MODES = ["off", "streaming", "idle"] as const;
export type CacheWarmingMode = (typeof CACHE_WARMING_MODES)[number];

/** ThinkRail's mode while pi's `settings.json` names none. */
export const DEFAULT_CACHE_WARMING_MODE: CacheWarmingMode = "streaming";

export function isCacheWarmingMode(value: unknown): value is CacheWarmingMode {
	return typeof value === "string" && (CACHE_WARMING_MODES as readonly string[]).includes(value);
}

/** The effective mode and whether pi's `settings.json` names it (`user`) or ThinkRail's default applies. */
export interface CacheWarmingSetting {
	mode: CacheWarmingMode;
	source: "user" | "default";
}

/** Provider ids the custom-endpoint form owns in pi's `models.json`; every other provider is left alone. */
export const CUSTOM_ENDPOINT_ID_PREFIX = "custom-";

export function isCustomEndpointId(id: string): boolean {
	return id.startsWith(CUSTOM_ENDPOINT_ID_PREFIX);
}

export type CustomEndpointApi = "openai-completions" | "openai-responses";

/** What the server reported about a model; `null` means it did not say, so pi's default applies. */
export interface CustomEndpointModel {
	id: string;
	contextWindow: number | null;
	maxTokens: number | null;
	reasoning: boolean | null;
	vision: boolean | null;
	/** Whether the server says the model takes tool calls; never saved, so a listed endpoint reports null. */
	tools: boolean | null;
	/** The chat template turns thinking on and off through `enable_thinking` (llama.cpp reports it). */
	chatTemplateThinking: boolean | null;
}

/** An OpenAI-compatible `custom-*` provider in pi's `models.json`. The key itself never crosses the wire. */
export interface CustomEndpoint {
	id: string;
	name: string;
	baseUrl: string;
	/** Absent on hosts before v133, which only manage Chat Completions. */
	api?: CustomEndpointApi;
	hasApiKey: boolean;
	models: CustomEndpointModel[];
}

export interface CustomEndpointProbeRequest {
	baseUrl: string;
	/** Omitted together with `endpointId` to reuse that endpoint's saved key for its unchanged address. */
	apiKey?: string;
	endpointId?: string;
}

export type CustomEndpointProbeFailure =
	"invalid-url" | "unauthorized" | "timeout" | "unreachable" | "not-openai" | "no-models";

export type CustomEndpointProbe =
	| { ok: true; baseUrl: string; models: CustomEndpointModel[] }
	| { ok: false; reason: CustomEndpointProbeFailure; status?: number };

export interface CustomEndpointDraft {
	/** Present to replace an existing endpoint; absent to add a new one. */
	id?: string;
	name: string;
	baseUrl: string;
	/** Omitted to keep the saved API, or use Chat Completions for a new server. */
	api?: CustomEndpointApi;
	/** Omitted to keep the saved key; an empty string removes it. */
	apiKey?: string;
	models: CustomEndpointModel[];
}

export function modelContextWindowLimits(provider: string): ModelContextWindowLimits {
	return isCustomEndpointId(provider)
		? CUSTOM_MODEL_CONTEXT_WINDOW_LIMITS
		: MODEL_CONTEXT_WINDOW_LIMITS;
}

export function isSharedModelContextTarget(
	setting: Pick<ModelContextSetting, "provider" | "override">,
): boolean {
	return (
		!isCustomEndpointId(setting.provider) &&
		(setting.override === null || isModelContextWindow(setting.override))
	);
}

/**
 * The entry a rewrite or removal was rendered from: its scope and the `McpServerSummary.fingerprint` the
 * client rendered it with. The host refuses the write when the entry on disk no longer has it.
 */
export interface McpRenderedTarget {
	scope: McpServerScope;
	expectedFingerprint: string;
}

/**
 * Whose configuration a request edits: a workspace's (its `.pi/mcp.json` at project scope, the global
 * `mcp.json` at user scope), or with no workspace the global file alone.
 */
export type McpScopeTarget =
	{ workspaceId: string; scope: McpServerScope } | { workspaceId?: never; scope: "user" };

export interface WsMethodMap {
	"project.open": { params: { path: string }; result: Project };
	"project.list": { params: Record<string, never>; result: Project[] };
	"project.close": { params: { id: string }; result: Ack };
	"project.rename": { params: { id: string; name: string }; result: Project };
	"project.move": {
		params: { id: string; targetId: string; placement: "before" | "after" };
		result: Project;
	};
	"project.inspect": { params: { path: string }; result: ProjectPathStatus };
	"project.init": { params: { path: string }; result: Project };
	"project.create": {
		params: { parentPath: string; name: string; displayName?: string };
		result: Project;
	};
	"project.cloneDestination": {
		params: { parentPath: string; name: string };
		result: { path: string };
	};
	"project.clone": {
		params: { operationId: string; url: string; parentPath: string; name: string; depth?: number };
		result: Project | null;
	};
	"project.cancelClone": { params: { operationId: string }; result: Ack };
	"project.hasSpecs": { params: { projectId: string }; result: { hasSpecs: boolean } };
	"project.setTrust": {
		params: { id: string; trusted: boolean; resources?: boolean };
		result: Project;
	};
	"project.acknowledgeSkills": { params: { id: string; names: string[] }; result: Project };
	"project.setSkillEnabled": {
		params: { id: string; name: string; enabled: boolean };
		result: Project;
	};
	"project.aliasSkills": { params: { projectId: string }; result: string[] };
	"project.trustSummary": { params: { projectId: string }; result: ProjectTrustSummary };
	"project.setGroupEnabled": {
		params: { id: string; group: string; enabled: boolean };
		result: Project;
	};
	"project.skills": { params: { projectId: string }; result: SkillCatalogEntry[] };
	"workspace.create": {
		params: { projectId: string; name?: string; baseRef?: string; sandbox?: SandboxMode };
		result: Workspace;
	};
	"workspace.startCreate": {
		params: {
			projectId: string;
			name?: string;
			baseRef?: string;
			kickoff?: WorkspaceKickoff;
			sandbox?: SandboxMode;
		};
		result: WorkspaceCreation;
	};
	"workspace.listCreations": { params: Record<string, never>; result: WorkspaceCreation[] };
	"workspace.retryCreation": { params: { id: string }; result: WorkspaceCreation };
	"workspace.dismissCreation": {
		params: { id: string };
		result: { kickoff?: WorkspaceKickoff };
	};
	"workspace.rename": { params: { id: string; name: string }; result: Workspace };
	"workspace.listExisting": {
		params: { projectId: string };
		result: ExistingWorktreeCandidate[];
	};
	"workspace.openExisting": {
		params: { projectId: string; path: string };
		result: Workspace;
	};
	"workspace.resolvePath": { params: { path: string }; result: WorkspacePathMatch | null };
	"workspace.list": {
		params: { projectId: string; includeDiffStats?: boolean };
		result: Workspace[];
	};
	"workspace.openReview": {
		params: { workspaceId: string; allowCached?: boolean };
		result: OpenBranchReview | null;
	};
	"workspace.branchStatus": {
		params: { workspaceId: string; allowCached?: boolean; skipFetch?: boolean };
		result: BranchStatus;
	};
	"workspace.push": {
		params: { workspaceId: string; branch: string; confirmBase?: boolean };
		result: { dirtyFiles: number };
	};
	"workspace.deleteRemoteBranch": {
		params: { workspaceId: string; branch: string };
		result: Ack;
	};
	"workspace.remove": { params: { id: string }; result: Ack };
	"chat.create": {
		params: {
			model?: WireModel;
			thinkingLevel?: ThinkingLevel;
			extraParams?: ModelExtraParamValues;
		};
		result: ChatCreateResult;
	};
	"chat.delete": { params: { workspaceId: string }; result: Ack };
	"chat.inspect": { params: { workspaceId: string }; result: ChatInspection };
	"chat.continue": {
		params: {
			workspaceId: string;
			projectId: string;
			baseRef?: string;
			name?: string;
			sessionId?: string;
		};
		result: { operationId: string };
	};
	"chat.continuationStatus": { params: { operationId: string }; result: ChatContinuation };
	"workspace.diffStats": { params: { id: string }; result: DiffStats };
	"workspace.setSkillOverride": {
		params: { id: string; name: string; override: "on" | "off" | null };
		result: Workspace;
	};
	"workspace.setSubagentsOverride": {
		params: { id: string; override: SubagentOverride | null };
		result: Workspace;
	};
	"workspace.setSubagentMaxConcurrent": {
		params: { id: string; value: number | null };
		result: Workspace;
	};
	"workspace.setDiffBase": { params: { id: string; ref: string | null }; result: Workspace };
	"workspace.settle": {
		params: { id: string } & Partial<WorkspaceSettleObservations>;
		result: Workspace;
	};
	"workspace.unsettle": { params: { id: string }; result: Workspace };
	"workspace.removalCheck": { params: { ids: string[] }; result: WorkspaceRemovalCheck[] };
	"workspace.removeSettled": {
		params: { id: string; lastActiveAt?: number };
		result: SettledRemovalResult;
	};
	"workspace.markUnread": { params: { id: string }; result: { record: SessionStateRecord | null } };
	"workspace.markRead": { params: { id: string }; result: { records: SessionStateRecord[] } };
	"workspace.watchReady": {
		params: { workspaceId: string; prewarm?: boolean };
		result: WorkspaceWatchReadyResult;
	};
	"workspace.openIn": { params: { id: string; editor: string }; result: Ack };
	"workspace.reveal": { params: { id: string }; result: Ack };
	"editor.list": { params: Record<string, never>; result: EditorInfo[] };
	"git.listBranches": { params: { projectId: string }; result: BranchList };
	"git.prefetch": { params: { projectId: string; ref: string }; result: { ok: boolean } };
	"github.authStatus": { params: Record<string, never>; result: GithubAuthStatus };
	"github.refresh": { params: Record<string, never>; result: GithubAuthStatus };
	"pr.preview": {
		params: {
			workspaceId: string;
			sessionId?: string;
			title?: string;
			source?: PrBodySource;
			template?: string;
		};
		result: PrPreview;
	};
	"pr.generate": {
		params: { workspaceId: string; sessionId?: string; template?: string };
		result: { body: string | null };
	};
	"pr.ready": {
		params: { workspaceId: string; branch: string; number: number };
		result: Ack;
	};
	"pr.merge": {
		params: {
			workspaceId: string;
			branch: string;
			number: number;
			method: MergeMethod;
			deleteBranch: boolean;
		};
		result: MergePrResult;
	};
	"pr.reopen": {
		params: { workspaceId: string; branch: string; number: number };
		result: Ack;
	};
	"pr.list": {
		params: { projectId: string; filter: PullRequestFilter; query?: string; cursor?: string };
		result: PullRequestPage;
	};
	"pr.get": { params: { projectId: string; number: number }; result: PullRequestSummary | null };
	"pr.authors": {
		params: { projectId: string; cursor?: string };
		result: PullRequestAuthorPage;
	};
	"pr.sizes": {
		params: { projectId: string; numbers: number[] };
		result: PullRequestSizeEntry[];
	};
	"pr.open": {
		params: {
			workspaceId: string;
			sessionId?: string;
			branch?: string;
			title?: string;
			titleEdited?: boolean;
			body?: string;
			draft?: boolean;
			source?: "plan_page";
		};
		result: OpenPrResult;
	};
	"fs.readDir": { params: { workspaceId: string; path: string }; result: FileNode[] };
	"fs.readFile": {
		params: { workspaceId: string; path: string; maxBytes?: number };
		result: { content: string; meta: ResourceMeta };
	};
	"editor.complete": {
		params: {
			workspaceId: string;
			path: string;
			text: string;
			line: number;
			character: number;
			triggerCharacter?: string;
		};
		result: EditorCompletionItem[];
	};
	"editor.diagnostics": {
		params: {
			workspaceId: string;
			path: string;
			text: string;
		};
		result: EditorDiagnostic[];
	};
	"lsp.list": {
		params: Record<string, never>;
		result: LspServerCatalogItem[];
	};
	"lsp.install": {
		params: { id: string };
		result: { ok: boolean; output: string; item: LspServerCatalogItem };
	};
	"lsp.uninstall": {
		params: { id: string };
		result: { ok: boolean; output: string; item: LspServerCatalogItem };
	};
	"codeIndex.status": {
		params: { workspaceId: string };
		result: CodeIndexStatus;
	};
	"codeIndex.usage": {
		params: Record<string, never>;
		result: CodeIndexUsageSnapshot;
	};
	"codeIndex.reindex": {
		params: { workspaceId: string };
		result: { ok: boolean };
	};
	"codeIndex.clear": {
		params: { scope: "project" | "orphans" | "all"; workspaceId?: string; projectKey?: string };
		result: CodeIndexUsageSnapshot;
	};
	"ide.symbols": {
		params: {
			workspaceId: string;
			query: string;
			kind?: "all" | "classes";
			limit?: number;
		};
		result: IdeSymbolItem[];
	};
	"ide.usages": {
		params: {
			workspaceId: string;
			symbol: string;
			mode?: "all" | "definition" | "implementations";
			limit?: number;
		};
		result: IdeReferenceItem[];
	};
	"ide.definition": {
		params: { workspaceId: string; path: string; text: string; line: number; column: number };
		result: IdeLocations;
	};
	"ide.references": {
		params: {
			workspaceId: string;
			path: string;
			text: string;
			line: number;
			column: number;
			includeDeclaration?: boolean;
		};
		result: IdeLocations;
	};
	"ide.implementations": {
		params: { workspaceId: string; path: string; text: string; line: number; column: number };
		result: IdeLocations;
	};
	"ide.hover": {
		params: { workspaceId: string; path: string; text: string; line: number; column: number };
		result: IdeHover | null;
	};
	"ide.links": {
		params: { workspaceId: string; path: string; text: string };
		result: IdeDocumentLink[];
	};
	"git.blame": {
		params: { workspaceId: string; path: string };
		result: GitBlameLine[];
	};
	"git.fileHistory": {
		params: { workspaceId: string; path: string; limit?: number };
		result: GitFileCommit[];
	};
	"git.commitChecks": {
		params: { workspaceId: string; sha: string };
		result: GitCommitChecks | null;
	};
	"fs.writeFile": {
		params: {
			workspaceId: string;
			path: string;
			content: string;
			expectedHash?: string | null;
			force?: boolean;
		};
		result: { path: string; meta: ResourceMeta };
	};
	"fs.createFile": {
		params: { workspaceId: string; path: string; content?: string };
		result: { path: string; meta: ResourceMeta };
	};
	"fs.createDir": {
		params: { workspaceId: string; path: string };
		result: { path: string };
	};
	"fs.copy": {
		params: {
			sourceWorkspaceId: string;
			sourcePath: string;
			destinationWorkspaceId: string;
			destinationDirectory: string;
		};
		result: { path: string };
	};
	"fs.delete": { params: { workspaceId: string; path: string }; result: Ack };
	"fs.rename": {
		params: { workspaceId: string; path: string; name: string };
		result: { path: string };
	};
	"fs.move": {
		params: {
			sourceWorkspaceId: string;
			sourcePath: string;
			destinationWorkspaceId: string;
			destinationDirectory: string;
		};
		result: { path: string };
	};
	"fs.reveal": { params: { workspaceId: string; path: string }; result: Ack };
	"fs.openExternally": { params: { workspaceId: string; path: string }; result: Ack };
	"fs.exportPdf": {
		params: { workspaceId: string; path: string; bodyHtml: string; title: string };
		result: {
			ok: boolean;
			path?: string;
			absolutePath?: string;
			engine?: string;
			fallbackHtml?: string;
			error?: "NO_BROWSER" | "RENDER_FAILED" | "INVALID_PATH";
		};
	};
	"artifacts.list": { params: { workspaceId: string }; result: WorkspaceArtifactsSnapshot };
	"artifacts.restore": { params: { workspaceId: string; path: string }; result: Ack };
	"artifacts.discard": { params: { workspaceId: string; path: string }; result: Ack };
	"spec.graph": { params: { workspaceId: string }; result: SpecGraphSnapshot };
	"todo.list": {
		params: { workspaceId: string; sessionId: string; opened?: "page" | "rail" };
		result: TodoPlan;
	};
	"todo.add": {
		params: {
			workspaceId: string;
			sessionId: string;
			title: string;
			note?: string;
			surface?: "chat" | "page" | "rail";
		};
		result: TodoItem;
	};
	"todo.update": {
		params: {
			workspaceId: string;
			sessionId: string;
			id: string;
			status?: TodoStatus;
			title?: string;
			note?: string;
		};
		result: TodoItem;
	};
	"todo.remove": { params: { workspaceId: string; sessionId: string; id: string }; result: Ack };
	"todo.review": { params: { workspaceId: string; sessionId: string; id: string }; result: Ack };
	"todo.requestFix": {
		params: { workspaceId: string; sessionId: string; id: string; feedback: string };
		result: Ack;
	};
	"todo.startReview": {
		params: { workspaceId: string; sessionId: string; id: string };
		result: { ok: true };
	};
	"todo.reviewAll": {
		params: { workspaceId: string; sessionId: string };
		result: { ok: true; total: number; alreadyRunning?: true };
	};
	"todo.generateSummary": {
		params: { workspaceId: string; sessionId: string };
		result: { summary: string | null };
	};
	"git.status": { params: { workspaceId: string; scope?: GitDiffScope }; result: GitStatus };
	"git.diffFile": {
		params: { workspaceId: string; path: string; scope?: GitDiffScope };
		result: {
			original: string;
			modified: string;
			originalOid: string | null;
			meta: { original: ResourceMeta; modified: ResourceMeta };
		};
	};
	"git.listCommits": { params: { workspaceId: string }; result: { commits: GitCommit[] } };
	"workspace.turns": { params: { workspaceId: string }; result: { turns: TurnChangeSet[] } };
	"change.revert": {
		params: {
			workspaceId: string;
			path: string;
			scope: GitDiffScope;
			target: RevertTarget;
			expect: { originalHash: string | null; modifiedHash: string | null };
		};
		result: { receipt: ChangeReceipt };
	};
	"change.undo": {
		params: { workspaceId: string; receiptId: string; expect: { modifiedHash: string | null } };
		result: { receipt: ChangeReceipt };
	};
	"terminal.reserve": {
		params: { workspaceId: string; tabKey: string; title: string; scope?: TerminalScope };
		result: { tab: TerminalTabInfo };
	};
	"terminal.attach": {
		params: {
			workspaceId: string;
			tabKey: string;
			title?: string;
			scope?: TerminalScope;
			cols?: number;
			rows?: number;
		};
		result: { id: string; created: boolean; replay?: string };
	};
	"terminal.list": {
		params: { workspaceId: string };
		result: { tabs: TerminalTabInfo[] };
	};
	"terminal.write": { params: { id: string; data: string }; result: Ack };
	"terminal.resize": { params: { id: string; cols: number; rows: number }; result: Ack };
	"terminal.close": {
		params: { workspaceId: string; tabKey: string; force?: boolean };
		result: { closed: boolean; busy: boolean };
	};
	"terminal.resolvePaths": {
		params: { id: string; candidates: string[] };
		result: { targets: TerminalPathTarget[] };
	};
	"sandbox.terminal.status": {
		params: { workspaceId: string };
		result: SandboxTerminalStatus;
	};
	"sandbox.terminal.open": {
		params: { workspaceId: string; cols?: number; rows?: number };
		result: SandboxTerminalOpenResult;
	};
	"sandbox.terminal.write": { params: { id: string; data: string }; result: Ack };
	"sandbox.terminal.resize": { params: { id: string; cols: number; rows: number }; result: Ack };
	"sandbox.terminal.close": { params: { id: string }; result: Ack };
	"dialog.selectDirectory": { params: Record<string, never>; result: { path: string | null } };
	"skill.list": { params: { projectId: string; baseRef?: string }; result: SlashCommandInfo[] };
	"skills.state": { params: { workspaceId: string }; result: SkillCatalogEntry[] };
	"extension.list": { params: Record<string, never>; result: ExtensionCatalogEntry[] };
	"extension.query": { params: ExtensionQueryParams; result: unknown };
	"packages.list": { params: { workspaceId?: string; force?: boolean }; result: PiPackagesCatalog };
	"packages.install": {
		params: { source: string; scope: PiPackageScope; workspaceId?: string };
		result: PackageInstallResult;
	};
	"packages.remove": {
		params: { source: string; scope: PiPackageScope; workspaceId?: string };
		result: Ack;
	};
	"packages.update": {
		params: { packages: { source: string; scope: PiPackageScope }[]; workspaceId?: string };
		result: Ack;
	};
	"packages.checkUpdates": {
		params: { workspaceId?: string; force?: boolean };
		result: { source: string; scope: PiPackageScope }[];
	};
	"packages.setResourceEnabled": {
		params: {
			path: string;
			type: PiPackageResourceType;
			scope: PiPackageScope;
			enabled: boolean;
			workspaceId?: string;
		};
		result: Ack;
	};
	"packages.reveal": { params: { path: string; workspaceId?: string }; result: Ack };
	"extensions.remove": { params: { source: string }; result: Ack };
	"extensions.update": { params: { source: string }; result: Ack };
	"extensions.checkUpdates": { params: { force?: boolean }; result: { source: string }[] };
	"extensions.browse": { params: { force?: boolean }; result: ExtensionBrowseResult };
	"locales.list": { params: Record<string, never>; result: LocalLocalesSnapshot };
	"locales.reveal": { params: Record<string, never>; result: Ack };
	"themes.list": { params: Record<string, never>; result: UserThemesSnapshot };
	"themes.reveal": { params: Record<string, never>; result: Ack };
	"fonts.list": { params: Record<string, never>; result: UserFontsSnapshot };
	"attachments.copyLocal": {
		params: { workspaceId?: string; path: string };
		result: ChatAttachmentResult;
	};
	"fonts.installed": { params: Record<string, never>; result: InstalledFontsResult };
	"fonts.reveal": { params: Record<string, never>; result: Ack };
	"speech.install": { params: { model: SpeechModel }; result: Ack };
	"speech.cancelInstall": { params: Record<string, never>; result: Ack };
	"speech.remove": { params: Record<string, never>; result: Ack };
	"speech.cleanTranscript": {
		params: {
			text: string;
			workspaceId?: string | undefined;
			model?: string | undefined;
			thinking?: ThinkingLevel | undefined;
			acp?: AcpModelSelection | undefined;
		};
		result: { text: string };
	};
	"tts.status": {
		params: Record<string, never>;
		result: {
			hasHfToken: boolean;
			config: {
				enabled: boolean;
				mode: "openai" | "local";
				openaiBaseUrl: string;
				openaiApiKey: string;
				openaiModel: string;
				openaiVoice: string;
				spanishModelId: string;
				spanishVoice: string;
				englishModelId: string;
				englishVoice: string;
				autoLanguage: boolean;
				readTablesAndCharts: boolean;
				tableModel: string | null;
				tableThinking: ThinkingLevel;
				tableAcp: AcpModelSelection | null;
			};
			hardware: {
				platform: string;
				arch: string;
				totalRamGb: number;
				freeRamGb: number;
				appleSilicon: boolean;
				hasNvidiaGpu: boolean;
				summary: string;
			};
			models: Array<{
				id: string;
				name: string;
				org: string;
				hfUrl: string;
				hfRepo: string;
				requiresHfToken: boolean;
				languages: Array<"es" | "en">;
				multilingualNote: string;
				quantization: "q8" | "int8" | "int4" | "fp16" | "fp32";
				diskMb: number;
				avgRamMb: number;
				minRamGb: number;
				recommendedRamGb: number;
				prefersGpu: boolean;
				speakers: string[];
				speakerLabels?: Record<string, string> | undefined;
				license: string;
				installCommand: string;
				installed: boolean;
				downloadState: "idle" | "downloading" | "error";
				downloadPhase?: "listing" | "downloading" | "installing" | "done" | "error" | undefined;
				downloadProgress?: number | undefined;
				downloadFile?: string | undefined;
				downloadedBytes?: number | undefined;
				totalBytes?: number | undefined;
				completedFiles?: number | undefined;
				totalFiles?: number | undefined;
				downloadError?: string | undefined;
				needsHfToken?: boolean | undefined;
				compatibility: "optimal" | "ok" | "warning";
				compatibilityReason: string;
			}>;
		};
	};
	"tts.downloadModel": {
		params: { id: string };
		result: { ok: boolean; needsHfToken?: boolean | undefined; error?: string | undefined };
	};
	"tts.cancelDownload": { params: { id: string }; result: Ack };
	"tts.setHfToken": {
		params: { token: string };
		result: { ok: boolean; hasHfToken: boolean };
	};
	"tts.setConfig": {
		params: Partial<{
			enabled: boolean;
			mode: "openai" | "local";
			openaiBaseUrl: string;
			openaiApiKey: string;
			openaiModel: string;
			openaiVoice: string;
			spanishModelId: string;
			spanishVoice: string;
			englishModelId: string;
			englishVoice: string;
			autoLanguage: boolean;
			readTablesAndCharts: boolean;
			tableModel: string | null;
			tableThinking: ThinkingLevel;
			tableAcp: AcpModelSelection | null;
		}>;
		result: {
			enabled: boolean;
			mode: "openai" | "local";
			openaiBaseUrl: string;
			openaiApiKey: string;
			openaiModel: string;
			openaiVoice: string;
			spanishModelId: string;
			spanishVoice: string;
			englishModelId: string;
			englishVoice: string;
			autoLanguage: boolean;
			readTablesAndCharts: boolean;
			tableModel: string | null;
			tableThinking: ThinkingLevel;
			tableAcp: AcpModelSelection | null;
		};
	};
	"tts.synthesize": {
		params: {
			baseUrl: string;
			apiKey?: string | undefined;
			model: string;
			voice: string;
			input: string;
		};
		result: { audioBase64: string; mimeType: string };
	};
	"tts.synthesizeLocal": {
		params: {
			modelId: string;
			voice: string;
			language: "auto" | "es" | "en";
			input: string;
		};
		result: { audioBase64: string; mimeType: string };
	};
	"tts.cancelSynthesis": {
		params: Record<string, never>;
		result: Ack;
	};
	"tts.prepareTables": {
		params: {
			text: string;
			workspaceId?: string | undefined;
			model?: string | undefined;
			thinking?: ThinkingLevel | undefined;
			acp?: AcpModelSelection | undefined;
		};
		result: { text: string };
	};
	"tts.dictList": {
		params: Record<string, never>;
		result: {
			fileBytes: number;
			messageCount: number;
			esToEn: Record<string, string>;
			enToEs: Record<string, string>;
			fixes: Record<string, string>;
		};
	};
	"tts.dictUpsert": {
		params: { dict: "esToEn" | "enToEs" | "fixes"; term: string; spoken: string };
		result: {
			fileBytes: number;
			messageCount: number;
			esToEn: Record<string, string>;
			enToEs: Record<string, string>;
			fixes: Record<string, string>;
		};
	};
	"tts.dictDelete": {
		params: { dict: "esToEn" | "enToEs" | "fixes"; term: string };
		result: {
			fileBytes: number;
			messageCount: number;
			esToEn: Record<string, string>;
			enToEs: Record<string, string>;
			fixes: Record<string, string>;
		};
	};
	"tts.dictClear": {
		params: { scope: "all" | "messages" | "esToEn" | "enToEs" | "fixes" };
		result: {
			fileBytes: number;
			messageCount: number;
			esToEn: Record<string, string>;
			enToEs: Record<string, string>;
			fixes: Record<string, string>;
		};
	};
	"tts.removeModel": { params: { id: string }; result: Ack };
	"session.create": {
		params: {
			workspaceId: string;
			model?: WireModel;
			thinkingLevel?: ThinkingLevel;
			extraParams?: ModelExtraParamValues;
		};
		result: {
			sessionId: string;
			model: WireModel | null;
			thinkingLevel: ThinkingLevel;
			extraParams?: ModelExtraParamValues;
		};
	};
	"session.prompt": {
		params: { sessionId: string; text: string; images?: ImageContent[] };
		result: Ack;
	};
	"session.steer": {
		params: { sessionId: string; text: string; images?: ImageContent[] };
		result: Ack;
	};
	"session.followUp": {
		params: { sessionId: string; text: string; images?: ImageContent[] };
		result: Ack;
	};
	"session.clearQueue": {
		params: { sessionId: string; requireTextOnly?: boolean };
		result: SessionQueueContent;
	};
	"session.removeQueued": {
		params: { sessionId: string; kind: QueueLane; index: number };
		result: RemovedQueuedMessage;
	};
	"session.abort": {
		params: { sessionId: string; restoreQueue?: boolean };
		result: Ack & { restoredQueue?: SessionQueueContent };
	};
	"session.dispose": { params: { sessionId: string }; result: Ack };
	"session.delete": { params: { workspaceId: string; sessionId: string }; result: Ack };
	"session.rename": {
		params: { workspaceId: string; sessionId: string; title: string };
		result: Ack;
	};
	"session.setModel": { params: { sessionId: string; model: WireModel }; result: Ack };
	"session.disableServerFallback": { params: { sessionId: string }; result: WireModel };
	"session.setThinkingLevel": { params: { sessionId: string; level: ThinkingLevel }; result: Ack };
	"session.setExtraParams": {
		params: { sessionId: string; extraParams: ModelExtraParamValues };
		result: WireModel;
	};
	"session.compact": { params: { sessionId: string; instructions?: string }; result: Ack };
	"session.getStats": { params: { sessionId: string }; result: SessionStats };
	"session.getContextBreakdown": { params: { sessionId: string }; result: ContextBreakdown };
	"session.getCommands": { params: { sessionId: string }; result: SlashCommandInfo[] };
	"session.reloadResources": { params: { sessionId: string }; result: Ack };
	"session.extUiReply": { params: { response: ExtUiResponse }; result: Ack };
	"session.respondToTool": {
		params: { sessionId: string; toolCallId: string; response: unknown };
		result: Ack;
	};
	"session.answerQuestion": {
		params: { sessionId: string; toolCallId: string; result: unknown };
		result: Ack;
	};
	"session.list": { params: { workspaceId: string }; result: SessionSummary[] };
	"session.stateList": { params: Record<string, never>; result: SessionStateRecord[] };
	"session.acknowledgeCompletion": {
		params: { sessionId: string; completionId: string };
		result: { acknowledged: boolean; record: SessionStateRecord };
	};
	"session.nudge": {
		params: { workspaceId: string; sessionId: string; text: string; images?: ImageContent[] };
		result: { disposition: "needs_input" | "queued" | "prompted" };
	};
	"session.activityList": { params: Record<string, never>; result: [] };
	"session.getMessages": {
		params: { sessionId: string; workspaceId: string };
		result: { summary: SessionSummary; messages: TranscriptMessage[] };
	};
	"session.resources": {
		params: { workspaceId: string; sessionId: string };
		result: SessionResources;
	};
	"session.resourceHistory": {
		params: {
			workspaceId: string;
			sessionId: string;
			kind: ResourceKind;
			before?: ResourceHistoryCursor;
			limit?: number;
		};
		result: ResourceHistoryPage;
	};
	"backgroundCommand.output": {
		params: { workspaceId: string; sessionId: string; commandId: string };
		result: BackgroundCommandOutputResult;
	};
	"backgroundCommand.stop": {
		params: { workspaceId: string; sessionId: string; commandId: string };
		result: Ack;
	};
	"subagent.stop": {
		params: { workspaceId: string; parentSessionId: string; childSessionId: string };
		result: Ack;
	};
	"subagent.stopAll": {
		params: { workspaceId: string; parentSessionId: string };
		result: Ack & { targeted: number };
	};
	"subagent.setEnabled": {
		params: { name: string; enabled: boolean };
		result: Ack;
	};
	"subagent.list": {
		params: { workspaceId?: string };
		result: SubagentCatalogEntry[];
	};
	"subagent.getTranscript": {
		params: { workspaceId: string; parentSessionId: string; childSessionId: string };
		result: { messages: TranscriptMessage[]; status?: DelegationRunStatus };
	};
	"model.list": { params: Record<string, never>; result: WireModel[] };
	"model.clampThinking": {
		params: { provider: string; id: string; level: ThinkingLevel };
		result: { level: ThinkingLevel };
	};
	"model.refresh": { params: { force?: boolean }; result: RefreshedModels };
	"model.default": { params: Record<string, never>; result: ModelDefault };
	"model.contextSettings": { params: Record<string, never>; result: ModelContextSetting[] };
	"model.setContextWindow": {
		params: { target: ModelContextTarget; contextWindow: number | null };
		result: ModelContextSetting[];
	};
	"cacheWarming.get": { params: Record<string, never>; result: CacheWarmingSetting };
	"cacheWarming.set": { params: { mode: CacheWarmingMode }; result: CacheWarmingSetting };
	"customEndpoints.list": { params: Record<string, never>; result: CustomEndpoint[] };
	"customEndpoints.probe": { params: CustomEndpointProbeRequest; result: CustomEndpointProbe };
	"customEndpoints.save": { params: CustomEndpointDraft; result: CustomEndpoint[] };
	"customEndpoints.remove": { params: { id: string }; result: CustomEndpoint[] };
	"provider.status": { params: Record<string, never>; result: ProviderStatusReport };
	"provider.models.list": {
		params: { providerId: string };
		result: ProviderModelDefinition[];
	};
	"provider.models.save": {
		params: { providerId: string; models: ProviderModelDefinition[] };
		result: ProviderModelDefinition[];
	};
	"provider.config.get": {
		params: { providerId: string };
		result: ProviderConfig;
	};
	"provider.config.save": {
		params: ProviderConfigUpdate;
		result: ProviderConfig;
	};
	"provider.config.open": {
		params: Record<string, never>;
		result: { ok: true; path: string };
	};
	"provider.detect": { params: Record<string, never>; result: { accounts: DetectedAccount[] } };
	"provider.loginStart": {
		params: { providerId: string; type?: "oauth" | "api_key" };
		result: { loginId: string };
	};
	"provider.loginReply": { params: LoginReply; result: Ack };
	"provider.loginCancel": { params: { loginId: string }; result: Ack };
	"provider.logout": { params: { providerId: string }; result: Ack };
	"provider.disableWarning": { params: { warning: ProviderWarning }; result: Ack };
	"provider.jbcentralConnect": { params: Record<string, never>; result: JbcentralConnectResult };
	"provider.jbcentralDisconnect": { params: Record<string, never>; result: JbcentralActionResult };
	"provider.jbcentralStartProxy": { params: Record<string, never>; result: JbcentralActionResult };
	"provider.jbcentralLogin": { params: Record<string, never>; result: JbcentralLoginResult };
	"provider.jbcentralUpdate": { params: Record<string, never>; result: JbcentralActionResult };
	"provider.jbcentralQuota": { params: { force?: boolean }; result: JbcentralQuotaSnapshot };
	"provider.antigravityStatus": {
		params: Record<string, never>;
		result: AntigravityProviderStatus;
	};
	"provider.antigravityInstall": {
		params: Record<string, never>;
		result: AntigravityProviderActionResult;
	};
	"provider.antigravityUninstall": {
		params: Record<string, never>;
		result: AntigravityProviderActionResult;
	};
	"provider.antigravityRefresh": {
		params: Record<string, never>;
		result: AntigravityProviderActionResult;
	};
	"provider.antigravityLogin": {
		params: Record<string, never>;
		result: AntigravityProviderActionResult;
	};
	"provider.antigravityLogout": {
		params: Record<string, never>;
		result: AntigravityProviderActionResult;
	};
	"provider.opencodeStatus": {
		params: Record<string, never>;
		result: OpencodeProviderStatus;
	};
	"provider.opencodeInstall": {
		params: Record<string, never>;
		result: OpencodeProviderActionResult;
	};
	"provider.opencodeUninstall": {
		params: Record<string, never>;
		result: OpencodeProviderActionResult;
	};
	"provider.opencodeRefresh": {
		params: Record<string, never>;
		result: OpencodeProviderActionResult;
	};
	"host.update": { params: Record<string, never>; result: Ack };
	"settings.update": { params: { config: AppConfigUpdate }; result: AppConfig };
	"environment.get": { params: Record<string, never>; result: HostEnvironmentStatus };
	"environment.update": {
		params: { environment: HostEnvironment };
		result: HostEnvironmentUpdateResult;
	};
	"feedback.respond": { params: { action: SurveyInvitationResponse }; result: Ack };
	"feedback.survey": {
		params: { language?: string };
		result: { survey: AppSurvey | null };
	};
	"feedback.survey.submit": { params: SurveySubmitParams; result: Ack };
	"client.reportError": { params: ClientErrorReport; result: Ack };
	"history.search": {
		params: { query: string; scope: HistoryScope; limit?: number };
		result: HistorySearchResult;
	};
	"history.repeat": {
		params: AuthoringLocation & { text: string; sessionId?: string };
		/** `indexing`: the history index was still building, so `null` is not yet an answer. */
		result: { match: RepeatMatch | null; indexing?: boolean };
	};
	"repeatHint.report": { params: { action: RepeatHintAction; fingerprint?: string }; result: Ack };
	"authoring.targets": { params: { workspaceId?: string }; result: AuthoringTargets };
	"skill.create": {
		params: {
			workspaceId?: string;
			sessionId?: string;
			scope: AuthoringScope;
			name: string;
			content: string;
		};
		result: AuthoredFile;
	};
	"rule.append": {
		params: { workspaceId?: string; sessionId?: string; scope: AuthoringScope; text: string };
		result: AuthoredFile;
	};
	"search.query": {
		params: {
			query: string;
			kinds?: SearchKind[];
			context: SearchContext;
			limit?: number;
		};
		result: SearchQueryResult;
	};
	"search.preview": { params: SearchPreviewTarget; result: SearchPreviewResult };
	"search.text": {
		params: {
			seq: number;
			query: string;
			context: SearchContext;
			caseSensitive: boolean;
			wholeWord: boolean;
		};
		result: { seq: number; superseded?: true };
	};
	"review.get": { params: { workspaceId: string }; result: ReviewSnapshot };
	"review.commentAdd": {
		params: {
			workspaceId: string;
			kind: ReviewCommentKind;
			anchor: ReviewAnchor | null;
			body: string;
			scope?: GitDiffScope;
		};
		result: ReviewComment;
	};
	"review.commentUpdate": {
		params: { workspaceId: string; id: string; body?: string; status?: ReviewCommentStatus };
		result: ReviewComment;
	};
	"review.sendComment": {
		params: {
			workspaceId: string;
			id: string;
			sessionId?: string;
			model?: WireModel;
			thinkingLevel?: ThinkingLevel;
		};
		result: ReviewSendResult;
	};
	"review.sendBatch": {
		params: {
			workspaceId: string;
			commentIds?: string[];
			sessionId?: string;
			model?: WireModel;
			thinkingLevel?: ThinkingLevel;
		};
		result: { sessions: ReviewSendResult[] };
	};
	"review.commentDelete": { params: { workspaceId: string; id: string }; result: Ack };
	"review.fileDone": { params: { workspaceId: string; path: string }; result: Ack };
	"review.close": { params: { workspaceId: string }; result: Ack };
	"template.list": {
		params: TemplateReadLocation;
		result: { templates: TemplateInfo[] };
	};
	"template.get": {
		params: TemplateReadLocation & { name: string; scope?: TemplateScope };
		result: Template;
	};
	"template.save": {
		params: {
			workspaceId?: string;
			sessionId?: string;
			scope: TemplateScope;
			name: string;
			content: string;
			/** Refuse (`TEMPLATE_EXISTS`) instead of overwriting a template of that scope and name. */
			create?: boolean;
		};
		result: Template & { reload?: AuthoringReload };
	};
	"template.delete": {
		params: { workspaceId?: string; scope: TemplateScope; name: string };
		result: Ack;
	};
	"mcp.list": { params: { workspaceId?: string }; result: McpListResult };
	"mcp.add": {
		params: McpScopeTarget & { name: string; entry: McpServerEntryInput };
		result: McpListResult;
	};
	"mcp.update": {
		params: McpScopeTarget & McpRenderedTarget & { name: string; entry: McpServerEntryInput };
		result: McpListResult;
	};
	"mcp.remove": {
		params: McpScopeTarget & McpRenderedTarget & { name: string };
		result: McpListResult;
	};
	"mcp.setUserServer": {
		params: {
			name: string;
			expectedFingerprint: string;
			enabled?: boolean;
			exposure?: Exclude<McpExposure, "codemode">;
		};
		result: McpListResult;
	};
	"mcp.setProjectOverride": {
		params: {
			workspaceId: string;
			name: string;
			enabled?: boolean;
			exposure?: Exclude<McpExposure, "codemode">;
		};
		result: McpListResult;
	};
	"mcp.setSessionOverride": {
		params: { workspaceId: string; sessionId: string; name: string; enabled: boolean };
		result: Ack;
	};
	"mcp.approve": {
		params: { workspaceId: string; name: string; fingerprint: string };
		result: McpListResult;
	};
	"mcp.revokeToolGrant": {
		params: { workspaceId: string; name: string; tool: string };
		result: McpListResult;
	};
	"mcp.shareWithRepo": { params: { workspaceId: string; name: string }; result: McpListResult };
	"mcp.login": { params: { workspaceId?: string; name: string }; result: { loginId: string } };
	"mcp.logout": { params: { workspaceId?: string; name: string }; result: Ack };
	"mcp.testConnection": {
		params: { workspaceId?: string; name: string };
		result: { loginId: string };
	};
	"mcp.reconnect": {
		params: { workspaceId: string; sessionId: string; name: string };
		result: Ack;
	};
	"mcp.readOutput": {
		params: { workspaceId: string; sessionId: string; toolCallId: string };
		result: McpReadOutputResult;
	};
	"mcp.readLog": { params: { workspaceId?: string; name: string }; result: McpServerLog };
	"acp.client.check": { params: { clientId: string }; result: AcpClientCheckResult };
	"acp.client.models": {
		params: { workspaceId?: string; projectId?: string; clientId: string };
		result: AcpConfigOption[];
	};
	"acp.client.authenticate": {
		params: { clientId: string; methodId: string };
		result: Ack;
	};
	"acp.client.authenticate.cancel": { params: { clientId: string }; result: Ack };
	"acp.client.logout": {
		params: { clientId: string };
		result: { ok: boolean; supported: boolean };
	};
	"acp.client.authTerminal.start": {
		params: {
			workspaceId?: string;
			clientId: string;
			methodId: string;
			cols: number;
			rows: number;
		};
		result: { id: string };
	};
	"acp.client.authTerminal.cancelStart": { params: { clientId: string }; result: Ack };
	"acp.client.authTerminal.write": { params: { id: string; data: string }; result: Ack };
	"acp.client.authTerminal.resize": {
		params: { id: string; cols: number; rows: number };
		result: Ack;
	};
	"acp.client.authTerminal.stop": { params: { id: string }; result: Ack };
	"acp.store.list": { params: { force?: boolean }; result: AcpStoreCatalog };
	"acp.store.install": {
		params: { registryId: string; method?: AcpDistributionKind };
		result: AcpStoreInstallResult;
	};
	"acp.store.uninstall": { params: { registryId: string }; result: AcpStoreCatalog };
	"acp.store.installClaudeCli": {
		params: Record<string, never>;
		result: AcpStoreCatalog;
	};
	"acp.claude.authTerminal.start": {
		params: { cols: number; rows: number };
		result: { id: string };
	};
	"android.avds.list": { params: Record<string, never>; result: string[] };
	"android.emulator.status": { params: Record<string, never>; result: AndroidEmulatorStatus };
	"android.emulator.start": {
		params: {
			avdName?: string;
			performanceMode?: AndroidPerformanceMode;
			displayMode?: AndroidDisplayMode;
		};
		result: AndroidEmulatorStatus;
	};
	"android.emulator.stop": { params: Record<string, never>; result: AndroidEmulatorStatus };
	"android.emulator.details": {
		params: Record<string, never>;
		result: AndroidEmulatorDetails;
	};
	"android.emulator.screen": {
		params: Record<string, never>;
		result: AndroidEmulatorScreenshot;
	};
	"android.emulator.tap": { params: { x: number; y: number }; result: Ack };
	"android.emulator.type": { params: { text: string }; result: Ack };
	"android.emulator.swipe": {
		params: { x1: number; y1: number; x2: number; y2: number; durationMs?: number };
		result: Ack;
	};
	"android.emulator.installApk": {
		params: { workspaceId: string; path: string };
		result: Ack;
	};
	"android.emulator.logs": {
		params: { lines?: number };
		result: AndroidEmulatorLogs;
	};
	"android.emulator.record.start": {
		params: { workspaceId: string; durationMs?: number };
		result: AndroidEmulatorRecordingStatus;
	};
	"android.emulator.record.stop": {
		params: { workspaceId: string };
		result: MediaCapture;
	};
	"android.emulator.keyevent": {
		params: { key: AndroidKeyEvent };
		result: Ack;
	};
	"android.emulator.stream.start": {
		params: { performanceMode?: AndroidPerformanceMode };
		result: Ack;
	};
	"android.emulator.stream.stop": { params: Record<string, never>; result: Ack };
	"android.emulator.performance.set": {
		params: { mode: AndroidPerformanceMode };
		result: AndroidEmulatorStatus;
	};
	"android.emulator.logcat.start": { params: Record<string, never>; result: Ack };
	"android.emulator.logcat.stop": { params: Record<string, never>; result: Ack };
	"android.emulator.logcat.clear": { params: Record<string, never>; result: Ack };
	"android.emulator.reverse": {
		params: { devicePort: number; hostPort: number };
		result: Ack;
	};
	"android.emulator.ttl.set": {
		params: { minutes: number };
		result: AndroidEmulatorStatus;
	};
	"android.emulator.prefs.get": {
		params: Record<string, never>;
		result: AndroidEmulatorPreferences;
	};
	"android.emulator.prefs.set": {
		params: AndroidEmulatorPreferences;
		result: AndroidEmulatorPreferences;
	};
	"browser.state": { params: { workspaceId: string }; result: BrowserSession };
	"browser.prefs.get": {
		params: Record<string, never>;
		result: BrowserPreferences;
	};
	"browser.prefs.set": {
		params: BrowserPreferences;
		result: BrowserPreferences;
	};
	"browser.navigate": {
		params: { workspaceId: string; url: string };
		result: BrowserSession;
	};
	"browser.openTab": {
		params: { workspaceId: string; url?: string };
		result: BrowserSession;
	};
	"browser.closeTab": {
		params: { workspaceId: string; tabId: string };
		result: BrowserSession;
	};
	"browser.selectTab": {
		params: { workspaceId: string; tabId: string };
		result: BrowserSession;
	};
	"browser.ports": { params: Record<string, never>; result: DevServerPort[] };
	"browser.snapshot": {
		params: { workspaceId: string; url?: string };
		result: BrowserPageSnapshot;
	};
	"browser.engine.status": { params: { workspaceId: string }; result: BrowserEngineStatus };
	"browser.stream.start": {
		params: {
			workspaceId: string;
			width?: number;
			height?: number;
			deviceScaleFactor?: number;
			performanceMode?: BrowserPerformanceMode;
			losslessText?: boolean;
		};
		result: BrowserEngineStatus;
	};
	"browser.stream.stop": { params: { workspaceId: string }; result: Ack };
	"browser.resize": {
		params: {
			workspaceId: string;
			width: number;
			height: number;
			deviceScaleFactor?: number;
			performanceMode?: BrowserPerformanceMode;
			losslessText?: boolean;
		};
		result: Ack;
	};
	"browser.back": { params: { workspaceId: string }; result: BrowserSession };
	"browser.forward": { params: { workspaceId: string }; result: BrowserSession };
	"browser.reload": { params: { workspaceId: string }; result: Ack };
	"browser.pointer": {
		params: {
			workspaceId: string;
			action: "down" | "up" | "move";
			x: number;
			y: number;
			button?: "left" | "middle" | "right";
			clickCount?: number;
		};
		result: Ack;
	};
	"browser.wheel": {
		params: { workspaceId: string; x: number; y: number; deltaX: number; deltaY: number };
		result: Ack;
	};
	"browser.key": {
		params: {
			workspaceId: string;
			action: "down" | "up";
			key: string;
			code?: string;
			keyCode?: number;
			modifiers?: number;
		};
		result: Ack;
	};
	"browser.text": { params: { workspaceId: string; text: string }; result: Ack };
	"browser.dialog.reply": {
		params: { workspaceId: string; accept: boolean; promptText?: string };
		result: Ack;
	};
	"browser.screenshot": {
		params: { workspaceId: string; fullPage?: boolean };
		result: CaptureFrame;
	};
	"browser.evaluate": {
		params: { workspaceId: string; expression: string };
		result: { value: unknown; error?: string };
	};
	"browser.elements": {
		params: { workspaceId: string; selector?: string; limit?: number };
		result: BrowserElementInfo[];
	};
	"browser.console.logs": {
		params: { workspaceId: string; limit?: number; level?: string };
		result: BrowserConsoleEntry[];
	};
	"browser.console.clear": { params: { workspaceId: string }; result: Ack };
	"browser.network.logs": {
		params: { workspaceId: string; limit?: number; failedOnly?: boolean };
		result: BrowserNetworkEntry[];
	};
	"browser.network.clear": { params: { workspaceId: string }; result: Ack };
	"browser.storage": { params: { workspaceId: string }; result: BrowserStorageSnapshot };
	"browser.highlight": {
		params: { workspaceId: string; selector: string; label?: string; durationMs?: number };
		result: Ack;
	};
	"capture.save": {
		params: {
			workspaceId: string;
			kind: CaptureKind;
			data: string;
			mimeType: CaptureMimeType;
			width: number;
			height: number;
			durationMs?: number;
		};
		result: MediaCapture;
	};
	"capture.delete": {
		params: { workspaceId: string; id: string };
		result: Ack;
	};
	"http.request.send": {
		params: { workspaceId: string; request: HttpRequestInput; source?: "user" | "agent" };
		result: HttpResponseResult;
	};
	"http.request.history": {
		params: { workspaceId: string; limit?: number };
		result: HttpHistoryEntry[];
	};
	"http.request.historyDetail": {
		params: { workspaceId: string; id: string };
		result: HttpHistoryDetail;
	};
	"http.request.historyClear": {
		params: { workspaceId: string; id?: string };
		result: Ack;
	};
	"http.request.saved.list": {
		params: { workspaceId: string };
		result: SavedHttpRequest[];
	};
	"http.request.saved.save": {
		params: {
			workspaceId: string;
			id?: string;
			collection: string;
			name: string;
			request: HttpRequestInput;
		};
		result: SavedHttpRequest;
	};
	"http.request.saved.delete": {
		params: { workspaceId: string; id: string };
		result: Ack;
	};
	"ssh.host.list": { params: Record<string, never>; result: SshHost[] };
	"ssh.host.save": { params: { host: SshHostInput }; result: SshHost };
	"ssh.host.delete": { params: { id: string }; result: Ack };
	"ssh.host.test": { params: { id: string }; result: SshTestResult };
	"ssh.exec": {
		params: { id: string; command: string; timeoutMs?: number };
		result: SshExecResult;
	};
	"ssh.tunnel.status": { params: Record<string, never>; result: SshTunnelStatus[] };
	"ssh.tunnel.start": { params: { id: string }; result: SshTunnelStatus };
	"ssh.tunnel.stop": { params: { id: string }; result: SshTunnelStatus };
	"ssh.audit": { params: { limit?: number }; result: SshAuditEntry[] };
	"ssh.audit.clear": { params: Record<string, never>; result: Ack };
	"db.connection.list": { params: Record<string, never>; result: DbConnectionListItem[] };
	"db.connection.save": { params: { input: DbConnectionInput }; result: DbConnectionProfile };
	"db.connection.delete": { params: { id: string }; result: Ack };
	"db.connection.test": {
		params: { id?: string; input?: DbConnectionInput };
		result: DbTestResult;
	};
	"db.connection.connect": { params: { id: string }; result: DbConnectionStatus };
	"db.connection.disconnect": { params: { id: string }; result: DbConnectionStatus };
	"db.connection.disconnectAll": { params: Record<string, never>; result: Ack };
	"db.schema.inspect": {
		params: { id: string; schema?: string };
		result: DbSchemaInfo;
	};
	"db.query.run": {
		params: {
			id: string;
			sql: string;
			limit?: number;
			offset?: number;
			dryRun?: boolean;
		};
		result: DbQueryResult;
	};
	"db.query.explain": {
		params: { id: string; sql: string; analyze?: boolean };
		result: DbExplainResult;
	};
	"db.history.list": {
		params: { connectionId?: string; limit?: number };
		result: DbHistoryEntry[];
	};
	"db.history.clear": { params: { connectionId?: string }; result: Ack };
	"db.saved.list": {
		params: { connectionId?: string; projectId?: string; search?: string };
		result: DbSavedQuery[];
	};
	"db.saved.save": { params: { input: DbSavedQueryInput }; result: DbSavedQuery };
	"db.saved.delete": { params: { id: string }; result: Ack };
	"db.ai.generateSql": {
		params: {
			engine: DbEngine;
			schemaSummary: string;
			request: string;
			currentSql?: string | undefined;
			lastError?: string | undefined;
			workspaceId?: string | undefined;
			model?: string | undefined;
			thinking?: ThinkingLevel | undefined;
			acp?: AcpModelSelection | undefined;
		};
		result: { sql: string | null };
	};
	"db.schema.diff": {
		params: { sourceId: string; targetId: string; schema?: string };
		result: DbSchemaDiffResult;
	};
	"db.config.detect": {
		params: { workspaceId: string };
		result: DbDetectedConfig[];
	};
	"db.table.sample": {
		params: { id: string; schema?: string; table: string; limit?: number };
		result: DbTableSampleResult;
	};
	"studio.report.list": { params: ReportListQuery; result: ReportListPage };
	"studio.report.get": {
		params: { id: string; projectId: string; workspaceId?: string };
		result: ReportDocument | null;
	};
	"studio.report.create": { params: ReportCreateInput; result: ReportDocument };
	"studio.report.update": { params: ReportUpdateInput; result: ReportDocument };
	"studio.report.delete": {
		params: { id: string; projectId: string; workspaceId?: string };
		result: Ack;
	};
	"studio.report.exportPdf": {
		params: {
			id: string;
			projectId: string;
			workspaceId?: string;
			renderedHtml?: string;
			outputRelativePath?: string;
		};
		result: ReportExportPdfResult;
	};
	"studio.presentation.list": { params: PresentationListQuery; result: PresentationListPage };
	"studio.presentation.get": {
		params: { id: string; projectId: string; workspaceId?: string };
		result: PresentationDeck | null;
	};
	"studio.presentation.create": { params: PresentationCreateInput; result: PresentationDeck };
	"studio.presentation.update": { params: PresentationUpdateInput; result: PresentationDeck };
	"studio.presentation.delete": {
		params: { id: string; projectId: string; workspaceId?: string };
		result: Ack;
	};
	"studio.presentation.addSlide": {
		params: {
			id: string;
			projectId: string;
			workspaceId?: string;
			slide: Omit<SlideData, "id"> & { id?: string };
			index?: number;
		};
		result: { deck: PresentationDeck; slide: SlideData };
	};
	"studio.presentation.updateSlide": {
		params: {
			id: string;
			projectId: string;
			workspaceId?: string;
			slideId: string;
			patch: Partial<Omit<SlideData, "id">>;
		};
		result: { deck: PresentationDeck; slide: SlideData };
	};
	"studio.presentation.deleteSlide": {
		params: { id: string; projectId: string; workspaceId?: string; slideId: string };
		result: PresentationDeck;
	};
	"studio.presentation.reorderSlides": {
		params: { id: string; projectId: string; workspaceId?: string; slideIds: string[] };
		result: PresentationDeck;
	};
	"studio.presentation.exportPptx": {
		params: {
			id: string;
			projectId: string;
			workspaceId?: string;
			outputRelativePath?: string;
		};
		result: PresentationExportResult;
	};
	"studio.presentation.exportPdf": {
		params: {
			id: string;
			projectId: string;
			workspaceId?: string;
			outputRelativePath?: string;
		};
		result: PresentationExportResult;
	};
	"studio.media.list": {
		params: {
			projectId: string;
			workspaceId?: string;
			scope?: StudioScope | "all";
			search?: string;
			source?: StudioMediaSource;
		};
		result: StudioMediaAsset[];
	};
	"studio.media.save": {
		params: {
			projectId: string;
			workspaceId?: string;
			scope: StudioScope;
			title: string;
			source: StudioMediaSource;
			mimeType: "image/png" | "image/jpeg" | "image/svg+xml";
			dataBase64: string;
			width?: number;
			height?: number;
			tags?: string[];
			notes?: string;
		};
		result: StudioMediaAsset;
	};
	"studio.media.annotate": {
		params: {
			projectId: string;
			workspaceId?: string;
			scope: StudioScope;
			mediaId?: string;
			dataBase64?: string;
			mimeType?: "image/png" | "image/jpeg";
			title?: string;
			tags?: string[];
			notes?: string;
			operations: MediaAnnotationOp[];
		};
		result: StudioMediaAsset;
	};
	"studio.media.captureHttp": {
		params: HttpRequestVisualInput;
		result: StudioMediaAsset;
	};
	"studio.media.delete": {
		params: { id: string; projectId: string; workspaceId?: string };
		result: Ack;
	};
	"system.resources": {
		params: { workspaceId?: string };
		result: SystemResourceSnapshot;
	};
	"system.resources.checkpoint": {
		params: { workspaceId?: string; tag: string; description?: string };
		result: MemoryCheckpoint;
	};
	"system.resources.checkpoints": {
		params: { workspaceId?: string };
		result: MemoryCheckpoint[];
	};
	"system.resources.analyze": {
		params: { workspaceId?: string };
		result: MemoryAnalysis;
	};
	"system.process.kill": {
		params: { pid: number; signal?: "SIGTERM" | "SIGKILL" };
		result: Ack;
	};
	"sandbox.status": { params: Record<string, never>; result: SandboxStatus };
	"sandbox.engine.install": {
		params: Record<string, never>;
		result: SandboxEngineActionResult;
	};
	"sandbox.engine.start": {
		params: Record<string, never>;
		result: SandboxEngineActionResult;
	};
	"sandbox.settings.update": {
		params: Partial<SandboxSettings>;
		result: SandboxStatus;
	};
	"sandbox.start": {
		params: { environmentId?: string; workspaceId?: string };
		result: SandboxStatus;
	};
	"sandbox.stop": { params: { environmentId: string }; result: SandboxEnvironment };
	"sandbox.remove": { params: { environmentId: string }; result: Ack };
	"sandbox.prune": {
		params: Record<string, never>;
		result: SandboxPruneResult;
	};
	"sandbox.usage": { params: { environmentId: string }; result: SandboxUsage };
	"sandbox.denials": {
		params: { environmentId: string; limit?: number };
		result: SandboxDenials;
	};
	"sandbox.links.list": {
		params: Record<string, never>;
		result: SandboxServiceLink[];
	};
	"sandbox.links.create": {
		params: {
			sourceEnvironmentId: string;
			targetEnvironmentId: string;
			targetPort: number;
			alias: string;
			listenPort?: number;
		};
		result: SandboxServiceLink;
	};
	"sandbox.links.remove": {
		params: { id: string };
		result: Ack;
	};
	"git.control.branches": {
		params: { workspaceId: string };
		result: GitControlBranches;
	};
	"git.control.status": {
		params: { workspaceId: string };
		result: GitControlStatus;
	};
	"git.control.log": {
		params: { workspaceId: string; limit?: number };
		result: GitControlLogEntry[];
	};
	"git.control.diff": {
		params: { workspaceId: string; path: string; staged?: boolean };
		result: GitControlDiff;
	};
	"git.control.stage": {
		params: { workspaceId: string; paths: string[] };
		result: GitControlStatus;
	};
	"git.control.unstage": {
		params: { workspaceId: string; paths: string[] };
		result: GitControlStatus;
	};
	"git.control.commit": {
		params: { workspaceId: string; message: string; amend?: boolean };
		result: GitControlCommitResult;
	};
	"git.control.suggestCommitMessage": {
		params: {
			workspaceId: string;
			systemPrompt?: string;
			model?: string;
			thinking?: string;
			extraParams?: Record<string, unknown>;
			acp?: WorkspaceAcpKickoff;
		};
		result: { message: string | null };
	};
	"git.control.fetch": {
		params: { workspaceId: string };
		result: { output: string };
	};
	"git.control.pull": {
		params: { workspaceId: string };
		result: { output: string };
	};
	"git.control.push": {
		params: { workspaceId: string };
		result: { output: string };
	};
	"git.control.createBranch": {
		params: { workspaceId: string; name: string; baseRef?: string };
		result: { output: string };
	};
	"git.control.switchBranch": {
		params: { workspaceId: string; name: string; carryChanges?: boolean };
		result: { output: string };
	};
	"git.control.getChangelists": {
		params: { workspaceId: string };
		result: GitChangelist[];
	};
	"git.control.setChangelists": {
		params: { workspaceId: string; lists: GitChangelist[] };
		result: GitChangelist[];
	};
	"git.control.showCommit": {
		params: { workspaceId: string; sha: string };
		result: { output: string; truncated: boolean; files: GitControlCommitFile[] };
	};
	"git.control.merge": {
		params: { workspaceId: string; branch: string; into?: string };
		result: GitControlOperationResult;
	};
	"git.control.abort": {
		params: { workspaceId: string };
		result: { output: string };
	};
	"git.control.revert": {
		params: { workspaceId: string; sha: string };
		result: GitControlOperationResult;
	};
	"git.control.cherryPick": {
		params: { workspaceId: string; sha: string };
		result: GitControlOperationResult;
	};
	"git.control.discard": {
		params: { workspaceId: string; paths: string[] };
		result: GitControlStatus;
	};
	"git.control.deleteBranch": {
		params: { workspaceId: string; name: string; force?: boolean };
		result: { output: string };
	};
	"git.control.renameBranch": {
		params: { workspaceId: string; name: string; newName: string };
		result: { output: string };
	};
	"git.control.removeWorktree": {
		params: { workspaceId: string; path: string };
		result: Ack;
	};
	"git.control.resetSoft": {
		params: { workspaceId: string };
		result: { output: string };
	};
	"git.control.stashList": {
		params: { workspaceId: string };
		result: GitControlStashEntry[];
	};
	"git.control.stashPush": {
		params: { workspaceId: string; message?: string };
		result: { output: string };
	};
	"git.control.stashPop": {
		params: { workspaceId: string; ref?: string };
		result: { output: string };
	};
	"git.control.stashDrop": {
		params: { workspaceId: string; ref: string };
		result: { output: string };
	};
	"debug.configs.list": {
		params: { workspaceId: string; currentFile?: string };
		result: {
			configs: DebugConfiguration[];
			configPath: string;
			adapters: DebugAdapterAvailability[];
			environment?: DebugEnvironmentInfo;
			activeSession: DebugSessionSnapshot | null;
			sessions?: DebugSessionSnapshot[];
			breakpoints: DebugBreakpoint[];
			output: DebugOutputEntry[];
			outputBySession?: Record<string, DebugOutputEntry[]>;
			resolvedAuto?: DebugConfiguration | null;
		};
	};
	"debug.configs.save": {
		params: { workspaceId: string; configs: DebugConfiguration[] };
		result: { configs: DebugConfiguration[]; configPath: string };
	};
	"debug.resolveAuto": {
		params: { workspaceId: string; currentFile?: string; mode?: DebugSessionMode };
		result: { config: DebugConfiguration | null };
	};
	"debug.breakpoints.list": {
		params: { workspaceId: string };
		result: { breakpoints: DebugBreakpoint[] };
	};
	"debug.breakpoints.set": {
		params: { workspaceId: string; breakpoints: DebugBreakpoint[] };
		result: { breakpoints: DebugBreakpoint[] };
	};
	"debug.run": {
		params: {
			workspaceId: string;
			configId?: string;
			configIds?: string[];
			all?: boolean;
			currentFile?: string;
		};
		result: { session: DebugSessionSnapshot; sessions?: DebugSessionSnapshot[] };
	};
	"debug.start": {
		params: {
			workspaceId: string;
			configId?: string;
			configIds?: string[];
			all?: boolean;
			currentFile?: string;
		};
		result: { session: DebugSessionSnapshot; sessions?: DebugSessionSnapshot[] };
	};
	"debug.stop": {
		params: { workspaceId: string; sessionId?: string; stopAll?: boolean };
		result: Ack;
	};
	"debug.restart": {
		params: { workspaceId: string; sessionId?: string };
		result: { session: DebugSessionSnapshot };
	};
	"debug.continue": { params: { workspaceId: string; sessionId?: string }; result: Ack };
	"debug.pause": { params: { workspaceId: string; sessionId?: string }; result: Ack };
	"debug.stepOver": { params: { workspaceId: string; sessionId?: string }; result: Ack };
	"debug.stepInto": { params: { workspaceId: string; sessionId?: string }; result: Ack };
	"debug.stepOut": { params: { workspaceId: string; sessionId?: string }; result: Ack };
	"debug.stackTrace": {
		params: { workspaceId: string; sessionId?: string };
		result: { frames: DebugStackFrame[] };
	};
	"debug.scopes": {
		params: { workspaceId: string; sessionId?: string; frameId: number };
		result: { scopes: DebugScope[] };
	};
	"debug.variables": {
		params: { workspaceId: string; sessionId?: string; variablesReference: number };
		result: { variables: DebugVariable[] };
	};
	"debug.evaluate": {
		params: {
			workspaceId: string;
			sessionId?: string;
			expression: string;
			frameId?: number;
			context?: "watch" | "repl" | "hover";
		};
		result: { result: string; type?: string; variablesReference: number };
	};
	"file.executables.state": {
		params: { workspaceId: string };
		result: FileExecutionContext;
	};
	"file.executables.rule.create": {
		params: { workspaceId: string; input: FileExecutableInput };
		result: FileExecutableUpdateResult;
	};
	"file.executables.rule.update": {
		params: { workspaceId: string; ruleId: string; patch: Partial<FileExecutableInput> };
		result: FileExecutableUpdateResult;
	};
	"file.executables.rule.delete": {
		params: { workspaceId: string; ruleId: string };
		result: { rules: FileExecutableRule[] };
	};
	"file.executables.detect": {
		params: { workspaceId: string; limit?: number };
		result: FileExecutableDetectionResult;
	};
	"file.executables.match": {
		params: { workspaceId: string; file: string };
		result: { matches: FileExecutableMatchResult[]; environment: FileExecutableEnvironment };
	};
	"file.executables.run": {
		params: {
			workspaceId: string;
			ruleId: string;
			file: string;
			placement?: "default" | "sandbox" | "host";
		};
		result: { run: FileExecutableRun; environment: FileExecutableEnvironment };
	};
	"file.executables.stop": {
		params: { workspaceId: string; runId?: string; stopAll?: boolean };
		result: Ack;
	};
	"file.executables.output.clear": {
		params: { workspaceId: string; runId?: string };
		result: Ack;
	};
	"file.executables.analyze": {
		params: {
			workspaceId: string;
			prompt: string;
			acp?: AcpModelSelection;
			model?: string;
			thinking?: string;
			extraParams?: Record<string, unknown>;
		};
		result: { job: FileExecutablePromptJob; rules: FileExecutableRule[] };
	};
	"file.executables.analyze.start": {
		params: {
			workspaceId: string;
			prompt: string;
			acp?: AcpModelSelection;
			model?: string;
			thinking?: string;
			extraParams?: Record<string, unknown>;
		};
		result: { job: FileExecutablePromptJob };
	};
	"file.executables.analyze.cancel": {
		params: { workspaceId: string; jobId: string };
		result: Ack;
	};
	"acp.session.list": { params: { workspaceId: string }; result: AcpSessionSummary[] };
	"acp.session.get": {
		params: { workspaceId: string; sessionId: string };
		result: AcpSessionSnapshot;
	};
	"acp.session.create": {
		params: { workspaceId: string; clientId: string };
		result: AcpSessionSnapshot;
	};
	"acp.session.resume": {
		params: { workspaceId: string; sessionId: string };
		result: AcpSessionSnapshot;
	};
	"acp.session.prompt": {
		params: { workspaceId: string; sessionId: string; text: string; images?: ImageContent[] };
		result: Ack;
	};
	"acp.session.cancel": {
		params: { workspaceId: string; sessionId: string };
		result: Ack;
	};
	"acp.session.delete": {
		params: { workspaceId: string; sessionId: string };
		result: Ack;
	};
	"acp.permission.reply": {
		params: { workspaceId: string; sessionId: string; requestId: string; optionId: string };
		result: Ack;
	};
	"acp.interaction.reply": {
		params: { workspaceId: string; sessionId: string } & AcpInteractionReply;
		result: Ack;
	};
	"acp.session.setMode": {
		params: { workspaceId: string; sessionId: string; modeId: string };
		result: Ack;
	};
	"acp.session.setConfigOption": {
		params: { workspaceId: string; sessionId: string; configId: string; value: string };
		result: Ack;
	};
	"runs.list": {
		params: { projectId: string };
		result: RunListResult;
	};
	"runs.get": {
		params: { id: string; scope: RunScope; projectId?: string };
		result: RunDefinition;
	};
	"runs.save": {
		params: {
			id?: string;
			title: string;
			description: string;
			scope: RunScope;
			projectId?: string;
			environment: RunEnvironment;
			tag: string;
			script: string;
			envText?: string;
			paramsSchema?: RunParamsSchema | null;
			subScripts?: RunSubScript[];
			reportConfig?: RunReportConfig | null;
		};
		result: RunDefinition;
	};
	"runs.updateEnv": {
		params: { id: string; scope: RunScope; projectId?: string; envText: string };
		result: RunDefinition;
	};
	"runs.delete": {
		params: { id: string; scope: RunScope; projectId?: string };
		result: Ack;
	};
	"runs.execute": {
		params: {
			id: string;
			scope: RunScope;
			projectId?: string;
			workspaceId: string;
			subScriptId?: string;
			params?: Record<string, string | number | boolean | null>;
		};
		result: RunExecutionRecord;
	};
	"runs.stop": {
		params: { executionId: string };
		result: Ack;
	};
	"runs.history": {
		params: { id: string; scope: RunScope; projectId?: string };
		result: RunExecutionRecord[];
	};
	"runs.generate": {
		params: {
			projectId: string;
			workspaceId: string;
			title: string;
			instruction: string;
			environment: RunEnvironment;
			scope: RunScope;
			tag: string;
			model?: string;
			thinking?: string;
			acpSelection?: AcpModelSelection;
			attachments?: RunAttachment[];
			draftId?: string;
			feedback?: string;
		};
		result: { draftId: string };
	};
	"runs.draft.get": {
		params: { draftId: string };
		result: RunDraft | null;
	};
	"runs.draft.discard": {
		params: { draftId: string };
		result: Ack;
	};
}

/** Payload of the `mcp.status` channel: one per-session snapshot per publish. */
export type McpStatusPayload = McpStatusSnapshot;
export type AcpEventPayload = AcpSessionEvent;
export type FileExecutableEventPayload = FileExecutableEvent;

export type WsMethodName = SameUnion<
	keyof WsMethodMap,
	(typeof WS_METHODS)[keyof typeof WS_METHODS]
>;
export type WsParams<M extends WsMethodName> = WsMethodMap[M]["params"];
export type WsResult<M extends WsMethodName> = WsMethodMap[M]["result"];

export interface WsRequest<M extends WsMethodName = WsMethodName> {
	id: string;
	method: M;
	params: WsParams<M>;
	sessionId?: string;
}

export interface WsAck {
	ack: string[];
}

export interface WsResume {
	resume: string[];
}

export type WsClientMessage = WsRequest | WsAck | WsResume;

export const WS_MAX_FRAME_BYTES = 16 * 1024 * 1024;

export type WsErrorCode =
	| "UNKNOWN_COMMIT"
	| "PUSH_AUTH_FAILED"
	| "NOT_GIT"
	| "ALREADY_OPEN"
	| "PROJECT_BOOTSTRAPPING"
	| "PROJECT_CLONE_INVALID"
	| "PROJECT_CLONE_FAILED"
	| "PROJECT_CLONE_CLEANUP_FAILED"
	| "SUBAGENT_TRANSCRIPT_NOT_FOUND"
	| "RESOURCE_UNAVAILABLE"
	| "STALE_VIEW"
	| "SCOPE_IMMUTABLE"
	| "RANGE_INVALID"
	| "RECEIPT_UNKNOWN"
	| "UNSUPPORTED_CHANGE"
	| "LOGIN_NOT_OWNER"
	| "MCP_CONFIG_INVALID"
	| "MCP_PATH_UNSAFE"
	| "MCP_HANDLED_ELSEWHERE"
	| "SURVEY_UNAVAILABLE"
	| "SURVEY_CHANGED"
	| "SURVEY_INVALID"
	| "SURVEY_NOT_SENT"
	| "PACKAGE_SOURCE_INVALID"
	| "PACKAGE_OFFLINE"
	| "PACKAGE_UNTRUSTED"
	| "PACKAGE_UNKNOWN"
	| "PACKAGE_INSTALL_FAILED"
	| "PACKAGE_NOT_FOUND"
	| "PACKAGE_REGISTRY_UNREACHABLE"
	| "PACKAGE_INSTALLED_UNLISTED"
	| "PACKAGE_REMOVE_FAILED"
	| "PACKAGE_UPDATE_FAILED"
	| "PACKAGE_SETTINGS_WRITE_FAILED"
	| "EXTENSION_SCOPE_UNSUPPORTED"
	| "EXTENSION_UI_UNSUPPORTED"
	| "EXTENSION_UNKNOWN"
	| "EXTENSIONS_FILE_INVALID"
	| "EXTENSION_CATALOG_OFFLINE"
	| "EXTENSION_CATALOG_UNREACHABLE"
	| "EXTENSION_CATALOG_INVALID"
	| "CACHE_WARMING_WRITE_FAILED"
	| "REQUEST_REPLAY_OVERFLOW"
	| "INSTALLED_FONTS_UNAVAILABLE"
	| "GIT_TIMEOUT"
	| "WORKTREE_ADD_FAILED"
	| "WORKTREE_CHECKOUT_FAILED"
	| "WORKTREE_CHECKOUT_STALLED"
	| "WORKSPACE_PATH_TAKEN"
	| "WORKSPACE_REMOVING"
	| "FILE_TOO_LARGE"
	| "COPY_TOO_LARGE"
	| "ENTRY_CHANGED"
	| "ENTRY_EXISTS"
	| "MOVE_ACROSS_DEVICES"
	| "ARTIFACT_UNKNOWN"
	| "CHATS_CONTAINER"
	| "CHAT_WORKSPACE"
	| "CHATS_STORE_UNAVAILABLE"
	| "NOT_A_CHAT"
	| "CHAT_HAS_SESSION"
	| "CHAT_DELETING"
	| "CHAT_DELETION_PENDING"
	| "CONTINUATION_UNKNOWN"
	| "CONTINUATION_IN_FLIGHT"
	| "TEXT_SEARCH_TIMEOUT"
	| "TEXT_SEARCH_FAILED"
	| "FRAME_TOO_LARGE"
	| "KEYBINDINGS_INVALID"
	| "PROJECTS_FOLDER_INVALID"
	| "WORKTREE_DIRECTORY_INVALID"
	| "PROJECT_NOT_REPOSITORY"
	| "TEMPLATE_EXISTS"
	| "SKILL_EXISTS"
	| "FILE_EXECUTABLE_INVALID"
	| "FILE_EXECUTABLE_UNKNOWN"
	| "SERVER_FALLBACK_NOT_USED"
	| "SERVER_FALLBACK_STILL_ON"
	| "EXTENSION_DISABLED"
	| "UNKNOWN_EXTENSION_QUERY"
	| "SPEECH_MODEL_ALIAS_FAILED"
	| SpeechErrorCode;

export type WsErrorDetail = { reason: string; params?: Record<string, string | number> };

export interface WsErrorReasons {
	PROJECT_CLONE_INVALID:
		| "url-required"
		| "url-invalid"
		| "url-local-path"
		| "url-protocol"
		| "url-credentials"
		| "url-path-missing"
		| "url-file-remote"
		| "parent-required"
		| "parent-not-folder"
		| "name-required"
		| "name-invalid"
		| "destination-exists"
		| "depth-invalid"
		| "operation-invalid"
		| "operation-running";
	PROJECT_CLONE_FAILED: "parent-create-failed" | "destination-changed";
	NOT_GIT: "not-repository";
}

export type WsErrorDetailFor<C extends WsErrorCode> = C extends keyof WsErrorReasons
	? WsErrorDetail & { reason: WsErrorReasons[C] }
	: never;

export interface WsResponse {
	id: string;
	ok: boolean;
	result?: unknown;
	error?: string;
	errorCode?: WsErrorCode;
	errorDetail?: WsErrorDetail;
}

export interface WsPush {
	channel: WsChannel;
	data: unknown;
}

export type WsServerMessage = WsResponse | WsPush;
