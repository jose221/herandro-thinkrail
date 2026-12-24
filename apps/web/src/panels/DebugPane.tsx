import {
	RiAddLine,
	RiArrowDownSLine,
	RiArrowRightDownLine,
	RiArrowRightSLine,
	RiArrowRightUpLine,
	RiBugLine,
	RiCloseLine,
	RiCodeSSlashLine,
	RiDeleteBinLine,
	RiMarkPenLine,
	RiPauseLine,
	RiPlayLine,
	RiRestartLine,
	RiSettings3Line,
	RiSkipForwardLine,
	RiStopLine,
} from "@remixicon/react";
import type {
	DebugScope,
	DebugSessionStatus,
	DebugStackFrame,
	DebugVariable,
} from "@thinkrail/contracts";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { FileTypeIcon } from "@thinkrail/ui/file-icon";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@thinkrail/ui/resizable";
import { ToggleSegment } from "@thinkrail/ui/toggle-segment";
import { Toolbar } from "@thinkrail/ui/toolbar";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useState } from "react";
import { fileName } from "../lib";
import { EMPTY_WORKSPACE_DEBUG_STATE, toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import { DebugConsoleHighlightsDialog } from "./DebugConsoleHighlightsDialog";
import {
	launchWorkspaceRunOrDebug,
	loadWorkspaceDebug,
	openDebugJsonInTab,
	stopWorkspaceDebug,
	supportsDebug,
	syncWorkspaceBreakpoints,
} from "./debugActions";
import {
	ansiStyleClasses,
	type ConsoleHighlightPrefs,
	highlightConsoleLine,
	highlightLineClasses,
	highlightMatchClasses,
	loadConsoleHighlightPrefs,
	parseAnsiSegments,
	saveConsoleHighlightPrefs,
} from "./debugConsoleHighlight";
import { openFileAtLine } from "./openTabs";

type InspectorTab = "variables" | "watch" | "console";

const STATUS_KEYS: Record<DebugSessionStatus, MessageKey> = {
	idle: "debug.status.idle",
	starting: "debug.status.starting",
	running: "debug.status.running",
	paused: "debug.status.paused",
	stopped: "debug.status.stopped",
	error: "debug.status.error",
};

const STATUS_DOT: Record<DebugSessionStatus, string> = {
	idle: "bg-text-subtle",
	starting: "bg-feedback-warning",
	running: "bg-feedback-success",
	paused: "bg-feedback-warning",
	stopped: "bg-text-subtle",
	error: "bg-feedback-error",
};

async function fetchFrameScopesAndVariables(
	workspaceId: string,
	frameId: number,
	sessionId?: string,
): Promise<{
	scopes: DebugScope[];
	varsByRef: Record<number, DebugVariable[]>;
	expandedRefs: Record<number, boolean>;
} | null> {
	try {
		const { scopes: loadedScopes } = await getTransport().request("debug.scopes", {
			workspaceId,
			frameId,
			...(sessionId ? { sessionId } : {}),
		});
		const varsByRef: Record<number, DebugVariable[]> = {};
		const expandedRefs: Record<number, boolean> = {};
		for (const scope of loadedScopes) {
			if (!scope.expensive && scope.variablesReference > 0) {
				expandedRefs[scope.variablesReference] = true;
				const { variables } = await getTransport().request("debug.variables", {
					workspaceId,
					variablesReference: scope.variablesReference,
					...(sessionId ? { sessionId } : {}),
				});
				varsByRef[scope.variablesReference] = variables;
			}
		}
		return { scopes: loadedScopes, varsByRef, expandedRefs };
	} catch {
		return null;
	}
}

async function fetchPausedSnapshot(
	workspaceId: string,
	sessionId?: string,
): Promise<{
	frames: DebugStackFrame[];
	selectedFrameId: number | null;
	scopes: DebugScope[];
	varsByRef: Record<number, DebugVariable[]>;
	expandedRefs: Record<number, boolean>;
	watchResults: Record<string, string> | null;
} | null> {
	try {
		const { frames } = await getTransport().request("debug.stackTrace", {
			workspaceId,
			...(sessionId ? { sessionId } : {}),
		});
		const top = frames[0];
		if (!top) {
			return {
				frames,
				selectedFrameId: null,
				scopes: [],
				varsByRef: {},
				expandedRefs: {},
				watchResults: null,
			};
		}
		const scopeData = await fetchFrameScopesAndVariables(workspaceId, top.id, sessionId);
		const watches = (
			useAppStore.getState().debugByWorkspace[workspaceId] ?? EMPTY_WORKSPACE_DEBUG_STATE
		).watchExpressions;
		let watchResults: Record<string, string> | null = null;
		if (watches.length > 0) {
			watchResults = {};
			for (const expr of watches) {
				try {
					const res = await getTransport().request("debug.evaluate", {
						workspaceId,
						expression: expr,
						frameId: top.id,
						context: "watch",
						...(sessionId ? { sessionId } : {}),
					});
					watchResults[expr] = res.result;
				} catch (error) {
					watchResults[expr] = errorText(error);
				}
			}
		}
		return {
			frames,
			selectedFrameId: top.id,
			scopes: scopeData?.scopes ?? [],
			varsByRef: scopeData?.varsByRef ?? {},
			expandedRefs: scopeData?.expandedRefs ?? {},
			watchResults,
		};
	} catch {
		return null;
	}
}

async function fetchVariablesByRef(
	workspaceId: string,
	variablesReference: number,
	sessionId?: string,
): Promise<DebugVariable[] | null> {
	try {
		const { variables } = await getTransport().request("debug.variables", {
			workspaceId,
			variablesReference,
			...(sessionId ? { sessionId } : {}),
		});
		return variables;
	} catch {
		return null;
	}
}

async function sendDebugStepRequest(
	method:
		| "debug.continue"
		| "debug.pause"
		| "debug.stepOver"
		| "debug.stepInto"
		| "debug.stepOut"
		| "debug.restart",
	workspaceId: string,
	sessionId: string | undefined,
	failTitle: string,
): Promise<void> {
	try {
		await getTransport().request(method, {
			workspaceId,
			...(sessionId ? { sessionId } : {}),
		});
	} catch (error) {
		toast.error(errorText(error), failTitle);
	}
}

async function evaluateReplExpression(
	workspaceId: string,
	expression: string,
	frameId: number | null,
	sessionId?: string,
): Promise<{ id: string; expr: string; result: string }> {
	try {
		const res = await getTransport().request("debug.evaluate", {
			workspaceId,
			expression,
			...(frameId !== null ? { frameId } : {}),
			...(sessionId ? { sessionId } : {}),
			context: "repl",
		});
		return { id: `${Date.now()}-${expression}`, expr: expression, result: res.result };
	} catch (error) {
		return { id: `${Date.now()}-${expression}`, expr: expression, result: errorText(error) };
	}
}

export function DebugPane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const supported = useAppStore((s) => supportsDebug(s.protocolVersion));
	const debugState = useAppStore(
		(s) => s.debugByWorkspace[workspaceId] ?? EMPTY_WORKSPACE_DEBUG_STATE,
	);
	const [inspectorTab, setInspectorTab] = useState<InspectorTab>("console");
	const [highlightPrefs, setHighlightPrefs] = useState<ConsoleHighlightPrefs>(() =>
		loadConsoleHighlightPrefs(),
	);
	const [highlightsOpen, setHighlightsOpen] = useState(false);

	const updateHighlightPrefs = useCallback((next: ConsoleHighlightPrefs) => {
		setHighlightPrefs(next);
		saveConsoleHighlightPrefs(next);
	}, []);
	const [frames, setFrames] = useState<DebugStackFrame[]>([]);
	const [selectedFrameId, setSelectedFrameId] = useState<number | null>(null);
	const [scopes, setScopes] = useState<DebugScope[]>([]);
	const [varsByRef, setVarsByRef] = useState<Record<number, DebugVariable[]>>({});
	const [expandedRefs, setExpandedRefs] = useState<Record<number, boolean>>({});
	const [watchInput, setWatchInput] = useState("");
	const [watchResults, setWatchResults] = useState<Record<string, string>>({});
	const [replInput, setReplInput] = useState("");
	const [replLog, setReplLog] = useState<Array<{ id: string; expr: string; result: string }>>([]);

	const session = debugState.activeSession;
	const activeSessionId = session?.sessionId;
	const status: DebugSessionStatus = session?.status ?? "idle";
	const isActive = status === "starting" || status === "running" || status === "paused";
	const isPaused = status === "paused";
	const liveCount = debugState.sessions.filter(
		(item) => item.status === "starting" || item.status === "running" || item.status === "paused",
	).length;
	const showSessionView =
		debugState.sessions.length > 0 || session !== null || debugState.output.length > 0;

	useEffect(() => {
		if (!supported) return;
		void loadWorkspaceDebug(workspaceId);
	}, [supported, workspaceId]);

	const refreshStackAndWatches = useCallback(async () => {
		const snap = await fetchPausedSnapshot(workspaceId, activeSessionId);
		if (!snap) return;
		setFrames(snap.frames);
		setSelectedFrameId(snap.selectedFrameId);
		setScopes(snap.scopes);
		setVarsByRef(snap.varsByRef);
		setExpandedRefs(snap.expandedRefs);
		if (snap.watchResults) setWatchResults(snap.watchResults);
	}, [workspaceId, activeSessionId]);

	useEffect(() => {
		if (isPaused) {
			setInspectorTab("variables");
			void refreshStackAndWatches();
		} else {
			setFrames([]);
			setScopes([]);
			setVarsByRef({});
			setSelectedFrameId(null);
		}
	}, [
		isPaused,
		activeSessionId,
		session?.pausedFrame?.line,
		session?.pausedFrame?.path,
		refreshStackAndWatches,
	]);

	const selectFrame = async (frame: DebugStackFrame) => {
		setSelectedFrameId(frame.id);
		if (frame.path) {
			void openFileAtLine(
				workspaceId,
				frame.path,
				{ line: frame.line, column: frame.column },
				"keep",
			);
		}
		const scopeData = await fetchFrameScopesAndVariables(workspaceId, frame.id, activeSessionId);
		if (!scopeData) return;
		setScopes(scopeData.scopes);
		setVarsByRef(scopeData.varsByRef);
		setExpandedRefs(scopeData.expandedRefs);
	};

	const toggleVarRef = async (ref: number) => {
		if (ref <= 0) return;
		const willOpen = !expandedRefs[ref];
		setExpandedRefs((prev) => ({ ...prev, [ref]: willOpen }));
		if (willOpen && !varsByRef[ref]) {
			const variables = await fetchVariablesByRef(workspaceId, ref, activeSessionId);
			if (variables) {
				setVarsByRef((prev) => ({ ...prev, [ref]: variables }));
			}
		}
	};

	const runStep = async (
		method:
			| "debug.continue"
			| "debug.pause"
			| "debug.stepOver"
			| "debug.stepInto"
			| "debug.stepOut"
			| "debug.restart",
	) => {
		await sendDebugStepRequest(method, workspaceId, activeSessionId, t("debug.actionFailed"));
	};

	const submitRepl = async () => {
		const expr = replInput.trim();
		if (!expr) return;
		setReplInput("");
		const entry = await evaluateReplExpression(workspaceId, expr, selectedFrameId, activeSessionId);
		setReplLog((prev) => [...prev.slice(-100), entry]);
	};

	const addWatch = () => {
		const expr = watchInput.trim();
		if (!expr) return;
		setWatchInput("");
		const next = [...new Set([...debugState.watchExpressions, expr])];
		useAppStore.getState().setDebugWatchExpressions(workspaceId, next);
		if (isPaused) void refreshStackAndWatches();
	};

	const removeWatch = (expr: string) => {
		const next = debugState.watchExpressions.filter((item) => item !== expr);
		useAppStore.getState().setDebugWatchExpressions(workspaceId, next);
	};

	if (!supported) {
		return (
			<div className="flex h-full items-center justify-center p-16 tr-text-ui text-text-muted">
				{t("debug.hostTooOld")}
			</div>
		);
	}

	return (
		<div
			data-testid="debug-pane"
			className="flex h-full min-h-0 flex-col bg-container-workspace-bg"
		>
			<Toolbar
				aria-label={t("debug.title")}
				className="flex h-panel-header-row shrink-0 items-center justify-between gap-8 border-border-default border-b bg-container-header-bg px-12"
			>
				<div className="flex min-w-0 items-center gap-6">
					<span className={cn("size-8 shrink-0 rounded-full", STATUS_DOT[status])} />
					<span className="min-w-0 truncate tr-text-ui text-text-default">
						{session?.configName ?? t("debug.title")}
					</span>
					<span className="shrink-0 tr-text-metadata text-text-muted">
						{isPaused && session?.pausedFrame?.path
							? t("debug.pausedAt", {
									location: `${fileName(session.pausedFrame.path)}:${session.pausedFrame.line}`,
								})
							: t(STATUS_KEYS[status])}
					</span>
				</div>

				<div className="flex shrink-0 items-center gap-2">
					{isActive ? (
						<>
							{session?.mode === "debug" ? (
								<>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiPlayLine}
										label={t("debug.continue")}
										tooltip={t("debug.continue")}
										disabled={!isPaused}
										onClick={() => void runStep("debug.continue")}
									/>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiPauseLine}
										label={t("debug.pause")}
										tooltip={t("debug.pause")}
										disabled={isPaused}
										onClick={() => void runStep("debug.pause")}
									/>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiSkipForwardLine}
										label={t("debug.stepOver")}
										tooltip={t("debug.stepOver")}
										disabled={!isPaused}
										onClick={() => void runStep("debug.stepOver")}
									/>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiArrowRightDownLine}
										label={t("debug.stepInto")}
										tooltip={t("debug.stepInto")}
										disabled={!isPaused}
										onClick={() => void runStep("debug.stepInto")}
									/>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiArrowRightUpLine}
										label={t("debug.stepOut")}
										tooltip={t("debug.stepOut")}
										disabled={!isPaused}
										onClick={() => void runStep("debug.stepOut")}
									/>
								</>
							) : null}
							<IconButton
								size="s"
								variant="ghost"
								icon={RiRestartLine}
								label={t("debug.restart")}
								tooltip={t("debug.restart")}
								onClick={() => void runStep("debug.restart")}
							/>
							<IconButton
								size="s"
								variant="destructive"
								icon={RiStopLine}
								label={t("debug.stop")}
								tooltip={t("debug.stop")}
								onClick={() => void stopWorkspaceDebug(workspaceId, activeSessionId)}
							/>
							{liveCount > 1 ? (
								<Button
									size="s"
									variant="ghost"
									onClick={() => void stopWorkspaceDebug(workspaceId, undefined, true)}
								>
									{t("debug.stopAll")}
								</Button>
							) : null}
						</>
					) : (
						<>
							<IconButton
								size="s"
								variant="ghost"
								icon={RiAddLine}
								label={t("debug.newSession")}
								tooltip={t("debug.newSession")}
								onClick={() => void launchWorkspaceRunOrDebug(workspaceId, "debug")}
							/>
							<IconButton
								size="s"
								variant="ghost"
								icon={RiCodeSSlashLine}
								label={t("debug.editDebugJson")}
								tooltip={t("debug.editDebugJson")}
								onClick={() => void openDebugJsonInTab(workspaceId)}
							/>
							<IconButton
								size="s"
								variant="ghost"
								icon={RiSettings3Line}
								label={t("debug.editConfigs")}
								tooltip={t("debug.editConfigs")}
								onClick={() => useAppStore.getState().setDebugConfigDialogOpen(true)}
							/>
						</>
					)}
				</div>
			</Toolbar>

			{debugState.sessions.length > 0 ? (
				<div
					data-testid="debug-sessions-strip"
					className="flex shrink-0 items-center gap-2 overflow-x-auto px-12 py-4"
				>
					{debugState.sessions.map((item) => {
						const selected = item.sessionId === activeSessionId;
						const itemLive =
							item.status === "starting" || item.status === "running" || item.status === "paused";
						return (
							<div
								key={item.sessionId}
								className={cn(
									"flex shrink-0 items-center gap-6 rounded-sm px-8 py-4 tr-text-metadata transition-colors",
									selected
										? "bg-control-bg-selected text-text-default"
										: "text-text-muted hover:bg-control-bg-hovered hover:text-text-default",
								)}
							>
								<button
									type="button"
									onClick={() =>
										useAppStore.getState().setSelectedDebugSession(workspaceId, item.sessionId)
									}
									className="flex items-center gap-6 rounded-sm focus-visible:focus-ring"
								>
									<span className={cn("size-6 shrink-0 rounded-full", STATUS_DOT[item.status])} />
									<span className="max-w-[12rem] truncate">{item.configName}</span>
									<span className="uppercase text-text-subtle">{item.adapterType}</span>
								</button>
								<button
									type="button"
									aria-label={itemLive ? t("debug.stop") : t("debug.closeSession")}
									title={itemLive ? t("debug.stop") : t("debug.closeSession")}
									onClick={() => {
										if (itemLive) {
											void stopWorkspaceDebug(workspaceId, item.sessionId);
										} else {
											useAppStore.getState().dismissDebugSession(workspaceId, item.sessionId);
										}
									}}
									className="rounded-sm p-2 text-text-subtle hover:bg-control-bg-hovered hover:text-text-default focus-visible:focus-ring"
								>
									<RiCloseLine className="size-12" />
								</button>
							</div>
						);
					})}
				</div>
			) : null}

			<ResizablePanelGroup direction="horizontal" className="min-h-0 flex-1">
				<ResizablePanel
					defaultSize={38}
					minSize={18}
					maxSize={70}
					collapsible
					collapsedSize={0}
					className="min-w-0"
				>
					<aside data-testid="debug-breakpoints-sidebar" className="flex h-full min-w-0 flex-col">
						{isPaused || frames.length > 0 ? (
							<ResizablePanelGroup direction="vertical" className="min-h-0 flex-1">
								<ResizablePanel defaultSize={55} minSize={20}>
									<div className="flex h-full min-h-0 flex-col">
										<div className="flex shrink-0 items-center justify-between gap-4 px-12 pt-8 pb-4">
											<div className="flex min-w-0 items-baseline gap-6">
												<span className="truncate tr-text-eyebrow text-text-muted">
													{t("debug.breakpoints")}
												</span>
												<span className="shrink-0 tabular-nums tr-text-metadata text-text-subtle">
													{debugState.breakpoints.length}
												</span>
											</div>
											{debugState.breakpoints.length > 0 ? (
												<IconButton
													size="s"
													variant="ghost"
													icon={RiDeleteBinLine}
													label={t("debug.clearAllBreakpoints")}
													tooltip={t("debug.clearAllBreakpoints")}
													onClick={() => void syncWorkspaceBreakpoints(workspaceId, [])}
												/>
											) : null}
										</div>

										<div className="min-h-0 flex-1 overflow-y-auto p-8">
											{debugState.breakpoints.length === 0 ? (
												<p className="px-4 py-8 tr-text-metadata text-text-subtle">
													{t("debug.noBreakpoints")}
												</p>
											) : (
												<ul className="flex flex-col gap-4">
													{debugState.breakpoints.map((bp) => (
														<li
															key={bp.id}
															className="group flex min-w-0 items-center gap-6 rounded-sm px-8 py-2 hover:bg-control-bg-hovered"
														>
															<input
																type="checkbox"
																checked={bp.enabled}
																className="shrink-0"
																onChange={(e) => {
																	const next = debugState.breakpoints.map((item) =>
																		item.id === bp.id
																			? { ...item, enabled: e.target.checked }
																			: item,
																	);
																	void syncWorkspaceBreakpoints(workspaceId, next);
																}}
															/>
															<button
																type="button"
																onClick={() =>
																	void openFileAtLine(
																		workspaceId,
																		bp.path,
																		{ line: bp.line },
																		"keep",
																	)
																}
																className="flex min-w-0 flex-1 items-center gap-6 text-left tr-text-metadata text-text-default"
																title={`${bp.path}:${bp.line}`}
															>
																<FileTypeIcon path={bp.path} className="size-12 shrink-0" />
																<span className="min-w-0 flex-1 truncate">{fileName(bp.path)}</span>
																<span className="shrink-0 tabular-nums text-text-subtle">
																	:{bp.line}
																</span>
															</button>
															<IconButton
																size="s"
																variant="ghost"
																icon={RiCloseLine}
																label={t("debug.removeBreakpoint")}
																onClick={() =>
																	void syncWorkspaceBreakpoints(
																		workspaceId,
																		debugState.breakpoints.filter((item) => item.id !== bp.id),
																	)
																}
															/>
														</li>
													))}
												</ul>
											)}
										</div>
									</div>
								</ResizablePanel>
								<ResizableHandle />
								<ResizablePanel defaultSize={45} minSize={20}>
									<div className="flex h-full min-h-0 flex-col">
										<div className="shrink-0 px-12 pt-8 pb-4 tr-text-eyebrow text-text-muted">
											{t("debug.callStack")}
										</div>
										<div className="min-h-0 flex-1 overflow-y-auto p-8">
											{frames.length === 0 ? (
												<p className="p-4 tr-text-metadata text-text-subtle">
													{t("debug.noFrames")}
												</p>
											) : (
												<ul className="flex flex-col gap-2">
													{frames.map((frame) => (
														<li key={frame.id}>
															<button
																type="button"
																onClick={() => void selectFrame(frame)}
																className={cn(
																	"flex w-full items-center justify-between gap-6 rounded-sm px-8 py-4 text-left tr-text-metadata",
																	selectedFrameId === frame.id
																		? "bg-control-bg-selected text-text-default"
																		: "text-text-muted hover:bg-control-bg-hovered",
																)}
															>
																<span className="min-w-0 truncate">{frame.name}</span>
																{frame.path ? (
																	<span className="shrink-0 tabular-nums text-text-subtle">
																		{fileName(frame.path)}:{frame.line}
																	</span>
																) : null}
															</button>
														</li>
													))}
												</ul>
											)}
										</div>
									</div>
								</ResizablePanel>
							</ResizablePanelGroup>
						) : (
							<>
								<div className="flex shrink-0 items-center justify-between gap-4 px-12 pt-8 pb-4">
									<div className="flex min-w-0 items-baseline gap-6">
										<span className="truncate tr-text-eyebrow text-text-muted">
											{t("debug.breakpoints")}
										</span>
										<span className="shrink-0 tabular-nums tr-text-metadata text-text-subtle">
											{debugState.breakpoints.length}
										</span>
									</div>
									{debugState.breakpoints.length > 0 ? (
										<IconButton
											size="s"
											variant="ghost"
											icon={RiDeleteBinLine}
											label={t("debug.clearAllBreakpoints")}
											tooltip={t("debug.clearAllBreakpoints")}
											onClick={() => void syncWorkspaceBreakpoints(workspaceId, [])}
										/>
									) : null}
								</div>

								<div className="min-h-0 flex-1 overflow-y-auto p-8">
									{debugState.breakpoints.length === 0 ? (
										<p className="px-4 py-8 tr-text-metadata text-text-subtle">
											{t("debug.noBreakpoints")}
										</p>
									) : (
										<ul className="flex flex-col gap-4">
											{debugState.breakpoints.map((bp) => (
												<li
													key={bp.id}
													className="group flex min-w-0 items-center gap-6 rounded-sm px-8 py-2 hover:bg-control-bg-hovered"
												>
													<input
														type="checkbox"
														checked={bp.enabled}
														className="shrink-0"
														onChange={(e) => {
															const next = debugState.breakpoints.map((item) =>
																item.id === bp.id ? { ...item, enabled: e.target.checked } : item,
															);
															void syncWorkspaceBreakpoints(workspaceId, next);
														}}
													/>
													<button
														type="button"
														onClick={() =>
															void openFileAtLine(workspaceId, bp.path, { line: bp.line }, "keep")
														}
														className="flex min-w-0 flex-1 items-center gap-6 text-left tr-text-metadata text-text-default"
														title={`${bp.path}:${bp.line}`}
													>
														<FileTypeIcon path={bp.path} className="size-12 shrink-0" />
														<span className="min-w-0 flex-1 truncate">{fileName(bp.path)}</span>
														<span className="shrink-0 tabular-nums text-text-subtle">
															:{bp.line}
														</span>
													</button>
													<IconButton
														size="s"
														variant="ghost"
														icon={RiCloseLine}
														label={t("debug.removeBreakpoint")}
														onClick={() =>
															void syncWorkspaceBreakpoints(
																workspaceId,
																debugState.breakpoints.filter((item) => item.id !== bp.id),
															)
														}
													/>
												</li>
											))}
										</ul>
									)}
								</div>
							</>
						)}
					</aside>
				</ResizablePanel>

				<ResizableHandle data-testid="debug-breakpoints-resize" />

				<ResizablePanel defaultSize={62} minSize={30} className="min-w-0">
					<div className="flex h-full min-w-0 flex-col">
						{!showSessionView ? (
							<div className="flex h-full flex-col items-center justify-center gap-12 p-16">
								<div className="flex flex-wrap items-center justify-center gap-4">
									<Button
										variant="primary"
										size="s"
										iconLeft={RiAddLine}
										data-testid="debug-new-session"
										onClick={() => void launchWorkspaceRunOrDebug(workspaceId, "debug")}
									>
										{t("debug.newSession")}
									</Button>
									<Button
										variant="ghost"
										size="s"
										iconLeft={RiPlayLine}
										onClick={() => void launchWorkspaceRunOrDebug(workspaceId, "run")}
									>
										{t("debug.run")}
									</Button>
								</div>
								<div className="flex flex-wrap items-center justify-center gap-4">
									<Button
										variant="ghost"
										size="s"
										iconLeft={RiCodeSSlashLine}
										data-testid="debug-edit-json"
										onClick={() => void openDebugJsonInTab(workspaceId)}
									>
										{t("debug.editDebugJson")}
									</Button>
									<Button
										variant="ghost"
										size="s"
										iconLeft={RiSettings3Line}
										data-testid="debug-edit-configs"
										onClick={() => useAppStore.getState().setDebugConfigDialogOpen(true)}
									>
										{t("debug.editConfigs")}
									</Button>
								</div>
								{debugState.adapters.length > 0 ? (
									<div className="flex max-w-xl flex-col items-center gap-4">
										<span className="tr-text-eyebrow text-text-subtle">
											{t("debug.adaptersTitle")}
										</span>
										<div className="flex flex-wrap items-center justify-center gap-x-12 gap-y-2">
											{[...debugState.adapters]
												.filter((a) => a.type !== "dap" && a.type !== "shell")
												.sort((a, b) => Number(b.available) - Number(a.available))
												.map((adapter) => (
													<span
														key={adapter.type}
														title={adapter.binaryPath ?? adapter.installHint}
														className={cn(
															"inline-flex items-center gap-4 tr-text-metadata",
															adapter.available ? "text-text-muted" : "text-text-subtle",
														)}
													>
														<span
															className={cn(
																"size-6 rounded-full",
																adapter.available ? "bg-feedback-success" : "bg-text-subtle",
															)}
														/>
														<span className="uppercase">{adapter.type}</span>
													</span>
												))}
										</div>
									</div>
								) : null}
							</div>
						) : (
							<>
								<div className="flex shrink-0 items-center gap-4 border-border-default border-b px-12 py-4">
									<ToggleSegment
										testid="debug-tab-variables"
										label={t("debug.variables")}
										active={inspectorTab === "variables"}
										onClick={() => setInspectorTab("variables")}
									/>
									<ToggleSegment
										testid="debug-tab-watch"
										label={t("debug.watch")}
										active={inspectorTab === "watch"}
										onClick={() => setInspectorTab("watch")}
									/>
									<ToggleSegment
										testid="debug-tab-console"
										label={t("debug.console")}
										active={inspectorTab === "console"}
										onClick={() => setInspectorTab("console")}
									/>
									{inspectorTab === "console" ? (
										<div className="ml-auto flex items-center gap-2">
											<IconButton
												size="s"
												variant="ghost"
												selected={highlightsOpen || highlightPrefs.enabled}
												icon={RiMarkPenLine}
												label={t("debug.highlights.button")}
												tooltip={t("debug.highlights.button")}
												data-testid="debug-highlights-toggle"
												onClick={() => setHighlightsOpen(true)}
											/>
											{debugState.output.length > 0 || replLog.length > 0 ? (
												<IconButton
													size="s"
													variant="ghost"
													icon={RiDeleteBinLine}
													label={t("debug.clearConsole")}
													tooltip={t("debug.clearConsole")}
													onClick={() => {
														useAppStore.getState().clearDebugOutput(workspaceId);
														setReplLog([]);
													}}
												/>
											) : null}
										</div>
									) : null}
								</div>

								{inspectorTab === "variables" ? (
									<div className="min-h-0 flex-1 overflow-y-auto p-8">
										{!isPaused || scopes.length === 0 ? (
											<p className="tr-text-metadata text-text-subtle">{t("debug.noVariables")}</p>
										) : (
											<div className="flex flex-col gap-6">
												{scopes.map((scope) => (
													<div key={`${scope.name}-${scope.variablesReference}`}>
														<button
															type="button"
															onClick={() => void toggleVarRef(scope.variablesReference)}
															className="flex items-center gap-4 tr-text-metadata text-text-default"
														>
															{expandedRefs[scope.variablesReference] ? (
																<RiArrowDownSLine className="size-12" />
															) : (
																<RiArrowRightSLine className="size-12" />
															)}
															<span>{scope.name}</span>
														</button>
														{expandedRefs[scope.variablesReference] ? (
															<VariableList
																variables={varsByRef[scope.variablesReference] ?? []}
																varsByRef={varsByRef}
																expandedRefs={expandedRefs}
																onToggleRef={toggleVarRef}
															/>
														) : null}
													</div>
												))}
											</div>
										)}
									</div>
								) : null}

								{inspectorTab === "watch" ? (
									<div className="flex min-h-0 flex-1 flex-col p-8">
										<form
											onSubmit={(e) => {
												e.preventDefault();
												addWatch();
											}}
											className="mb-8 flex gap-4"
										>
											<input
												type="text"
												value={watchInput}
												placeholder={t("debug.addWatch")}
												onChange={(e) => setWatchInput(e.target.value)}
												className="min-h-28 flex-1 rounded-sm border border-control-border-default bg-control-bg px-8 tr-code-text-small text-text-default placeholder:text-text-muted focus-visible:border-control-border-active focus-visible:focus-ring"
											/>
											<IconButton
												size="s"
												variant="ghost"
												icon={RiAddLine}
												label={t("debug.addWatch")}
												type="submit"
											/>
										</form>
										<div className="min-h-0 flex-1 overflow-y-auto">
											{debugState.watchExpressions.length === 0 ? (
												<p className="tr-text-metadata text-text-subtle">{t("debug.noWatch")}</p>
											) : (
												<ul className="flex flex-col gap-4">
													{debugState.watchExpressions.map((expr) => (
														<li
															key={expr}
															className="flex items-center justify-between gap-8 rounded-sm border border-border-muted px-8 py-4 tr-code-text-small"
														>
															<span className="truncate text-series-1">{expr}</span>
															<span className="min-w-0 flex-1 truncate text-right text-text-default">
																{watchResults[expr] ?? ""}
															</span>
															<IconButton
																size="s"
																variant="ghost"
																icon={RiCloseLine}
																label={t("common.delete")}
																onClick={() => removeWatch(expr)}
															/>
														</li>
													))}
												</ul>
											)}
										</div>
									</div>
								) : null}

								{inspectorTab === "console" ? (
									<div className="flex min-h-0 flex-1 flex-col">
										<div className="min-h-0 flex-1 overflow-y-auto p-6 tr-code-text-small">
											{debugState.output.length === 0 && replLog.length === 0 ? (
												<p className="px-4 tr-text-metadata text-text-subtle">
													{t("debug.noOutput")}
												</p>
											) : (
												<div className="flex flex-col gap-2">
													{debugState.output.map((entry) => {
														const lines = entry.text.split("\n");
														return lines.map((line, idx) => {
															const highlighted = highlightConsoleLine(
																line,
																highlightPrefs.rules,
																highlightPrefs.enabled,
															);
															const baseColor =
																entry.category === "stderr"
																	? "text-feedback-error"
																	: entry.category === "system"
																		? "text-text-subtle"
																		: "text-text-default";
															return (
																<pre
																	key={`${entry.id}-${idx}`}
																	className={cn(
																		"whitespace-pre-wrap break-words rounded-xs px-4 py-2 tr-code-text-small transition-colors hover:bg-control-bg-hovered",
																		highlighted.lineRule
																			? highlightLineClasses(highlighted.lineRule)
																			: baseColor,
																	)}
																>
																	{highlighted.segments.map((seg, segIdx) => {
																		const classes = cn(
																			ansiStyleClasses(seg.ansi),
																			seg.highlight ? highlightMatchClasses(seg.highlight) : "",
																		);
																		return classes ? (
																			<span key={segIdx} className={classes}>
																				{seg.text}
																			</span>
																		) : (
																			seg.text
																		);
																	})}
																</pre>
															);
														});
													})}
													{replLog.map((item) => {
														const parsed = parseAnsiSegments(item.result);
														return (
															<div key={item.id} className="mt-2 border-border-muted border-t pt-2">
																<div className="px-4 text-series-1">{`> ${item.expr}`}</div>
																<pre className="whitespace-pre-wrap break-words px-4 tr-code-text-small text-text-default">
																	{parsed.map((seg, segIdx) => {
																		const classes = ansiStyleClasses(seg.ansi);
																		return classes ? (
																			<span key={segIdx} className={classes}>
																				{seg.text}
																			</span>
																		) : (
																			seg.text
																		);
																	})}
																</pre>
															</div>
														);
													})}
												</div>
											)}
										</div>
										{session?.mode === "debug" ? (
											<form
												onSubmit={(e) => {
													e.preventDefault();
													void submitRepl();
												}}
												className="flex shrink-0 items-center gap-6 border-border-default border-t px-8 py-4"
											>
												<RiBugLine className="size-12 shrink-0 text-text-subtle" />
												<input
													type="text"
													value={replInput}
													placeholder={t("debug.evalPlaceholder")}
													onChange={(e) => setReplInput(e.target.value)}
													className="min-h-24 flex-1 rounded-sm bg-transparent px-4 tr-code-text-small text-text-default placeholder:text-text-subtle focus-visible:focus-ring"
												/>
											</form>
										) : null}
									</div>
								) : null}
							</>
						)}
					</div>
				</ResizablePanel>
			</ResizablePanelGroup>
			<DebugConsoleHighlightsDialog
				open={highlightsOpen}
				onOpenChange={setHighlightsOpen}
				prefs={highlightPrefs}
				onChange={updateHighlightPrefs}
			/>
		</div>
	);
}

