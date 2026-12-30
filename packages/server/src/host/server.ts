import { createHash, randomUUID } from "node:crypto";
import { join, normalize } from "node:path";
import type {
	AcpAuthStatusEvent,
	AcpAuthTerminalEvent,
	AcpSessionEvent,
	HostPlatform,
	HostUpdateNotice,
	ServerWelcome,
	SessionCreatedPayload,
	SessionDeletedPayload,
	SessionStateRecord,
	TerminalTabsPush,
	WorkspaceFsChangedPayload,
	WsChannel,
	WsResponse,
} from "@thinkrail/contracts";
import {
	ACP_AUTH_PROTOCOL_VERSION,
	ACP_PROTOCOL_VERSION,
	ANDROID_STREAM_PROTOCOL_VERSION,
	ARTIFACTS_PROTOCOL_VERSION,
	BROWSER_DEVTOOLS_PROTOCOL_VERSION,
	CHAT_ATTACHMENTS_ROUTE,
	CONTINUATION_PROTOCOL_VERSION,
	EXTENSION_ASSETS_ROUTE,
	FEEDBACK_SURVEY_PROTOCOL_VERSION,
	FILE_EXECUTABLES_PROTOCOL_VERSION,
	FONTS_PROTOCOL_VERSION,
	GITHUB_STAR_PROTOCOL_VERSION,
	IMAGES_ROUTE,
	INSTALLED_EXTENSIONS_PROTOCOL_VERSION,
	LOCALES_PROTOCOL_VERSION,
	MCP_PROTOCOL_VERSION,
	PI_PACKAGES_PROTOCOL_VERSION,
	PROTOCOL_VERSION,
	RUNS_PROTOCOL_VERSION,
	SANDBOX_TERMINAL_PROTOCOL_VERSION,
	SPEECH_PROTOCOL_VERSION,
	SPEECH_SOCKET_ROUTE,
	TEXT_SEARCH_PROTOCOL_VERSION,
	TOOL_SYNC_PROTOCOL_VERSION,
	USER_FONTS_ROUTE,
	USER_THEMES_PROTOCOL_VERSION,
	WORKSPACE_CREATION_PROTOCOL_VERSION,
	WORKSPACE_VIEW_ROUTE,
	WS_CHANNELS,
	WS_MAX_FRAME_BYTES,
} from "@thinkrail/contracts";
import { errorCodeOf, errorDetailOf } from "@thinkrail/shared/codedError";
import { WORKSPACE_CONTEXT_DIR } from "@thinkrail/shared/paths";
import { AcpSessionManager, probeClaudeCliStatus } from "../acp";
import {
	admissionContextFor,
	bumpPackageSwitchGeneration,
	cancelAllMcpProbes,
	cancelMcpProbesOwnedBy,
	disposeAllSessions,
	getSessionAttribution,
	getSessionWorkspaceId,
	HOST_BUILTIN_EXTENSION_NAMES,
	HOST_INLINE_FACTORIES,
	handlePiSettingsFileChanged,
	handleProjectPiSettingsChanged,
	initializeSessionStates,
	isProjectSkillPath,
	listEffectiveMcpServerConfigs,
	listSkillCatalog,
	liveSessionIdsOf,
	mayHoldProjectSkills,
	mcpPolicyOf,
	piNpmCommand,
	piTrustsProjectPath,
	primeProjectPiSettings,
	primeUserPiSettings,
	publishPiPackagesChanged,
	reconcileMcpSessions,
	refreshAgentReviewTool,
	refreshExtensionTools,
	refreshInstalledExtensions,
	refreshSkillAdmission,
	refreshSubagentConcurrency,
	refreshSubagentTools,
	runDraftGenerationWithAgent,
	runExecutableAnalysisWithAgent,
	sessionImageSource,
	setAgentReviewEnabledResolver,
	setContinueToolHost,
	setDisabledExtensionsResolver,
	setDisabledPackagesResolver,
	setExtensionSettingsResolver,
	setExtUiDialogRouter,
	setExtUiPublisher,
	setMcpLoginPublisher,
	setMcpPolicyResolver,
	setMcpStatusPublisher,
	setMcpToolGrantWriter,
	setMcpTransportResolver,
	setModelListingPublisher,
	setModelsFilePublisher,
	setModelsJsonPublisher,
	setPiPackagesPublisher,
	setProjectToolsHost,
	setRequestReviewHandler,
	setReviewCommentHandler,
	setSandboxToolsHost,
	setSessionBashResolver,
	setSessionCreatedPublisher,
	setSessionDeletedPublisher,
	setSessionProjectResolver,
	setSessionPublisher,
	setSessionResourcesPublisher,
	setSessionStatePublisher,
	setSessionToolsResolver,
	setSkillAdmissionResolver,
	setSpecsEnabledResolver,
	setSubagentConcurrencyResolver,
	setSubagentEnabledResolver,
	setSubagentsEnabledResolver,
	setTitleToolHost,
	setToolRevealPublisher,
	settleCredentialWritesForShutdown,
	settleSessionsForShutdown,
	setWorkspaceToolsHost,
	watchUserMcpConfig,
} from "../agent";
import { setRunsToolsManager } from "../agent/runsTools";
import {
	type AnalyticsOptions,
	initializeAnalytics,
	reportError,
	shutdownAnalytics,
	startAttributionClaim,
	surveyEndpoint,
	track,
} from "../analytics";
import {
	setAndroidFramePublisher,
	setAndroidLogPublisher,
	setAndroidStatusPublisher,
	stopAndroidEmulatorManager,
} from "../android";
import {
	checkArtifactFiles,
	noteArtifactPathsChanged,
	observeArtifactSessionEvent,
	setArtifactsPublisher,
} from "../artifacts";
import {
	cancelAllLogins,
	detectAccounts,
	setAntigravityChangedPublisher,
	setJbcentralAppliedPublisher,
	setJbcentralChangedPublisher,
	setLoginPublisher,
	setLogoutPublisher,
	setOpencodeChangedPublisher,
	stopJbcentralRuntime,
} from "../auth";
import { forgetOpenBranchReview } from "../branch-review";
import {
	browserEngineCdpEndpoint,
	setBrowserPublisher,
	setBrowserRealtimePublishers,
	setSandboxBrowserResolver,
	stopBrowserEngine,
} from "../browser";
import { disconnectAllDatabases } from "../database";
import {
	closeAllDebugSessions,
	setDebugEnvironmentResolver,
	setDebugPrepareResolver,
	setDebugPublisher,
	setDebugSandboxResolver,
	setRunSpawnResolver,
} from "../debug";
import {
	setFileExecutableAnalysisRunner,
	setFileExecutableBrowserEnvResolver,
	setFileExecutableEnvironmentResolver,
	setFileExecutablePublisher,
	setFileExecutableSpawnResolver,
} from "../executables";
import {
	artifactTools,
	installedExtensions,
	loadServerDescriptor,
	setArtifactFileCheck,
	startInstalledExtensions,
} from "../extensions";
import {
	configureSurveySource,
	redeliverInvitation,
	refreshInAppSurvey,
	releaseInvitation,
	setFeedbackPublisher,
	setGithubStarPublisher,
} from "../feedback";
import { watchUserFonts } from "../fonts";
import { ignoredPaths } from "../git";
import { forgetImageSession, resetImages, serveImage, setImageSource } from "../images";
import { watchLocalLocales } from "../locales";
import { logger, observeLoggedErrors } from "../log";
import {
	closeAllIndexDbs,
	setCodeIndexStatusPublisher,
	setDiagnosticsPublisher,
	startAllProjectsIndexing,
	stopAllLspServers,
} from "../lsp";
import { dataDir, loadWorkspaces } from "../persistence";
import {
	getProjects,
	grantProjectMcpTool,
	listProjects,
	listRecentProjects,
	openProject,
	refreshRecentProjectFolders,
	setPiTrustSeed,
	setProjectPathGuard,
	setProjectPublisher,
} from "../projects";
import { reanchorWorkspace, resolveCommentFromAgent, setReviewPublisher } from "../reviews";
import { RunsManager } from "../runs";
import {
	closeAllSandboxTerminals,
	hostMatchesAllowlist,
	looksLikeBrowserAutomation,
	normalizeSandboxHost,
	normalizeSandboxLinkAlias,
	normalizeSandboxPrivateCidr,
	resetSandboxManager,
	SandboxBashOperations,
	SandboxExtensionHost,
	sandboxContainerName,
	sandboxEnv,
	sandboxFileOperations,
	sandboxInspectorUrl,
	sandboxManager,
	sandboxMcpTransport,
	sandboxRunSpawn,
	sandboxServiceLinkHost,
	sandboxTerminalPty,
	setSandboxTerminalPublisher,
} from "../sandbox";
import { getConfig, setSettingsPublisher } from "../settings";
import {
	createSpeechRelay,
	initSpeech,
	type SpeechRelay,
	setSpeechPublisher,
	speechStatus,
	stopEngine,
	stopSpeechInstall,
} from "../speech";
import { stopAllTunnels } from "../ssh";
import { serveStudioMedia } from "../studio";
import { setSandboxUsageProvider } from "../system";
import {
	clearTerminalClient,
	closeAllTerminals,
	persistTerminalSessions,
	resumeClientTerminals,
	reviveTerminalSessions,
	setTerminalPublisher,
	setTerminalSpawnResolver,
	setTerminalTabsPublisher,
} from "../terminal";
import { watchUserThemes } from "../themes";
import { isTodoToolEnd, maybeAttachChangeArtifacts } from "../todos";
import { setTurnPublisher, TurnTracker } from "../turns";
import {
	ensureWatch,
	setIgnoredPathsResolver,
	setRepoMetaPublisher,
	setSkillPathClassifier,
	setWatchPublisher,
	setWatchStartedPublisher,
	stopAllWatches,
} from "../watch";
import {
	creationOwnsPath,
	ensureChatsContainer,
	getWorkspace,
	interruptWorkspaceCreations,
	isChatsContainer,
	isChatsContainerId,
	isChatWorkspaceId,
	listAllWorkspaceRecords,
	recordWorkspaceHead,
	replayPendingHandoffs,
	seedWorkspaceHead,
	setChatPublishers,
	setWorkspaceCreationHandoff,
	setWorkspaceCreationPublisher,
	setWorkspacePublisher,
	setWorktreeDirectoryResolver,
	stopWorkspaceCreations,
	syncWorkspaceBranch,
	type WorkspaceLifecycleEvent,
} from "../workspaces";
import { AbandonmentReporter } from "./abandonmentReporter";
import {
	ACP_MCP_ROUTE_PREFIX,
	buildAcpMcpServers,
	getOrCreateSessionToken,
	handleAcpMcpRequest,
	setAcpSkillsResolver,
	setAcpSuggestionsRecorder,
	setAcpTitleHandler,
} from "./acpMcpBridge";
import { setAcpSessionWorkspaceResolver } from "./acpSessionWorkspace";
import { createArtifactEventMapper } from "./artifactEvents";
import { serveChatAttachments } from "./attachments";
import { seesChats } from "./chats";
import { continueToolHost, observeContinuation, setContinuationPublisher } from "./continuations";
import { serveExtensionAsset } from "./extensionRoutes";
import {
	BLOB_PREFIX,
	FILES_PREFIX,
	serveBlob,
	serveWorktreeFile,
	serveWorktreeView,
} from "./fileRoutes";
import { serveUserFonts } from "./fontRoutes";
import { setFsNudgePublisher } from "./fsNudge";
import { applyGitCeiling } from "./gitCeiling";
import {
	handleRequest,
	releaseDisabledExtensionQueries,
	requestErrorReport,
	requestMethodDiagnostic,
	setHostRunsManager,
	setWorkspaceCreationAcp,
	workspaceCreationHandoff,
} from "./handlers";
import { HeldSnapshots, terminalsMayResume } from "./heldSnapshots";
import { initializeHostRuntime } from "./hostRuntime";
import { provisionInitialTerminal } from "./initialTerminal";
import { trackLoginOutcome } from "./loginAnalytics";
import {
	additionalCapture,
	applyAdditionalAnalyticsSettings,
	captureReviewCommentResolved,
	initialAdditionalAnalyticsEnabled,
	observeCurrentSetup,
	setupObservation,
} from "./productAnalytics";
import { projectToolsHost } from "./projectTools";
import {
	heaviestReplayMethod,
	type ReplayLoad,
	RequestAbandonedError,
	RequestReplayCache,
	RequestReplayOverflowError,
} from "./requestReplayCache";
import {
	installRequestReviewSeam,
	maybeAutoReReview,
	setReviewFailedPublisher,
} from "./requestReview";
import { runObservation } from "./runAnalytics";
import { sandboxTargetForWorkspace } from "./sandboxTarget";
import { hostSearch, setSearchTextPublisher } from "./search";
import {
	REVIEW_REFRESH_INTERVAL_MS,
	refreshOpenProjectReviews,
	refreshReviewAfterAgentSettled,
	stampSessionActivity,
} from "./settledLifecycle";
import { type SlowConsumerError, sendOrQuarantine, settleSlowConsumer } from "./socketSend";
import { resolveSubagentMaxConcurrent, resolveSubagentsEnabled } from "./subagentPolicy";
import { taskObservation } from "./taskAnalytics";
import {
	BACKPRESSURE_RECONCILE_MS,
	drainedClientKeys,
	terminalDeliveryForSendStatus,
} from "./terminalSend";
import { applyAgentTitle, titleToolHost } from "./titleTool";
import { markClientStale, reconcilePendingReviewsOnBoot } from "./todoReview";
import { workspaceToolsHost } from "./workspaceTools";