function VariableList({
	variables,
	varsByRef,
	expandedRefs,
	onToggleRef,
}: {
	variables: readonly DebugVariable[];
	varsByRef: Readonly<Record<number, DebugVariable[]>>;
	expandedRefs: Readonly<Record<number, boolean>>;
	onToggleRef: (ref: number) => Promise<void>;
}) {
	return (
		<ul className="ml-12 flex flex-col gap-2 pt-2">
			{variables.map((v) => {
				const expandable = v.variablesReference > 0;
				const expanded = Boolean(expandedRefs[v.variablesReference]);
				return (
					<li key={`${v.name}-${v.variablesReference}`} className="flex flex-col">
						<div className="flex items-baseline gap-4 tr-code-text-small">
							{expandable ? (
								<button
									type="button"
									onClick={() => void onToggleRef(v.variablesReference)}
									className="inline-flex items-center text-text-muted"
								>
									{expanded ? (
										<RiArrowDownSLine className="size-12" />
									) : (
										<RiArrowRightSLine className="size-12" />
									)}
								</button>
							) : (
								<span className="inline-block w-12 shrink-0" />
							)}
							<span className="shrink-0 text-series-1">{v.name}</span>
							<span className="text-text-subtle">=</span>
							<span className="min-w-0 truncate text-text-default">{v.value}</span>
							{v.type ? <span className="shrink-0 text-text-subtle">{v.type}</span> : null}
						</div>
						{expandable && expanded ? (
							<VariableList
								variables={varsByRef[v.variablesReference] ?? []}
								varsByRef={varsByRef}
								expandedRefs={expandedRefs}
								onToggleRef={onToggleRef}
							/>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}