export interface CreateServerOptions {
	port?: number;
	host?: string;
	staticDir?: string;
	projectPath?: string;
	appVersion?: string;
	analytics?: Pick<
		AnalyticsOptions,
		| "channel"
		| "build"
		| "posthogApiKey"
		| "posthogHost"
		| "appRoot"
		| "remapBase"
		| "mute"
		| "env"
		| "fetchImpl"
		| "openExternal"
		| "attributionEndpoint"
		| "attributionFetch"
		| "attributionSleep"
		| "attributionSchedule"
		| "attributionRequestTimeoutMs"
		| "attributionDeadlineMs"
	>;
	hostUpdate?: {
		intervalMs: number;
		check(): Promise<HostUpdateNotice | null>;
		run(): Promise<void>;
	};
	outboundBufferLimitBytes?: number;
}

export interface RunningServer {
	readonly port: number;
	startAttributionClaim: () => void;
	stop: () => void;
	shutdown: () => Promise<void>;
}

interface SocketData {
	clientKey: string;
	protocolVersion: number;
	/** Present only on a `/speech` socket, which bypasses the JSON request wire entirely. */
	speech?: SpeechRelay;
	speechSocket?: true;
	slowSince?: number;
	held?: HeldSnapshots;
}

const CLIENT_REPLAY_RETENTION_MS = 60_000;
const WS_OUTBOUND_BUFFER_LIMIT_BYTES = 256 * 1024 * 1024;
const RECENT_FOLDER_CHECK_BUDGET_MS = 250;

const log = logger("host");

const isRequestId = (id: unknown): id is string => typeof id === "string";

const artifactSessionEvent = createArtifactEventMapper(() => {
	const disabled = new Set(getConfig().disabledExtensions);
	return artifactTools((name) => disabled.has(name));
});

const onScratchDirPath = (path: string) =>
	path === WORKSPACE_CONTEXT_DIR ||
	WORKSPACE_CONTEXT_DIR.startsWith(`${path}/`) ||
	path.startsWith(`${WORKSPACE_CONTEXT_DIR}/`);

function formatReplayLoad(load: ReplayLoad): string {
	const occupancy = ({ pending, settled, abandoned }: ReplayLoad[string]) =>
		pending + settled + abandoned;
	return Object.entries(load)
		.sort(([, a], [, b]) => occupancy(b) - occupancy(a))
		.map(
			([method, { pending, settled, abandoned }]) =>
				`${method} ${pending} pending/${settled} settled/${abandoned} abandoned`,
		)
		.join(", ");
}

function failureReply(id: string, err: unknown): string {
	const code = errorCodeOf(err);
	const detail = errorDetailOf(err);
	return JSON.stringify({
		id,
		ok: false,
		error: err instanceof Error ? err.message : String(err),
		...(code ? { errorCode: code } : {}),
		...(detail ? { errorDetail: detail } : {}),
	} satisfies WsResponse);
}

const warnSlowConsumer = (message: string, error: SlowConsumerError): void =>
	log.warn(message, error);

function clientProtocolVersion(value: string | null): number {
	const parsed = Number(value);
	return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function sameHostUpdateRelease(
	current: HostUpdateNotice | undefined,
	next: HostUpdateNotice,
): boolean {
	return (
		current !== undefined &&
		current.currentVersion === next.currentVersion &&
		current.availableVersion === next.availableVersion &&
		current.channel === next.channel
	);
}

export async function createServer(options: CreateServerOptions = {}): Promise<RunningServer> {
	applyGitCeiling();
	process.env.THINKRAIL_DATA_DIR = dataDir();
	try {
		ensureChatsContainer();
	} catch (error) {
		log.warn(`chats without a project are unavailable: ${String(error)}`);
	}
	await initializeHostRuntime();
	getConfig();
	setPiTrustSeed(piTrustsProjectPath);
	const sandbox = sandboxManager();
	setSandboxUsageProvider((workspaceId) => sandbox.usages(workspaceId));
	setSessionBashResolver((workspaceId, cwd) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target || cwd !== target.worktreePath) return null;
		const mode = sandbox.modeFor(target);
		if (mode === "off") return null;
		return new SandboxBashOperations(sandbox, target, mode);
	});
	setSessionToolsResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target) return null;
		const mode = sandbox.modeFor(target);
		if (mode === "off") return null;
		const files = sandboxFileOperations(target.worktreePath);
		return {
			read: { operations: files.read },
			write: { operations: files.write },
			edit: { operations: files.edit },
			grep: { operations: files.grep },
			find: { operations: files.find },
			ls: { operations: files.ls },
			bash: { operations: new SandboxBashOperations(sandbox, target, mode) },
		};
	});
	setRunSpawnResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target) return null;
		const mode = sandbox.modeFor(target);
		if (mode === "off") return null;
		return sandboxRunSpawn(sandbox, target);
	});
	setDebugEnvironmentResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target) return null;
		const mode = sandbox.modeFor(target);
		if (mode === "off") {
			return {
				kind: "host",
				sandboxMode: "off",
				runSupported: true,
				debugSupported: true,
				note: "Sandbox is off for this workspace: Run and Debug execute on the host PATH.",
			};
		}
		const environment = sandbox.environmentForWorkspace(workspaceId);
		const container = environment ? sandboxContainerName(environment) : undefined;
		const ready = Boolean(environment?.ingressPort);
		return {
			kind: "sandbox",
			sandboxMode: mode,
			...(container ? { container } : {}),
			runSupported: true,
			debugSupported: ready,
			note: ready
				? "Run executes through docker exec; Debug runs DAP adapters and V8 Inspector inside the sandbox through the ingress proxy. PHP DBGp still needs an adapterCommand."
				: "Sandbox is active but no running environment with an ingress port exists yet; the first launch starts it on demand.",
		};
	});
	setDebugPrepareResolver(async (workspaceId, mode) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target) return;
		if (sandbox.modeFor(target) === "off") return;
		if (mode === "run") return;
		await sandbox.ensureEnvironment(target);
	});
	setFileExecutableEnvironmentResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		const enabled = target ? sandbox.modeFor(target) !== "off" : false;
		if (!target || !enabled) {
			return {
				workspaceId,
				sandboxActive: false,
				sandboxReady: false,
				defaultPlacement: "host",
				note: "Sandbox is off for this workspace: file executables run on the host by default.",
			};
		}
		const mode = sandbox.modeFor(target);
		const environment = sandbox.environmentForWorkspace(workspaceId);
		const ready = environment?.state === "running" || environment?.state === "idle";
		return {
			workspaceId,
			sandboxActive: true,
			sandboxReady: ready,
			sandboxMode: mode,
			...(environment ? { container: sandboxContainerName(environment) } : {}),
			defaultPlacement: "sandbox",
			note: ready
				? "Sandbox is active: file executables run inside it by default; pick Host on a run to execute outside."
				: "Sandbox is active but not running yet; the first sandbox run starts it on demand. Host can still be chosen explicitly.",
		};
	});
	setFileExecutableSpawnResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target) return null;
		const mode = sandbox.modeFor(target);
		if (mode === "off") return null;
		return {
			sandbox: async (options) => {
				const environment = await sandbox.ensureEnvironment(target);
				if (!environment) throw new Error("This workspace is not sandboxed.");
				const env = sandboxEnv(process.env, options.env);
				const proc = await sandbox.spawn(
					environment.id,
					["bash", "-lc", options.command],
					options.cwd,
					{
						env,
					},
				);
				return {
					stdout: proc.stdout as ReadableStream<Uint8Array>,
					stderr: proc.stderr as ReadableStream<Uint8Array>,
					exited: proc.exited,
					kill: () => proc.kill(),
				};
			},
		};
	});
	setFileExecutableBrowserEnvResolver(async (workspaceId, placement, context) => {
		const fingerprint = `${context.command}\n${context.file}\n${context.ruleName}`;
		if (!looksLikeBrowserAutomation(fingerprint)) return null;
		const target = sandboxTargetForWorkspace(workspaceId);
		const mode = target ? sandbox.modeFor(target) : "off";
		if (placement === "sandbox" && target && mode !== "off") {
			const environment = await sandbox.ensureEnvironment(target);
			if (!environment) return null;
			const browser = await sandbox.browser(environment.id, workspaceId);
			const url = browser.containerUrl;
			return {
				env: {
					THINKRAIL_BROWSER_CDP_URL: url,
					PLAYWRIGHT_MCP_CDP_ENDPOINT: url,
					THINKRAIL_BROWSER_PLACEMENT: "sandbox",
				},
				release: browser.close,
			};
		}
		const endpoint = await browserEngineCdpEndpoint(workspaceId);
		return {
			env: {
				THINKRAIL_BROWSER_CDP_URL: endpoint.httpUrl,
				PLAYWRIGHT_MCP_CDP_ENDPOINT: endpoint.httpUrl,
				THINKRAIL_BROWSER_PLACEMENT: endpoint.placement,
			},
		};
	});
	setFileExecutablePublisher((event) => {
		publishScoped(WS_CHANNELS.fileExecutablesEvent, event, { workspaceId: event.workspaceId });
	});
	setFileExecutableAnalysisRunner((workspaceId, request) =>
		runExecutableAnalysisWithAgent(workspaceId, request, getWorkspace(workspaceId).worktreePath),
	);
	setSandboxBrowserResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target || sandbox.modeFor(target) === "off") return null;
		return async () => {
			const environment = await sandbox.ensureEnvironment(target);
			if (!environment) throw new Error("The sandbox browser needs a sandboxed workspace.");
			try {
				return await sandbox.browser(environment.id, workspaceId);
			} catch (error) {
				logger("host").warn("sandbox browser failed", error);
				throw error;
			}
		};
	});
	setDebugSandboxResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target) return null;
		const mode = sandbox.modeFor(target);
		if (mode === "off") return null;
		const environment = sandbox.environmentForWorkspace(workspaceId);
		if (!environment?.ingressPort) return null;
		const ingressPort = environment.ingressPort;
		return {
			container: sandboxContainerName(environment),
			ingressPort,
			spawn: (cmd, options) =>
				sandbox.spawn(environment.id, cmd, options.cwd, { env: sandboxEnv(options.env) }),
			inspectorUrl: (url) => sandboxInspectorUrl(url, ingressPort),
			tcpBridge: (port) => sandbox.tcpBridge(environment.id, port),
		};
	});
	setTerminalSpawnResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target || sandbox.modeFor(target) === "off") return null;
		return (size) => sandboxTerminalPty(sandbox, target, size);
	});
	const {
		port = 24242,
		host = "localhost",
		staticDir,
		projectPath,
		appVersion,
		analytics,
		hostUpdate,
		outboundBufferLimitBytes = WS_OUTBOUND_BUFFER_LIMIT_BYTES,
	} = options;

	setSessionProjectResolver((workspaceId) => {
		try {
			return getWorkspace(workspaceId).projectId;
		} catch {
			return null;
		}
	});
	await initializeSessionStates(
		loadWorkspaces().map((workspace) => ({
			id: workspace.id,
			projectId: workspace.projectId,
			cwd: workspace.worktreePath,
		})),
	);

	setImageSource(sessionImageSource);
	const sockets = new Map<string, Bun.ServerWebSocket<SocketData>>();
	const reapTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const requestReplays = new RequestReplayCache<string>();
	const abandonmentReports = new AbandonmentReporter(log, (method) =>
		reportError(new RequestAbandonedError(), requestErrorReport(method)),
	);
	const terminalBackpressured = new Set<string>();
	let hostUpdateNotice: HostUpdateNotice | undefined;
	let hostUpdateTimer: ReturnType<typeof setInterval> | undefined;
	const reviewRefreshTimer = setInterval(
		() =>
			void refreshOpenProjectReviews().catch(() =>
				log.warn("periodic settled lifecycle refresh failed"),
			),
		REVIEW_REFRESH_INTERVAL_MS,
	);
	reviewRefreshTimer.unref?.();
	let hostUpdateActive = hostUpdate !== undefined;
	let hostUpdateChecking = false;
	let requestHostUpdate = (): void => {
		throw new Error("Host update is unavailable.");
	};
	let stopping = false;
	let shutdownPromise: Promise<void> | undefined;
	let acpSessions: AcpSessionManager | undefined;

	const armClientReap = (clientKey: string): void => {
		reapTimers.set(
			clientKey,
			setTimeout(() => {
				reapTimers.delete(clientKey);
				if (sockets.has(clientKey)) return;
				acpSessions?.cleanupClient(clientKey);
				if (!requestReplays.clearClient(clientKey)) {
					armClientReap(clientKey);
					return;
				}
				clearTerminalClient(clientKey);
				releaseInvitation(clientKey);
				cancelMcpProbesOwnedBy(clientKey);
				hostSearch().forgetClient(clientKey);
			}, CLIENT_REPLAY_RETENTION_MS),
		);
	};

	const server = Bun.serve<SocketData, never>({
		port,
		hostname: host,
		async fetch(req, srv) {
			const url = new URL(req.url);
			if (url.pathname === "/ws") {
				const clientKey = url.searchParams.get("client") ?? `anon-${randomUUID()}`;
				const protocolVersion = clientProtocolVersion(url.searchParams.get("protocol"));
				await refreshRecentProjectFolders(RECENT_FOLDER_CHECK_BUDGET_MS);
				return srv.upgrade(req, { data: { clientKey, protocolVersion } })
					? undefined
					: new Response("ws upgrade failed", { status: 400 });
			}
			if (url.pathname === SPEECH_SOCKET_ROUTE) {
				const protocolVersion = clientProtocolVersion(url.searchParams.get("protocol"));
				if (protocolVersion < SPEECH_PROTOCOL_VERSION) {
					return new Response("speech needs a newer client", { status: 400 });
				}
				const clientKey = url.searchParams.get("client") ?? `anon-${randomUUID()}`;
				return srv.upgrade(req, { data: { clientKey, protocolVersion, speechSocket: true } })
					? undefined
					: new Response("ws upgrade failed", { status: 400 });
			}
			if (url.pathname === "/health") {
				return new Response("ok");
			}
			if (url.pathname.startsWith(ACP_MCP_ROUTE_PREFIX)) {
				return handleAcpMcpRequest(req, url.pathname);
			}
			if (url.pathname.startsWith(IMAGES_ROUTE)) {
				return req.method === "GET" || req.method === "HEAD"
					? serveImage(url.pathname)
					: new Response("method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
			}
			if (url.pathname.startsWith(FILES_PREFIX)) {
				return serveWorktreeFile(url.pathname, url.searchParams.get("maxBytes"));
			}
			if (url.pathname.startsWith(BLOB_PREFIX)) {
				return serveBlob(url.pathname, req.signal);
			}
			if (url.pathname.startsWith(USER_FONTS_ROUTE)) {
				return serveUserFonts(req, url.pathname);
			}
			if (url.pathname.startsWith(EXTENSION_ASSETS_ROUTE)) {
				return serveExtensionAsset(req, url.pathname);
			}
			if (url.pathname.startsWith(CHAT_ATTACHMENTS_ROUTE)) {
				return serveChatAttachments(req, url);
			}
			const studioMediaResponse = serveStudioMedia(req);
			if (studioMediaResponse) {
				return studioMediaResponse;
			}
			if (url.pathname.startsWith(WORKSPACE_VIEW_ROUTE)) {
				return serveWorktreeView(req.method, url);
			}
			if (staticDir) {
				return serveStatic(url.pathname, staticDir);
			}
			return new Response("not found", { status: 404 });
		},
		websocket: {
			maxPayloadLength: WS_MAX_FRAME_BYTES,
			backpressureLimit: outboundBufferLimitBytes,
			open(ws) {
				if (ws.data.speechSocket) {
					ws.data.speech = createSpeechRelay(ws);
					return;
				}
				const replaced = sockets.get(ws.data.clientKey);
				sockets.set(ws.data.clientKey, ws);
				ws.data.held = new HeldSnapshots({
					quarantined: () => ws.data.slowSince !== undefined,
					getBufferedAmount: () => ws.getBufferedAmount(),
					send: (frame) =>
						sendOrQuarantine(ws, frame, `${WS_CHANNELS.piEvent} push`, warnSlowConsumer),
				});
				if (replaced && replaced !== ws) replaced.close();
				terminalBackpressured.delete(ws.data.clientKey);
				const pendingReap = reapTimers.get(ws.data.clientKey);
				if (pendingReap !== undefined) {
					clearTimeout(pendingReap);
					reapTimers.delete(ws.data.clientKey);
				}
				ws.subscribe(WS_CHANNELS.piEvent);
				ws.subscribe(WS_CHANNELS.piExtensionUi);
				ws.subscribe(WS_CHANNELS.sessionCreated);
				ws.subscribe(WS_CHANNELS.sessionDeleted);
				ws.subscribe(WS_CHANNELS.sessionResourcesChanged);
				ws.subscribe(WS_CHANNELS.sessionState);
				ws.subscribe(WS_CHANNELS.providerLogin);
				ws.subscribe(WS_CHANNELS.providerChanged);
				ws.subscribe(WS_CHANNELS.browserChanged);
				ws.subscribe(WS_CHANNELS.debugEvent);
				if (ws.data.protocolVersion >= FILE_EXECUTABLES_PROTOCOL_VERSION)
					ws.subscribe(WS_CHANNELS.fileExecutablesEvent);
				if (ws.data.protocolVersion >= RUNS_PROTOCOL_VERSION) {
					ws.subscribe(WS_CHANNELS.runsOutput);
					ws.subscribe(WS_CHANNELS.runsState);
					ws.subscribe(WS_CHANNELS.runsGeneration);
				}
				ws.subscribe(WS_CHANNELS.projectUpdated);
				ws.subscribe(WS_CHANNELS.terminalTabs);
				if (ws.data.protocolVersion >= SANDBOX_TERMINAL_PROTOCOL_VERSION) {
					ws.subscribe(WS_CHANNELS.sandboxTerminalData);
					ws.subscribe(WS_CHANNELS.sandboxTerminalExit);
				}
				ws.subscribe(WS_CHANNELS.workspaceCreated);
				ws.subscribe(WS_CHANNELS.workspaceUpdated);
				ws.subscribe(WS_CHANNELS.workspaceRemoved);
				ws.subscribe(WS_CHANNELS.workspaceFsChanged);
				ws.subscribe(WS_CHANNELS.workspaceArtifactsChanged);
				if (ws.data.protocolVersion >= WORKSPACE_CREATION_PROTOCOL_VERSION) {
					ws.subscribe(WS_CHANNELS.workspaceCreationChanged);
					ws.subscribe(WS_CHANNELS.workspaceCreationRemoved);
				}
				if (ws.data.protocolVersion >= CONTINUATION_PROTOCOL_VERSION)
					ws.subscribe(WS_CHANNELS.chatContinuation);
				ws.subscribe(WS_CHANNELS.settingsChanged);
				if (hostUpdate) ws.subscribe(WS_CHANNELS.hostUpdateAvailable);
				ws.subscribe(WS_CHANNELS.reviewChanged);
				ws.subscribe(WS_CHANNELS.reviewFailed);
				ws.subscribe(WS_CHANNELS.turnChanged);
				if (ws.data.protocolVersion >= MCP_PROTOCOL_VERSION) ws.subscribe(WS_CHANNELS.mcpStatus);
				if (ws.data.protocolVersion >= LOCALES_PROTOCOL_VERSION)
					ws.subscribe(WS_CHANNELS.localesChanged);
				if (ws.data.protocolVersion >= USER_THEMES_PROTOCOL_VERSION)
					ws.subscribe(WS_CHANNELS.themesChanged);
				if (ws.data.protocolVersion >= ACP_PROTOCOL_VERSION) ws.subscribe(WS_CHANNELS.acpEvent);
				if (ws.data.protocolVersion >= ACP_AUTH_PROTOCOL_VERSION) {
					ws.subscribe(WS_CHANNELS.acpAuthTerminalData);
					ws.subscribe(WS_CHANNELS.acpAuthTerminalExit);
				}
				if (ws.data.protocolVersion >= PI_PACKAGES_PROTOCOL_VERSION)
					ws.subscribe(WS_CHANNELS.packagesChanged);
				if (ws.data.protocolVersion >= INSTALLED_EXTENSIONS_PROTOCOL_VERSION)
					ws.subscribe(WS_CHANNELS.extensionsChanged);
				if (ws.data.protocolVersion >= FONTS_PROTOCOL_VERSION)
					ws.subscribe(WS_CHANNELS.fontsChanged);
				const speech = ws.data.protocolVersion >= SPEECH_PROTOCOL_VERSION;
				if (speech) ws.subscribe(WS_CHANNELS.speechChanged);
				if (ws.data.protocolVersion >= BROWSER_DEVTOOLS_PROTOCOL_VERSION) {
					ws.subscribe(WS_CHANNELS.browserFrame);
					ws.subscribe(WS_CHANNELS.browserConsole);
					ws.subscribe(WS_CHANNELS.browserNetwork);
					ws.subscribe(WS_CHANNELS.browserDialog);
				}
				if (ws.data.protocolVersion >= ANDROID_STREAM_PROTOCOL_VERSION) {
					ws.subscribe(WS_CHANNELS.androidFrame);
					ws.subscribe(WS_CHANNELS.androidLog);
				}
				if (ws.data.protocolVersion >= TOOL_SYNC_PROTOCOL_VERSION) {
					ws.subscribe(WS_CHANNELS.androidStatus);
					ws.subscribe(WS_CHANNELS.toolReveal);
					ws.subscribe(WS_CHANNELS.editorDiagnostics);
				}
				const hostPlatform: HostPlatform =
					process.platform === "darwin" || process.platform === "win32"
						? process.platform
						: "linux";
				const setupCapture = additionalCapture();
				const chats = seesChats(ws.data.protocolVersion);
				const welcome: ServerWelcome = {
					protocolVersion: PROTOCOL_VERSION,
					hostPlatform,
					projects: listProjects().filter((project) => chats || !isChatsContainer(project)),
					recentProjects: listRecentProjects().filter((project) => !isChatsContainer(project)),
					config: getConfig(),
					...(speech ? { speech: speechStatus() } : {}),
					...(appVersion ? { appVersion } : {}),
					...(hostUpdateNotice ? { hostUpdate: hostUpdateNotice } : {}),
				};
				setupObservation.observe(setupCapture, {
					project_present: welcome.projects.some((project) => !isChatsContainer(project))
						? "yes"
						: "no",
				});
				const welcomeStatus = ws.send(
					JSON.stringify({ channel: WS_CHANNELS.serverWelcome, data: welcome }),
				);
				const welcomeDelivery = terminalDeliveryForSendStatus(welcomeStatus);
				if (welcomeDelivery === "unavailable") {
					ws.close();
					return;
				}
				if (welcomeDelivery === "backpressured") {
					terminalBackpressured.add(ws.data.clientKey);
				}
				resumeClientTerminals(ws.data.clientKey);
				redeliverInvitation(ws.data.clientKey);
			},
			async message(ws, message) {
				if (ws.data.speechSocket) {
					ws.data.speech?.message(message);
					return;
				}
				const raw = typeof message === "string" ? message : message.toString();
				let req: unknown;
				try {
					req = JSON.parse(raw);
				} catch {
					return;
				}
				if (typeof req !== "object" || req === null) return;
				if ("ack" in req && Array.isArray(req.ack)) {
					abandonmentReports.record(
						requestReplays.acknowledge(ws.data.clientKey, req.ack.filter(isRequestId)),
					);
					return;
				}
				if ("resume" in req && Array.isArray(req.resume)) {
					abandonmentReports.record(
						requestReplays.retain(ws.data.clientKey, req.resume.filter(isRequestId)),
					);
					return;
				}
				if (
					!("id" in req) ||
					typeof req.id !== "string" ||
					!("method" in req) ||
					typeof req.method !== "string"
				) {
					return;
				}
				const requestId = req.id;
				const method = req.method;
				const methodDiagnostic = requestMethodDiagnostic(method);
				const params = "params" in req ? req.params : undefined;
				const sessionId = "sessionId" in req ? req.sessionId : undefined;
				const fingerprint = createHash("sha256")
					.update(JSON.stringify([method, params, sessionId ?? null]))
					.digest("hex");
				log.debug(`ws ${methodDiagnostic}`);
				try {
					const response = await requestReplays.run(
						ws.data.clientKey,
						requestId,
						fingerprint,
						async () => {
							try {
								const result = await handleRequest(method, params, {
									clientKey: ws.data.clientKey,
									protocolVersion: ws.data.protocolVersion,
									resolveWorkspaceCwd: (workspaceId) => getWorkspace(workspaceId).worktreePath,
									...(acpSessions ? { acp: acpSessions } : {}),
									...(hostUpdate ? { runHostUpdate: requestHostUpdate } : {}),
								});
								return JSON.stringify({ id: requestId, ok: true, result });
							} catch (err) {
								log.debug(`ws ${methodDiagnostic} failed`);
								reportError(err, requestErrorReport(method));
								return failureReply(requestId, err);
							}
						},
						methodDiagnostic,
					);
					sendOrQuarantine(ws, response, `${methodDiagnostic} reply`, warnSlowConsumer);
				} catch (err) {
					if (err instanceof RequestReplayOverflowError && err.load) {
						log.warn(`replay namespace full; held requests: ${formatReplayLoad(err.load)}`);
						reportError(err, requestErrorReport(heaviestReplayMethod(err.load) ?? method));
					}
					sendOrQuarantine(
						ws,
						failureReply(requestId, err),
						`${methodDiagnostic} reply`,
						warnSlowConsumer,
					);
				}
			},
			drain(ws) {
				if (ws.data.speechSocket) return;
				if (settleSlowConsumer(ws) !== "healthy") return;
				if (sockets.get(ws.data.clientKey) !== ws) return;
				if (!terminalsMayResume(ws.data.held?.drain())) return;
				terminalBackpressured.delete(ws.data.clientKey);
				resumeClientTerminals(ws.data.clientKey);
			},
			close(ws) {
				if (ws.data.speechSocket) {
					ws.data.speech?.close();
					return;
				}
				ws.data.held?.clear();
				const { clientKey } = ws.data;
				if (stopping) return;
				if (sockets.get(clientKey) === ws) {
					sockets.delete(clientKey);
					terminalBackpressured.delete(clientKey);
					hostSearch().cancelText(clientKey);
				}
				if (sockets.has(clientKey) || reapTimers.has(clientKey)) return;
				armClientReap(clientKey);
			},
		},
	});

	setAcpSessionWorkspaceResolver((sessionId) => acpSessions?.workspaceIdOfSession(sessionId));
	setAcpSuggestionsRecorder((sessionId, suggestions) => {
		acpSessions?.recordSuggestions(sessionId, suggestions);
	});
	setAcpTitleHandler((sessionId, workspaceId, params) =>
		applyAgentTitle(sessionId, params, {
			workspaceOf: () => workspaceId,
			writeChatTitle: async (id, _wsId, _cwd, title, opts) =>
				acpSessions?.renameSession(id, title, opts) ?? false,
		}),
	);
	setAcpSkillsResolver(async (workspaceId, cwd) => {
		let admission = admissionContextFor(undefined, {}, getConfig().otherAgentSkills);
		try {
			const { projectId, skillOverrides } = getWorkspace(workspaceId);
			const project = getProjects().find((p) => p.id === projectId);
			admission = admissionContextFor(project, skillOverrides ?? {}, getConfig().otherAgentSkills);
		} catch {}
		const catalog = await listSkillCatalog(cwd, admission);
		return catalog
			.filter((entry) => entry.decision === "load" && !entry.manualOnly)
			.map((entry) => ({
				name: entry.name,
				description: entry.description ?? "",
				filePath: entry.sourceInfo.path,
			}));
	});
	setExtUiDialogRouter(
		(sessionId, request, opts) =>
			acpSessions?.requestToolDialog(sessionId, request, opts?.signal) ?? null,
	);
	acpSessions = new AcpSessionManager({
		getClient: (id) => getConfig().acpClients.find((client) => client.id === id),
		getStartTimeout: () => getConfig().acpStartTimeoutMs,
		resolveWorkspaceCwd: (workspaceId) => getWorkspace(workspaceId).worktreePath,
		resolveMcpServers: (workspaceId, cwd, sessionId) => {
			const boundPort = server.port ?? port;
			const token = getOrCreateSessionToken(sessionId, workspaceId, cwd);
			const thinkrailBridge = {
				type: "http" as const,
				name: "thinkrail",
				url: `http://127.0.0.1:${boundPort}${ACP_MCP_ROUTE_PREFIX}${token}`,
				headers: [],
			};
			try {
				const { projectId } = getWorkspace(workspaceId);
				const project = getProjects().find((p) => p.id === projectId);
				const hostServers = listEffectiveMcpServerConfigs({
					cwd,
					projectTrusted: project?.piResourceTrust === "granted",
					policy: mcpPolicyOf(project),
				});
				return buildAcpMcpServers(thinkrailBridge, hostServers);
			} catch {
				return [thinkrailBridge];
			}
		},
		publish: (event: AcpSessionEvent) => {
			publishScoped(WS_CHANNELS.acpEvent, event);
		},
		publishAuthTerminal: (clientKey: string, event: AcpAuthTerminalEvent) => {
			const ws = sockets.get(clientKey);
			if (
				!ws ||
				ws.data.protocolVersion < ACP_AUTH_PROTOCOL_VERSION ||
				terminalBackpressured.has(clientKey)
			) {
				return false;
			}
			const channel =
				event.type === "data" ? WS_CHANNELS.acpAuthTerminalData : WS_CHANNELS.acpAuthTerminalExit;
			try {
				const delivery = terminalDeliveryForSendStatus(
					ws.send(JSON.stringify({ channel, data: event })),
				);
				if (delivery !== "delivered") {
					terminalBackpressured.add(clientKey);
					ws.close();
					return false;
				}
				return true;
			} catch {
				terminalBackpressured.add(clientKey);
				ws.close();
				return false;
			}
		},
		publishAuthEvent: (clientKey: string, event: AcpAuthStatusEvent) => {
			const ws = sockets.get(clientKey);
			if (!ws || ws.data.protocolVersion < ACP_AUTH_PROTOCOL_VERSION) return;
			try {
				ws.send(JSON.stringify({ channel: WS_CHANNELS.acpAuthEvent, data: event }));
			} catch {}
		},
		probeClaudeAuth: async () => {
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
		},
		clientVersion: appVersion ?? "unknown",
	});

	const backpressureReconciler = setInterval(() => {
		for (const socket of sockets.values()) {
			if (settleSlowConsumer(socket) === "healthy") socket.data.held?.drain();
			else socket.data.held?.clear();
		}
		const drained = drainedClientKeys(terminalBackpressured, (clientKey) =>
			sockets.get(clientKey)?.getBufferedAmount(),
		);
		for (const clientKey of drained) {
			log.warn(
				`terminal backpressure latch lifted by reconciler, drain never arrived (${clientKey})`,
			);
			terminalBackpressured.delete(clientKey);
			resumeClientTerminals(clientKey);
		}
	}, BACKPRESSURE_RECONCILE_MS);

	type PushSocket = Bun.ServerWebSocket<SocketData>;
	const fanOut = (
		channel: string,
		admits: (socket: PushSocket) => boolean,
		deliver: (socket: PushSocket) => void,
	): void => {
		for (const socket of sockets.values()) {
			if (socket.isSubscribed(channel) && admits(socket)) deliver(socket);
		}
	};

	const pushTo =
		(channel: string, frame: string, afterSession?: string) =>
		(socket: PushSocket): void => {
			if (afterSession !== undefined && socket.data.held?.barrier(afterSession) === false) return;
			sendOrQuarantine(socket, frame, `${channel} push`, warnSlowConsumer);
		};

	const admitsScope = (scope: {
		workspaceId?: string;
		projectId?: string;
		belowProtocol?: number;
	}): ((socket: PushSocket) => boolean) => {
		const aboutChats =
			(scope.workspaceId !== undefined && isChatWorkspaceId(scope.workspaceId)) ||
			(scope.projectId !== undefined && isChatsContainerId(scope.projectId));
		const floor = scope.belowProtocol ?? 0;
		return ({ data: { protocolVersion } }) =>
			protocolVersion >= floor && (!aboutChats || seesChats(protocolVersion));
	};

	const publishScoped = (
		channel: string,
		data: unknown,
		scope: { workspaceId?: string; projectId?: string; belowProtocol?: number } = {},
		afterSession?: string,
	) => {
		fanOut(
			channel,
			admitsScope(scope),
			pushTo(channel, JSON.stringify({ channel, data }), afterSession),
		);
	};

	const publishHostUpdate = (notice: HostUpdateNotice): void => {
		if (!hostUpdateActive) return;
		hostUpdateNotice = notice;
		publishScoped(WS_CHANNELS.hostUpdateAvailable, notice);
	};

	const clearHostUpdateTimer = (): void => {
		if (hostUpdateTimer !== undefined) clearInterval(hostUpdateTimer);
		hostUpdateTimer = undefined;
	};

	const hostUpdateBlocksDiscovery = (): boolean =>
		hostUpdateNotice?.status === "running" || hostUpdateNotice?.status === "succeeded";

	const checkForHostUpdate = async (): Promise<void> => {
		if (!hostUpdate || !hostUpdateActive || hostUpdateChecking || hostUpdateBlocksDiscovery()) {
			return;
		}
		hostUpdateChecking = true;
		try {
			const result = await hostUpdate.check();
			if (!hostUpdateActive || hostUpdateBlocksDiscovery()) return;
			if (result && !sameHostUpdateRelease(hostUpdateNotice, result)) {
				publishHostUpdate({
					currentVersion: result.currentVersion,
					availableVersion: result.availableVersion,
					channel: result.channel,
					status: "available",
				});
			}
		} catch {
		} finally {
			hostUpdateChecking = false;
		}
	};

	requestHostUpdate = (): void => {
		if (!hostUpdate || !hostUpdateActive || !hostUpdateNotice) {
			throw new Error("Host update is unavailable.");
		}
		if (hostUpdateNotice.status === "running" || hostUpdateNotice.status === "succeeded") {
			return;
		}
		publishHostUpdate({ ...hostUpdateNotice, status: "running" });
		void (async () => {
			try {
				await hostUpdate.run();
				if (!hostUpdateActive || hostUpdateNotice?.status !== "running") return;
				publishHostUpdate({ ...hostUpdateNotice, status: "succeeded" });
				clearHostUpdateTimer();
			} catch {
				if (!hostUpdateActive || hostUpdateNotice?.status !== "running") return;
				publishHostUpdate({ ...hostUpdateNotice, status: "failed" });
			}
		})();
	};

	const stopHostUpdateChecks = (): void => {
		hostUpdateActive = false;
		clearHostUpdateTimer();
	};

	setSandboxTerminalPublisher((channel, data, workspaceId) => {
		publishScoped(channel, data, { workspaceId });
	});
	setTerminalPublisher((clientKey, channel, data) => {
		if (terminalBackpressured.has(clientKey)) return "unavailable";
		const ws = sockets.get(clientKey);
		if (!ws || ws.data.slowSince !== undefined) return "unavailable";
		try {
			const delivery = terminalDeliveryForSendStatus(ws.send(JSON.stringify({ channel, data })));
			if (delivery !== "delivered") terminalBackpressured.add(clientKey);
			return delivery;
		} catch {
			terminalBackpressured.add(clientKey);
			ws.close();
			return "unavailable";
		}
	});

	setSearchTextPublisher((clientKey, batch) => {
		const ws = sockets.get(clientKey);
		if (!ws || ws.data.protocolVersion < TEXT_SEARCH_PROTOCOL_VERSION) return;
		sendOrQuarantine(
			ws,
			JSON.stringify({ channel: WS_CHANNELS.searchTextResults, data: batch }),
			`${WS_CHANNELS.searchTextResults} push`,
			warnSlowConsumer,
		);
	});

	setFeedbackPublisher((clientKey) => {
		const ws = sockets.get(clientKey);
		if (!ws || ws.data.protocolVersion < FEEDBACK_SURVEY_PROTOCOL_VERSION) return false;
		return (
			sendOrQuarantine(
				ws,
				JSON.stringify({ channel: WS_CHANNELS.feedbackInterview, data: {} }),
				`${WS_CHANNELS.feedbackInterview} push`,
				warnSlowConsumer,
			) !== "dropped"
		);
	});

	const githubStarSocket = (clientKey: string) => {
		const ws = sockets.get(clientKey);
		return ws && ws.data.protocolVersion >= GITHUB_STAR_PROTOCOL_VERSION ? ws : undefined;
	};
	setGithubStarPublisher({
		canAsk: (clientKey) => githubStarSocket(clientKey) !== undefined,
		ask: (clientKey, ask) => {
			const ws = githubStarSocket(clientKey);
			if (!ws) return false;
			return (
				sendOrQuarantine(
					ws,
					JSON.stringify({ channel: WS_CHANNELS.feedbackGithubStar, data: ask }),
					`${WS_CHANNELS.feedbackGithubStar} push`,
					warnSlowConsumer,
				) !== "dropped"
			);
		},
	});

	setSkillAdmissionResolver((workspaceId) => {
		try {
			const { projectId, skillOverrides } = getWorkspace(workspaceId);
			const project = getProjects().find((p) => p.id === projectId);
			return admissionContextFor(project, skillOverrides ?? {}, getConfig().otherAgentSkills);
		} catch {
			return admissionContextFor(undefined, {}, getConfig().otherAgentSkills);
		}
	});

	setMcpPolicyResolver((workspaceId) => {
		try {
			const { projectId } = getWorkspace(workspaceId);
			return mcpPolicyOf(getProjects().find((p) => p.id === projectId));
		} catch {
			return mcpPolicyOf(undefined);
		}
	});
	setMcpToolGrantWriter((workspaceId, server, target, tool) => {
		grantProjectMcpTool(getWorkspace(workspaceId).projectId, server, target, tool);
	});
	setMcpTransportResolver((workspaceId) => {
		const target = sandboxTargetForWorkspace(workspaceId);
		if (!target || sandbox.modeFor(target) === "off") return null;
		return sandboxMcpTransport(sandbox, target);
	});

	setSubagentEnabledResolver((name) => !getConfig().disabledSubagents.includes(name));
	setSubagentsEnabledResolver((workspaceId) => {
		try {
			return resolveSubagentsEnabled(getConfig().subagentsEnabled, getWorkspace(workspaceId));
		} catch {
			return false;
		}
	});

	setSubagentConcurrencyResolver((workspaceId) => {
		const globalDefault = getConfig().subagentMaxConcurrent;
		try {
			return resolveSubagentMaxConcurrent(globalDefault, getWorkspace(workspaceId));
		} catch {
			return resolveSubagentMaxConcurrent(globalDefault, undefined);
		}
	});

	setAgentReviewEnabledResolver(
		(workspaceId) => !isChatWorkspaceId(workspaceId) && getConfig().agentReviewEnabled !== false,
	);
	setSpecsEnabledResolver((workspaceId) => !isChatWorkspaceId(workspaceId));

	setDisabledExtensionsResolver(() => new Set(getConfig().disabledExtensions));
	setArtifactFileCheck(checkArtifactFiles);
	setExtensionSettingsResolver(() => getConfig().extensionSettings ?? {});

	setProjectPublisher((project) => {
		const capture = additionalCapture();
		if (capture) {
			try {
				setupObservation.observe(capture, {
					project_present: listProjects().some((candidate) => !isChatsContainer(candidate))
						? "yes"
						: "no",
				});
			} catch {}
		}
		publishScoped(WS_CHANNELS.projectUpdated, project, { projectId: project.id });
	});

	setTerminalTabsPublisher((workspaceId, tabs) => {
		const data: TerminalTabsPush = { workspaceId, tabs };
		publishScoped(WS_CHANNELS.terminalTabs, data, { workspaceId });
	});

	interruptWorkspaceCreations();
	setProjectPathGuard((path) => {
		if (creationOwnsPath(path))
			throw new Error("This folder belongs to a workspace ThinkRail is still creating");
	});
	setWorkspaceCreationHandoff(workspaceCreationHandoff);
	setWorkspaceCreationAcp(acpSessions);
	setWorktreeDirectoryResolver(() => getConfig().worktreeDirectory);
	void replayPendingHandoffs().catch((err) => log.warn("replaying workspace handoffs failed", err));
	setWorkspaceCreationPublisher((event) => {
		const channel =
			event.kind === "changed"
				? WS_CHANNELS.workspaceCreationChanged
				: WS_CHANNELS.workspaceCreationRemoved;
		publishScoped(channel, event.kind === "changed" ? event.creation : event.removed);
	});

	const publishWorkspaceEvent = (event: WorkspaceLifecycleEvent) => {
		const channel =
			event.kind === "created"
				? WS_CHANNELS.workspaceCreated
				: event.kind === "updated"
					? WS_CHANNELS.workspaceUpdated
					: WS_CHANNELS.workspaceRemoved;
		const data =
			event.kind === "removed" ? { projectId: event.projectId, id: event.id } : event.workspace;
		const workspaceId = event.kind === "removed" ? event.id : event.workspace.id;
		const projectId = event.kind === "removed" ? event.projectId : event.workspace.projectId;
		publishScoped(channel, data, { workspaceId, projectId });
	};
	setWorkspacePublisher(publishWorkspaceEvent);
	setChatPublishers({
		project: (project) =>
			publishScoped(WS_CHANNELS.projectUpdated, project, { projectId: project.id }),
		workspace: publishWorkspaceEvent,
		removed: (projectId, id) =>
			publishScoped(WS_CHANNELS.workspaceRemoved, { projectId, id }, { projectId }),
	});

	const publishFsChanged = (payload: WorkspaceFsChangedPayload) => {
		publishScoped(WS_CHANNELS.workspaceFsChanged, payload, { workspaceId: payload.workspaceId });
		reanchorWorkspace(payload.workspaceId);
		noteArtifactPathsChanged(payload.workspaceId, payload.paths, payload.truncated);
		const changedRoot = loadWorkspaces().find((w) => w.id === payload.workspaceId)?.worktreePath;
		if (changedRoot) hostSearch().invalidateRoot(changedRoot);
		if (
			payload.truncated ||
			payload.paths.some((path) => path === ".pi" || path.startsWith(".pi/"))
		) {
			void reconcileMcpSessions(liveSessionIdsOf(payload.workspaceId));
		}
		if (
			payload.truncated ||
			payload.paths.some((path) => path === ".pi" || path === ".pi/settings.json")
		) {
			const workspace = listAllWorkspaceRecords().find((ws) => ws.id === payload.workspaceId);
			const trusted =
				workspace &&
				getProjects().find((project) => project.id === workspace.projectId)?.piResourceTrust ===
					"granted";
			if (workspace && trusted) handleProjectPiSettingsChanged(workspace.worktreePath);
		}
	};
	primeUserPiSettings();
	for (const workspace of listAllWorkspaceRecords()) primeProjectPiSettings(workspace.worktreePath);
	setPiPackagesPublisher(() => publishScoped(WS_CHANNELS.packagesChanged, {}));
	const stopUserMcpWatch = watchUserMcpConfig({ onSettingsChanged: handlePiSettingsFileChanged });
	const extensionHost = new SandboxExtensionHost({ dataDir: dataDir() });
	const stopInstalledExtensions = startInstalledExtensions({
		dataDir: dataDir(),
		npmCommand: piNpmCommand,
		hostExtensionNames: HOST_BUILTIN_EXTENSION_NAMES,
		hostToolFactories: HOST_INLINE_FACTORIES,
		loadServer: (entry, root, hostDir) =>
			sandbox.settings().enabled
				? extensionHost.load(entry, root)
				: loadServerDescriptor(entry, hostDir),
		onChange: () => {
			refreshInstalledExtensions();
			publishScoped(WS_CHANNELS.extensionsChanged, {});
		},
	});
	const nudge = (channel: WsChannel) => () => publishScoped(channel, {});
	const stopLocalesWatch = watchLocalLocales({ onChange: nudge(WS_CHANNELS.localesChanged) });
	const stopThemesWatch = watchUserThemes({ onChange: nudge(WS_CHANNELS.themesChanged) });
	const stopFontsWatch = watchUserFonts({ onChange: nudge(WS_CHANNELS.fontsChanged) });
	setSpeechPublisher((status) => publishScoped(WS_CHANNELS.speechChanged, status));
	void initSpeech().catch((err) => log.warn("voice input state could not be read", err));
	setWatchPublisher(publishFsChanged);
	setSkillPathClassifier(isProjectSkillPath);
	setIgnoredPathsResolver((worktreePath, paths) =>
		ignoredPaths(
			worktreePath,
			paths.filter((path) => !mayHoldProjectSkills(path) && !onScratchDirPath(path)),
		),
	);
	setFsNudgePublisher(publishFsChanged);

	setWatchStartedPublisher(seedWorkspaceHead);
	setRepoMetaPublisher((workspaceId) => {
		recordWorkspaceHead(workspaceId);
		syncWorkspaceBranch(workspaceId);
		const workspace = loadWorkspaces().find((w) => w.id === workspaceId);
		if (workspace) forgetOpenBranchReview(workspace.worktreePath);
		publishFsChanged({ workspaceId, paths: [], truncated: false, skillChange: "none" });
	});

	setReviewPublisher((payload) => {
		publishScoped(WS_CHANNELS.reviewChanged, markClientStale(payload, payload.workspaceId));
	});
	setReviewFailedPublisher((payload) => {
		publishScoped(WS_CHANNELS.reviewFailed, payload);
	});
	setReviewCommentHandler((sessionId, commentId, note) => {
		const capture = additionalCapture();
		const resolved = resolveCommentFromAgent(sessionId, commentId, note);
		captureReviewCommentResolved(capture, "agent", "resolved");
		return { resolvedBody: resolved.body };
	});
	installRequestReviewSeam();
	setTitleToolHost(titleToolHost);
	setContinueToolHost(continueToolHost);
	setContinuationPublisher((continuation) =>
		publishScoped(WS_CHANNELS.chatContinuation, continuation, {
			workspaceId: continuation.sourceWorkspaceId,
			belowProtocol: CONTINUATION_PROTOCOL_VERSION,
		}),
	);
	setWorkspaceToolsHost(workspaceToolsHost);
	setProjectToolsHost(projectToolsHost);
	setSandboxToolsHost({
		async plan(workspaceId, hosts) {
			const target = sandboxTargetForWorkspace(workspaceId);
			if (!target) {
				return { kind: "not-sandboxed", reason: "Workspace is not associated with a project." };
			}
			const mode = sandbox.modeFor(target);
			if (mode === "off") {
				return { kind: "not-sandboxed", reason: "Sandbox is disabled for this workspace." };
			}
			const normalized: string[] = [];
			for (const raw of hosts) {
				const host = normalizeSandboxHost(raw);
				if (!host) throw new Error(`Invalid or unsafe sandbox allowlist host: ${raw}`);
				if (!normalized.includes(host)) normalized.push(host);
			}
			const environment = await sandbox.ensureEnvironment(target);
			if (!environment) {
				return { kind: "not-sandboxed", reason: "Sandbox is disabled for this workspace." };
			}
			if (environment.network.mode !== "allowlist") {
				return {
					kind: "not-sandboxed",
					reason:
						environment.network.mode === "full"
							? "Sandbox network mode is already set to full access."
							: "Sandbox network mode is set to none (offline); allowlist approvals require allowlist mode in Settings › Sandbox › Network.",
				};
			}
			const effective = sandbox.effectiveAllowlist(environment);
			const alreadyAllowedHosts = normalized.filter((host) =>
				hostMatchesAllowlist(host, effective),
			);
			const missingHosts = normalized.filter((host) => !hostMatchesAllowlist(host, effective));
			if (missingHosts.length === 0) {
				return {
					kind: "already-allowed",
					environmentName: environment.name,
					allowedHosts: alreadyAllowedHosts,
				};
			}
			return {
				kind: "needs-approval",
				environmentId: environment.id,
				environmentName: environment.name,
				projectName: target.projectName,
				missingHosts,
				alreadyAllowedHosts,
			};
		},
		async approve(workspaceId, hosts, scope) {
			const target = sandboxTargetForWorkspace(workspaceId);
			if (!target) throw new Error("Workspace is not associated with a project.");
			const result = await sandbox.allowHosts(target, hosts, scope);
			return {
				approved: true,
				scope,
				addedHosts: result.added,
				allowedHosts: result.effectiveAllowlist,
				hotReloaded: true,
			};
		},
		async planPrivateCidrs(workspaceId, cidrs) {
			const target = sandboxTargetForWorkspace(workspaceId);
			if (!target) {
				return { kind: "not-sandboxed", reason: "Workspace is not associated with a project." };
			}
			const mode = sandbox.modeFor(target);
			if (mode === "off") {
				return { kind: "not-sandboxed", reason: "Sandbox is disabled for this workspace." };
			}
			const normalized: string[] = [];
			for (const raw of cidrs) {
				const cidr = normalizeSandboxPrivateCidr(raw);
				if (!cidr) {
					throw new Error(`Invalid or disallowed private CIDR "${raw}".`);
				}
				if (!normalized.includes(cidr)) normalized.push(cidr);
			}
			const environment = await sandbox.ensureEnvironment(target);
			if (!environment) {
				return { kind: "not-sandboxed", reason: "Sandbox is disabled for this workspace." };
			}
			if (environment.network.mode !== "allowlist") {
				return {
					kind: "not-sandboxed",
					reason:
						environment.network.mode === "full"
							? "Sandbox network mode is already set to full access."
							: "Sandbox network mode is set to none (offline); private CIDR approvals require allowlist mode in Settings › Sandbox › Network.",
				};
			}
			const effective = new Set(sandbox.effectivePrivateCidrs(environment));
			const alreadyAllowedCidrs = normalized.filter((cidr) => effective.has(cidr));
			const missingCidrs = normalized.filter((cidr) => !effective.has(cidr));
			if (missingCidrs.length === 0) {
				return {
					kind: "already-allowed",
					environmentName: environment.name,
					allowedCidrs: alreadyAllowedCidrs,
				};
			}
			return {
				kind: "needs-approval",
				environmentId: environment.id,
				environmentName: environment.name,
				projectName: target.projectName,
				missingCidrs,
				alreadyAllowedCidrs,
			};
		},
		async approvePrivateCidrs(workspaceId, cidrs, scope) {
			const target = sandboxTargetForWorkspace(workspaceId);
			if (!target) throw new Error("Workspace is not associated with a project.");
			const result = await sandbox.allowPrivateCidrs(target, cidrs, scope);
			return {
				approved: true,
				scope,
				addedCidrs: result.added,
				allowedCidrs: result.effectivePrivateCidrs,
				hotReloaded: true,
			};
		},
		async listLinks() {
			const st = await sandbox.status();
			return {
				environments: st.environments.map((env) => ({
					id: env.id,
					name: env.name,
					state: env.state,
				})),
				links: (st.links ?? []).map((link) => ({
					...link,
					url: `http://${sandboxServiceLinkHost(link.alias)}:${link.listenPort}`,
				})),
			};
		},
		async planServiceLink(workspaceId, input) {
			const target = sandboxTargetForWorkspace(workspaceId);
			if (!target) {
				return { kind: "not-sandboxed", reason: "Workspace is not associated with a project." };
			}
			const source = await sandbox.ensureEnvironment(target);
			if (!source) {
				return { kind: "not-sandboxed", reason: "Sandbox is disabled for this workspace." };
			}
			const st = await sandbox.status();
			const dest = st.environments.find((env) => env.id === input.targetEnvironmentId);
			if (!dest) {
				throw new Error(`Unknown target sandbox environment: ${input.targetEnvironmentId}`);
			}
			if (source.id === dest.id) {
				throw new Error("Source and target sandbox environments must be different.");
			}
			const alias = normalizeSandboxLinkAlias(input.alias);
			if (!alias) {
				throw new Error(`Invalid service link alias "${input.alias}".`);
			}
			const listenPort = input.listenPort ?? input.targetPort;
			const url = `http://${sandboxServiceLinkHost(alias)}:${listenPort}`;
			const existing = sandbox
				.serviceLinks()
				.find(
					(link) =>
						link.sourceEnvironmentId === source.id &&
						link.targetEnvironmentId === dest.id &&
						link.targetPort === input.targetPort,
				);
			if (existing) {
				return {
					kind: "already-linked",
					url: `http://${sandboxServiceLinkHost(existing.alias)}:${existing.listenPort}`,
					link: existing,
				};
			}
			return {
				kind: "needs-approval",
				sourceEnvironmentId: source.id,
				sourceEnvironmentName: source.name,
				targetEnvironmentId: dest.id,
				targetEnvironmentName: dest.name,
				targetPort: input.targetPort,
				listenPort,
				alias,
				url,
			};
		},
		async approveServiceLink(workspaceId, input) {
			const target = sandboxTargetForWorkspace(workspaceId);
			if (!target) throw new Error("Workspace is not associated with a project.");
			const source = await sandbox.ensureEnvironment(target);
			if (!source) throw new Error("Sandbox is disabled for this workspace.");
			const link = await sandbox.createServiceLink({
				sourceEnvironmentId: source.id,
				targetEnvironmentId: input.targetEnvironmentId,
				targetPort: input.targetPort,
				alias: input.alias,
				...(input.listenPort !== undefined ? { listenPort: input.listenPort } : {}),
			});
			return {
				link,
				url: `http://${sandboxServiceLinkHost(link.alias)}:${link.listenPort}`,
			};
		},
	});
	reconcilePendingReviewsOnBoot();

	setSettingsPublisher((config, appliedUpdate) => {
		publishScoped(WS_CHANNELS.settingsChanged, config);
		if (applyAdditionalAnalyticsSettings(config, appliedUpdate)) {
			setupObservation.clear();
			runObservation.clear();
			taskObservation.clear();
			void observeCurrentSetup();
		}
		if (
			config.analyticsEnabled &&
			config.analyticsConsentConfirmed &&
			(appliedUpdate.analyticsEnabled === true || appliedUpdate.analyticsConsentConfirmed === true)
		) {
			startAttributionClaim();
		}
		if (appliedUpdate.subagentsEnabled !== undefined) refreshSubagentTools();
		if (appliedUpdate.subagentMaxConcurrent !== undefined) refreshSubagentConcurrency();
		if (appliedUpdate.agentReviewEnabled !== undefined) refreshAgentReviewTool();
		if (appliedUpdate.disabledPackages !== undefined) bumpPackageSwitchGeneration();
		if (appliedUpdate.disabledExtensions !== undefined) releaseDisabledExtensionQueries();
		if (
			appliedUpdate.disabledExtensions !== undefined ||
			appliedUpdate.extensionSettings !== undefined ||
			appliedUpdate.disabledPackages !== undefined
		) {
			refreshExtensionTools();
		}
		if (appliedUpdate.extensionSettings !== undefined) {
			void extensionHost.updateSettings();
		}
		if (
			appliedUpdate.disabledPackages !== undefined ||
			appliedUpdate.disabledExtensions !== undefined
		) {
			publishPiPackagesChanged();
		}
		if (appliedUpdate.otherAgentSkills !== undefined) void refreshSkillAdmission();
	});

	setSessionCreatedPublisher((payload: SessionCreatedPayload) => {
		publishScoped(WS_CHANNELS.sessionCreated, payload, { workspaceId: payload.workspaceId });
	});

	setSessionStatePublisher((record: SessionStateRecord) => {
		stampSessionActivity(record);
		publishScoped(
			WS_CHANNELS.sessionState,
			record,
			{ workspaceId: record.workspaceId },
			record.sessionId,
		);
	});

	setSessionDeletedPublisher((payload: SessionDeletedPayload) => {
		forgetImageSession(payload.sessionId);
		runObservation.forget(payload.sessionId);
		taskObservation.forget(payload.sessionId);
		for (const socket of sockets.values()) socket.data.held?.forgetSession(payload.sessionId);
		publishScoped(WS_CHANNELS.sessionDeleted, payload, { workspaceId: payload.workspaceId });
	});

	setMcpLoginPublisher((push, ownerClientKey) => {
		const ws = sockets.get(ownerClientKey);
		if (!ws) return;
		sendOrQuarantine(
			ws,
			JSON.stringify({ channel: WS_CHANNELS.providerLogin, data: push }),
			`${WS_CHANNELS.providerLogin} push`,
			warnSlowConsumer,
		);
	});

	setMcpStatusPublisher((snapshot) => {
		publishScoped(WS_CHANNELS.mcpStatus, snapshot, { workspaceId: snapshot.workspaceId });
	});

	setSessionResourcesPublisher((payload) => {
		publishScoped(WS_CHANNELS.sessionResourcesChanged, payload, {
			workspaceId: payload.workspaceId,
		});
	});

	const turnTracker = new TurnTracker((sessionId) => {
		const workspaceId = getSessionWorkspaceId(sessionId);
		if (!workspaceId || isChatWorkspaceId(workspaceId)) return null;
		try {
			return { workspaceId, worktreePath: getWorkspace(workspaceId).worktreePath };
		} catch {
			return null;
		}
	});
	setTurnPublisher((turn) => {
		publishScoped(WS_CHANNELS.turnChanged, turn, { workspaceId: turn.workspaceId });
	});
	setArtifactsPublisher((workspaceId) => {
		publishScoped(
			WS_CHANNELS.workspaceArtifactsChanged,
			{ workspaceId },
			{ workspaceId, belowProtocol: ARTIFACTS_PROTOCOL_VERSION },
		);
	});
	setSessionPublisher((payload, workspaceId) => {
		runObservation.observe(payload.sessionId, payload.event);
		observeContinuation(payload.sessionId, payload.event);
		void turnTracker.observe(payload.sessionId, payload.event);
		if (payload.event.type === "agent_settled") {
			void refreshReviewAfterAgentSettled(workspaceId).catch((error) =>
				log.warn("settled review refresh failed", error),
			);
		}
		void artifactSessionEvent(payload.sessionId, payload.event)
			.then((artifactEvent) => {
				if (!artifactEvent) return;
				if (artifactEvent.type === "agent_start") {
					void ensureWatch(workspaceId, { prewarm: true });
				}
				return observeArtifactSessionEvent(workspaceId, payload.sessionId, artifactEvent);
			})
			.catch((error) => log.warn("artifacts observation failed", error));
		if (payload.event.type === "tool_execution_start") {
			taskObservation.toolStarted(workspaceId, payload.sessionId, payload.event);
		}
		const frame = JSON.stringify({ channel: WS_CHANNELS.piEvent, data: payload });
		fanOut(WS_CHANNELS.piEvent, admitsScope({ workspaceId }), (socket) => {
			if (socket.data.held) socket.data.held.deliver(payload, frame);
			else pushTo(WS_CHANNELS.piEvent, frame)(socket);
		});
		if (isTodoToolEnd(payload.event)) {
			const observeCompletion = taskObservation.toolFinished(payload.sessionId, payload.event);
			if (isChatWorkspaceId(workspaceId)) void observeCompletion();
			else
				void maybeAttachChangeArtifacts(workspaceId, payload.sessionId).then(async () => {
					await observeCompletion();
					await maybeAutoReReview(workspaceId, payload.sessionId);
				});
		}
	});

	setExtUiPublisher((request, audience) => {
		const workspaceId = getSessionAttribution(request.sessionId);
		const aboutChat = workspaceId !== undefined && isChatWorkspaceId(workspaceId);
		fanOut(
			WS_CHANNELS.piExtensionUi,
			({ data: { protocolVersion } }) =>
				(!audience ||
					((audience.belowProtocol === undefined || protocolVersion < audience.belowProtocol) &&
						(audience.atLeastProtocol === undefined ||
							protocolVersion >= audience.atLeastProtocol))) &&
				(!aboutChat || seesChats(protocolVersion)),
			pushTo(
				WS_CHANNELS.piExtensionUi,
				JSON.stringify({ channel: WS_CHANNELS.piExtensionUi, data: request }),
				request.sessionId,
			),
		);
	});

	const publishProviderChanged = () => {
		publishScoped(WS_CHANNELS.providerChanged, {});
	};
	setLoginPublisher((push, generation) => {
		publishScoped(WS_CHANNELS.providerLogin, push);
		if (push.frame.kind === "success" && !push.target) publishProviderChanged();
		trackLoginOutcome(push, generation);
	});
	setJbcentralAppliedPublisher(() => {
		track({
			name: "provider_login",
			params: { provider: "jbcentral", method: "central", auth_method: "central" },
		});
	});
	setJbcentralChangedPublisher(publishProviderChanged);
	setAntigravityChangedPublisher(publishProviderChanged);
	setOpencodeChangedPublisher(publishProviderChanged);
	setLogoutPublisher(publishProviderChanged);
	setModelsJsonPublisher(publishProviderChanged);
	setModelsFilePublisher(publishProviderChanged);
	setBrowserPublisher((workspaceId, session) => {
		publishScoped(WS_CHANNELS.browserChanged, session, { workspaceId });
	});
	setBrowserRealtimePublishers({
		onFrame: (push) => {
			publishScoped(WS_CHANNELS.browserFrame, push, { workspaceId: push.workspaceId });
		},
		onConsole: (push) => {
			publishScoped(WS_CHANNELS.browserConsole, push, { workspaceId: push.workspaceId });
		},
		onNetwork: (push) => {
			publishScoped(WS_CHANNELS.browserNetwork, push, { workspaceId: push.workspaceId });
		},
		onDialog: (push) => {
			publishScoped(WS_CHANNELS.browserDialog, push, { workspaceId: push.workspaceId });
		},
	});
	setAndroidFramePublisher((frame) => {
		publishScoped(WS_CHANNELS.androidFrame, frame);
	});
	setAndroidLogPublisher((batch) => {
		publishScoped(WS_CHANNELS.androidLog, batch);
	});
	setAndroidStatusPublisher((status) => {
		publishScoped(WS_CHANNELS.androidStatus, status);
	});
	setToolRevealPublisher((push) => {
		publishScoped(
			WS_CHANNELS.toolReveal,
			push,
			push.workspaceId ? { workspaceId: push.workspaceId } : undefined,
		);
	});
	setDebugPublisher((event) => {
		publishScoped(WS_CHANNELS.debugEvent, event, { workspaceId: event.workspaceId });
	});
	const runsManager = new RunsManager({
		resolveWorkspaceCwd: (workspaceId) => {
			try {
				return getWorkspace(workspaceId).worktreePath;
			} catch {
				return null;
			}
		},
		resolveSandboxContainer: async (workspaceId) => {
			const env = sandboxManager().environmentForWorkspace(workspaceId);
			return env?.state === "running" ? sandboxContainerName(env) : null;
		},
		generateReport: async ({ workspaceId, cwd, prompt, run }) => {
			const cfg = run.reportConfig;
			const runReportViaAcp = async (selection: {
				clientId: string;
				model?: { configId: string; value: string; label?: string };
				effort?: { configId: string; value: string; label?: string };
			}): Promise<string> => {
				if (!acpSessions) throw new Error("ACP manager is not available on this host.");
				const text = await acpSessions.runOneShotPrompt(workspaceId, {
					clientId: selection.clientId,
					model: selection.model,
					effort: selection.effort,
					prompt,
					allowTools: false,
					throwOnError: true,
					timeoutMs: 180_000,
				});
				if (!text) throw new Error("The ACP agent returned an empty report.");
				return text;
			};
			if (cfg?.acpSelection) {
				return runReportViaAcp(cfg.acpSelection);
			}
			if (cfg?.model) {
				return runDraftGenerationWithAgent({
					workspaceId,
					cwd,
					prompt,
					model: cfg.model,
					...(cfg.thinking ? { thinking: cfg.thinking } : {}),
				});
			}
			try {
				return await runDraftGenerationWithAgent({
					workspaceId,
					cwd,
					prompt,
					...(cfg?.thinking ? { thinking: cfg.thinking } : {}),
				});
			} catch (providerError) {
				const hostCfg = getConfig();
				const fallbackAcp =
					hostCfg.defaultAcp ??
					(() => {
						const enabled = hostCfg.acpClients.find((client) => client.enabled);
						return enabled ? { clientId: enabled.id } : undefined;
					})();
				if (fallbackAcp && acpSessions) {
					return runReportViaAcp(fallbackAcp);
				}
				throw providerError;
			}
		},
		onOutput: (event) => {
			publishScoped(WS_CHANNELS.runsOutput, event);
		},
		onState: (execution) => {
			publishScoped(WS_CHANNELS.runsState, { execution });
		},
		onDraft: (draft) => {
			publishScoped(WS_CHANNELS.runsGeneration, { draft });
		},
	});
	setHostRunsManager(runsManager);
	setRunsToolsManager(runsManager);
	setDiagnosticsPublisher((push) => {
		publishScoped(WS_CHANNELS.editorDiagnostics, push);
	});
	setCodeIndexStatusPublisher((status) => {
		publishScoped(WS_CHANNELS.codeIndexStatus, status);
	});
	startAllProjectsIndexing(
		listProjects()
			.filter((p) => !isChatsContainer(p))
			.map((p) => p.path),
	);
	setModelListingPublisher(publishProviderChanged);

	const initialConfig = getConfig();
	initializeAnalytics({
		...(appVersion ? { appVersion } : {}),
		...(analytics ?? {}),
		foreignFrameRoots: () => installedExtensions()?.codeRoots() ?? [join(dataDir(), "extensions")],
		additionalEnabled: initialAdditionalAnalyticsEnabled(initialConfig),
	});
	configureSurveySource(surveyEndpoint());
	void refreshInAppSurvey();
	observeLoggedErrors((scope, error) =>
		reportError(error, { source: "host_logged", handled: true, scope }),
	);
	reviveTerminalSessions();
	for (const workspace of loadWorkspaces()) provisionInitialTerminal(workspace);

	if (projectPath) {
		try {
			openProject(projectPath);
		} catch {
			log.warn("could not open requested project");
		}
	}

	void observeCurrentSetup();

	const stop = (): void => {
		if (stopping) return;
		stopping = true;
		clearInterval(reviewRefreshTimer);
		clearInterval(abandonmentSummaryTimer);
		abandonmentReports.flush();
		setupObservation.clear();
		runObservation.reset();
		taskObservation.clear();
		observeLoggedErrors(null);
		void shutdownAnalytics();
		stopHostUpdateChecks();
		cancelAllLogins();
		cancelAllMcpProbes();
		stopJbcentralRuntime();
		stopAllWatches();
		stopUserMcpWatch();
		stopInstalledExtensions();
		extensionHost.stopAll();
		stopLocalesWatch();
		stopThemesWatch();
		stopFontsWatch();
		stopSpeechInstall();
		void stopEngine();
		disposeAllSessions();
		void acpSessions?.closeAll();
		void stopAndroidEmulatorManager().catch(() => {});
		void stopBrowserEngine().catch(() => {});
		void disconnectAllDatabases().catch(() => {});
		void stopAllTunnels().catch(() => {});
		for (const timer of reapTimers.values()) clearTimeout(timer);
		reapTimers.clear();
		sockets.clear();
		clearInterval(backpressureReconciler);
		terminalBackpressured.clear();
		requestReplays.clear();
		persistTerminalSessions();
		closeAllTerminals();
		void closeAllDebugSessions();
		restoreSeamDefaults();
		setFeedbackPublisher(null);
		setSettingsPublisher(null);
		setModelsJsonPublisher(null);
		setModelListingPublisher(null);
		setJbcentralAppliedPublisher(() => {});
		setJbcentralChangedPublisher(() => {});
		setAntigravityChangedPublisher(() => {});
		setOpencodeChangedPublisher(() => {});
		setLogoutPublisher(() => {});
		server.stop(true);
	};
	const shutdown = (): Promise<void> => {
		shutdownPromise ??= (async () => {
			stopHostUpdateChecks();
			await Promise.allSettled([
				settleSessionsForShutdown(),
				shutdownAnalytics(),
				acpSessions?.closeAll(),
				stopAndroidEmulatorManager(),
				stopBrowserEngine(),
				disconnectAllDatabases(),
				stopAllTunnels(),
				stopWorkspaceCreations(),
			]);
			await turnTracker.drain();
			await settleCredentialWritesForShutdown();
			stop();
		})();
		return shutdownPromise;
	};

	if (hostUpdate) {
		void checkForHostUpdate();
		hostUpdateTimer = setInterval(() => void checkForHostUpdate(), hostUpdate.intervalMs);
	}

	const startAttributionClaimWhenReady = (): void => {
		const config = getConfig();
		if (config.analyticsEnabled && config.analyticsConsentConfirmed) startAttributionClaim();
	};

	const abandonmentSummaryTimer = setInterval(() => abandonmentReports.flush(), 60_000);
	abandonmentSummaryTimer.unref?.();

	return {
		get port() {
			return server.port ?? port;
		},
		startAttributionClaim: startAttributionClaimWhenReady,
		stop,
		shutdown,
	};
}

function restoreSeamDefaults(): void {
	resetImages();
	setPiTrustSeed(null);
	setSessionProjectResolver(() => null);
	setSessionBashResolver(null);
	setSessionToolsResolver(null);
	setRunSpawnResolver(null);
	setSandboxBrowserResolver(null);
	setDebugEnvironmentResolver(null);
	setDebugPrepareResolver(null);
	setDebugSandboxResolver(null);
	setFileExecutableEnvironmentResolver(null);
	setFileExecutableSpawnResolver(null);
	setFileExecutableBrowserEnvResolver(null);
	setFileExecutableAnalysisRunner(null);
	setFileExecutablePublisher(null);
	setTerminalSpawnResolver(null);
	setSandboxUsageProvider(null);
	resetSandboxManager();
	setSandboxTerminalPublisher(null);
	closeAllSandboxTerminals();
	setTerminalPublisher(() => "unavailable");
	setFeedbackPublisher(null);
	setGithubStarPublisher(null);
	setSearchTextPublisher(null);
	configureSurveySource(null);
	setSkillAdmissionResolver(null);
	setMcpPolicyResolver(null);
	setMcpToolGrantWriter(() => {});
	setMcpTransportResolver(null);
	setSubagentEnabledResolver(null);
	setSubagentsEnabledResolver(null);
	setSubagentConcurrencyResolver(null);
	setAgentReviewEnabledResolver(null);
	setDisabledExtensionsResolver(null);
	setExtensionSettingsResolver(null);
	setDisabledPackagesResolver(null);
	setProjectPublisher(null);
	setTerminalTabsPublisher(() => {});
	setWorkspacePublisher(null);
	setWorkspaceCreationPublisher(null);
	setWorkspaceCreationHandoff(null);
	setWorkspaceCreationAcp(null);
	setWorktreeDirectoryResolver(null);
	setProjectPathGuard(null);
	setPiPackagesPublisher(null);
	setSpeechPublisher(null);
	setWatchPublisher(null);
	setSkillPathClassifier(null);
	setIgnoredPathsResolver(null);
	setFsNudgePublisher(null);
	setWatchStartedPublisher(null);
	setRepoMetaPublisher(null);
	setReviewPublisher(() => {});
	setReviewFailedPublisher(() => {});
	setReviewCommentHandler(null);
	setRequestReviewHandler(null);
	setTitleToolHost(null);
	setProjectToolsHost(null);
	setSandboxToolsHost(null);
	setSettingsPublisher(null);
	setSessionCreatedPublisher(() => {});
	setSessionStatePublisher(() => {});
	setSessionDeletedPublisher(() => {});
	setMcpLoginPublisher(() => {});
	setMcpStatusPublisher(() => {});
	setSessionResourcesPublisher(() => {});
	setTurnPublisher(() => {});
	setArtifactsPublisher(null);
	setSessionPublisher(() => {});
	setExtUiPublisher(() => {});
	setExtUiDialogRouter(null);
	setAcpSessionWorkspaceResolver(null);
	setAcpTitleHandler(null);
	setAcpSkillsResolver(null);
	setAcpSuggestionsRecorder(null);
	setLoginPublisher(() => {});
	setJbcentralAppliedPublisher(() => {});
	setJbcentralChangedPublisher(() => {});
	setAntigravityChangedPublisher(() => {});
	setOpencodeChangedPublisher(() => {});
	setLogoutPublisher(() => {});
	setModelsFilePublisher(null);
	setModelListingPublisher(null);
	setBrowserRealtimePublishers({
		onFrame: () => {},
		onConsole: () => {},
		onNetwork: () => {},
		onDialog: () => {},
	});
	setAndroidFramePublisher(null);
	setAndroidLogPublisher(null);
	setAndroidStatusPublisher(null);
	setToolRevealPublisher(null);
	stopAllLspServers();
	closeAllIndexDbs();
}

async function serveStatic(pathname: string, staticDir: string): Promise<Response> {
	const safe = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, "");
	const requested = safe === "/" || safe === "" ? "index.html" : safe;
	const file = Bun.file(join(staticDir, requested));
	if (await file.exists()) return new Response(file);
	const index = Bun.file(join(staticDir, "index.html"));
	if (await index.exists()) return new Response(index);
	return new Response("not found", { status: 404 });
}
