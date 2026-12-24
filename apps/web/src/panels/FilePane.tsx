import {
	RiArrowGoBackLine,
	RiCloseCircleLine,
	RiCloseLine,
	RiCodeSSlashLine,
	RiDownloadLine,
	RiErrorWarningLine,
	RiExternalLinkLine,
	RiFileCopyLine,
	RiFilePdf2Line,
	RiFolderOpenLine,
	RiGroupLine,
	RiHistoryLine,
	RiInformationLine,
	RiLinkM,
	RiMoreFill,
	RiSave3Line,
} from "@remixicon/react";
import {
	type CodeIndexStatus,
	type EditorDiagnostic,
	type GitBlameLine,
	type GitFileCommit,
	IDE_USAGES_EVENT,
	type IdeLocation,
	type IdeNavigationSource,
	type IdeUsagesMode,
	WS_CHANNELS,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import {
	describeResource,
	PENDING_TEXT_META,
	RendererToggles,
	RendererView,
	type ResourceDebugOverlay,
	rendererImplementationKey,
	resourceContent,
	SOURCE_RENDERER_ID,
	UnplacedReviewStrip,
	useRendererSelection,
} from "@thinkrail/resource-renderers";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@thinkrail/ui/dropdown-menu";
import { FileTypeIcon } from "@thinkrail/ui/file-icon";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { Toolbar } from "@thinkrail/ui/toolbar";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { copyText, fileName, isPhoneViewport } from "../lib";
import {
	EMPTY_WORKSPACE_DEBUG_STATE,
	type FileTab,
	selectWorkspaceById,
	toast,
	useAppStore,
} from "../store";
import { errorText, getTransport } from "../transport";
import { supportsDebug, toggleWorkspaceBreakpoint } from "./debugActions";
import { FileUsagesPanel } from "./FileUsagesPanel";
import {
	copyWorkspacePath,
	openWithDefaultApp,
	revealInFileManager,
	saveFileTab,
	supportsEditorCoding,
	supportsFsOpenExternally,
	supportsFsReveal,
} from "./fileTreeActions";
import {
	copyRichMarkdownHtml,
	extractReportTitle,
	triggerFileDownload,
} from "./markdownReportExport";
import { OpenInBrowserButton, useOpensInBrowser } from "./OpenInBrowserButton";
import { openFileAtLine, openFileInTab } from "./openTabs";
import { useFileManagerReveal } from "./RevealMenuItems";
import { resourceBytesUrl, useResetViewStateOnImplementationChange } from "./resourcePane";
import { reviewFlagFor } from "./reviewModel";
import { SendReviewButton } from "./SendReviewButton";
import { useLiveTabContent } from "./useLiveTabContent";
import { useFileReview } from "./useReviewCommenting";

const loading = <LoadingRegion rows={12} className="h-full p-12" testId="file-pane-loading" />;

function wordAtPosition(text: string | undefined, line: number, column: number): string {
	if (!text) return "";
	const lines = text.split(/\r?\n/);
	const raw = lines[line - 1] ?? "";
	let start = Math.max(0, Math.min(raw.length, column - 1));
	let end = start;
	const isWord = (ch: string) => /[A-Za-z0-9_$]/.test(ch);
	while (start > 0 && isWord(raw[start - 1] ?? "")) start--;
	while (end < raw.length && isWord(raw[end] ?? "")) end++;
	return raw.slice(start, end);
}

export function FilePane({ tab }: { tab: FileTab }) {
	const t = useT();
	const [cursor, setCursor] = useState({ line: 1, column: 1 });
	const [usagesPopup, setUsagesPopup] = useState<{
		symbol: string;
		mode: IdeUsagesMode;
		items: IdeLocation[];
		source: IdeNavigationSource;
		loading: boolean;
	} | null>(null);
	const [blameOpen, setBlameOpen] = useState(false);
	const [blameLines, setBlameLines] = useState<GitBlameLine[]>([]);
	const [historyOpen, setHistoryOpen] = useState(false);
	const [historyCommits, setHistoryCommits] = useState<GitFileCommit[]>([]);
	const [diagnostics, setDiagnostics] = useState<readonly EditorDiagnostic[]>([]);
	const [problemsOpen, setProblemsOpen] = useState(false);
	const [indexStatus, setIndexStatus] = useState<CodeIndexStatus | null>(null);
	const [exportingPdf, setExportingPdf] = useState(false);
	const viewerRef = useRef<HTMLDivElement>(null);
	const setTabRenderer = useAppStore((state) => state.setTabRenderer);
	const codingSupported = useAppStore((state) => supportsEditorCoding(state.protocolVersion));
	const revealSupported = useAppStore((state) => supportsFsReveal(state.protocolVersion));
	const openExternalSupported = useAppStore((state) =>
		supportsFsOpenExternally(state.protocolVersion),
	);
	const revealLabel = useFileManagerReveal().label;
	const debugSupported = useAppStore((state) => supportsDebug(state.protocolVersion));
	const debugState = useAppStore(
		(state) => state.debugByWorkspace[tab.workspaceId] ?? EMPTY_WORKSPACE_DEBUG_STATE,
	);
	const review = useFileReview(tab.workspaceId, tab.path, "inline");
	const reviewable = useAppStore(
		(state) => selectWorkspaceById(state, tab.workspaceId)?.kind !== "chat",
	);
	const reviewComments = useAppStore(
		(state) => state.reviewsByWorkspace[tab.workspaceId]?.comments,
	);
	const fileHasDraft = useMemo(
		() => reviewFlagFor(reviewComments, tab.path) === "draft",
		[reviewComments, tab.path],
	);

	useLiveTabContent(tab, {
		read: () =>
			getTransport().request("fs.readFile", { workspaceId: tab.workspaceId, path: tab.path }),
		applyFresh: ({ content, meta }, tick) =>
			useAppStore.getState().updateFileTabContent(tab.workspaceId, tab.id, content, meta, tick),
		keepCurrent: (tick) =>
			useAppStore
				.getState()
				.updateFileTabContent(tab.workspaceId, tab.id, tab.content, tab.meta, tick),
	});

	const resource = useMemo(
		() => describeResource(tab.workspaceId, tab.path, tab.meta ?? PENDING_TEXT_META),
		[tab.workspaceId, tab.path, tab.meta],
	);
	const { mobile, candidates, renderer, implementationKey, placedThreadIds, onPlacedThreadIds } =
		useRendererSelection(resource, "view", tab.rendererId);
	useResetViewStateOnImplementationChange(tab.workspaceId, tab.id, implementationKey);
	const displayedText = tab.draftContent ?? tab.content;
	const content = resourceContent(displayedText, tab.meta, () =>
		resourceBytesUrl(tab.workspaceId, tab.path),
	);
	const openUsages = useCallback(
		(line: number, column: number, mode: IdeUsagesMode) => {
			const symbol = wordAtPosition(displayedText, line, column);
			if (!symbol) return;
			setUsagesPopup({ symbol, mode, items: [], source: "index", loading: true });
			const request =
				mode === "implementations"
					? getTransport().request("ide.implementations", {
							workspaceId: tab.workspaceId,
							path: tab.path,
							text: displayedText,
							line,
							column,
						})
					: getTransport().request("ide.references", {
							workspaceId: tab.workspaceId,
							path: tab.path,
							text: displayedText,
							line,
							column,
							includeDeclaration: true,
						});
			void request
				.then((result) =>
					setUsagesPopup({
						symbol,
						mode,
						items: result.locations,
						source: result.source,
						loading: false,
					}),
				)
				.catch(() => setUsagesPopup({ symbol, mode, items: [], source: "index", loading: false }));
		},
		[displayedText, tab.path, tab.workspaceId],
	);

	useEffect(() => {
		const onUsages = (event: Event) => {
			const detail = (
				event as CustomEvent<{
					workspaceId?: string;
					path?: string;
					line?: number;
					column?: number;
					mode?: IdeUsagesMode;
				}>
			).detail;
			if (!detail || detail.workspaceId !== tab.workspaceId || detail.path !== tab.path) return;
			if (typeof detail.line !== "number" || typeof detail.column !== "number") return;
			openUsages(detail.line, detail.column, detail.mode ?? "references");
		};
		window.addEventListener(IDE_USAGES_EVENT, onUsages);
		return () => window.removeEventListener(IDE_USAGES_EVENT, onUsages);
	}, [openUsages, tab.workspaceId, tab.path]);

	useEffect(() => {
		let cancelled = false;
		const wsPath = selectWorkspaceById(useAppStore.getState(), tab.workspaceId)?.worktreePath;
		void getTransport()
			.request("codeIndex.status", { workspaceId: tab.workspaceId })
			.then((status) => {
				if (!cancelled && status.workspaceRoot) setIndexStatus(status);
			})
			.catch(() => {});
		const unsub = getTransport().subscribe(WS_CHANNELS.codeIndexStatus, (raw) => {
			const status = raw as CodeIndexStatus | undefined;
			if (!status || (wsPath && status.workspaceRoot !== wsPath)) return;
			setIndexStatus(status);
		});
		return () => {
			cancelled = true;
			unsub();
		};
	}, [tab.workspaceId]);

	const reviews = reviewable ? [review.worktree] : [];
	const opensInBrowser = useOpensInBrowser(tab.path);
	const canEdit =
		codingSupported &&
		!mobile &&
		renderer.id === SOURCE_RENDERER_ID &&
		(tab.meta?.text ?? true) &&
		content.kind === "text";
	const sourceSurface = !mobile && renderer.id === SOURCE_RENDERER_ID && content.kind === "text";

	const handleChange = useCallback(
		(nextValue: string) => {
			useAppStore.getState().setFileTabDraft(tab.workspaceId, tab.id, nextValue);
		},
		[tab.workspaceId, tab.id],
	);

	const handleSave = useCallback(() => {
		if (!canEdit) return;
		void saveFileTab(tab.workspaceId, tab.id);
	}, [canEdit, tab.workspaceId, tab.id]);

	const handleRevert = useCallback(() => {
		useAppStore.getState().revertFileTabDraft(tab.workspaceId, tab.id);
	}, [tab.workspaceId, tab.id]);

	const debugOverlay = useMemo<ResourceDebugOverlay | undefined>(() => {
		if (!debugSupported || !reviewable || mobile || renderer.id !== SOURCE_RENDERER_ID) {
			return undefined;
		}
		const fileBreakpoints = debugState.breakpoints
			.filter((bp) => bp.path === tab.path)
			.map((bp) => ({
				line: bp.line,
				enabled: bp.enabled,
				...(bp.verified !== undefined ? { verified: bp.verified } : {}),
				...(bp.condition ? { condition: bp.condition } : {}),
			}));
		const pausedLine =
			debugState.activeSession?.status === "paused" &&
			debugState.activeSession.pausedFrame?.path === tab.path
				? debugState.activeSession.pausedFrame.line
				: null;
		return {
			breakpoints: fileBreakpoints,
			pausedLine,
			onToggleBreakpoint: (line) => void toggleWorkspaceBreakpoint(tab.workspaceId, tab.path, line),
		};
	}, [
		debugSupported,
		reviewable,
		mobile,
		renderer.id,
		debugState.breakpoints,
		debugState.activeSession,
		tab.workspaceId,
		tab.path,
	]);

	const errorCount = useMemo(
		() => diagnostics.filter((d) => d.severity === "error").length,
		[diagnostics],
	);
	const warningCount = useMemo(
		() => diagnostics.filter((d) => d.severity === "warning").length,
		[diagnostics],
	);
	const diagnosticSource = useMemo(() => {
		const sources = [...new Set(diagnostics.map((d) => d.source).filter(Boolean))];
		return sources[0] ?? null;
	}, [diagnostics]);
	const handleDiagnosticsChange = useCallback((next: readonly EditorDiagnostic[]) => {
		setDiagnostics(next);
	}, []);

	const saveViewState = (state: unknown) => {
		const current = useAppStore
			.getState()
			.tabsByWorkspace[tab.workspaceId]?.find((candidate) => candidate.id === tab.id);
		if (
			current?.kind === "file" &&
			(current.rendererId === undefined || current.rendererId === renderer.id) &&
			rendererImplementationKey(renderer.id, isPhoneViewport()) === implementationKey
		) {
			useAppStore.getState().setTabViewState(tab.workspaceId, tab.id, state);
		}
	};

	const isMarkdown = /\.(md|mdx)$/i.test(tab.path);
	const handleCopyMarkdown = useCallback(() => {
		void copyText(displayedText ?? "").then((ok) => {
			if (ok) toast.success(t("panels.filePane.copyMarkdownDone"));
		});
	}, [displayedText, t]);

	const handleCopyRichHtml = useCallback(() => {
		const article = viewerRef.current?.querySelector("article") ?? null;
		void copyRichMarkdownHtml(article, displayedText ?? "").then((ok) => {
			if (ok) toast.success(t("panels.filePane.copyRichHtmlDone"));
		});
	}, [displayedText, t]);

	const handleDownloadMarkdown = useCallback(() => {
		triggerFileDownload(fileName(tab.path), displayedText ?? "", "text/markdown;charset=utf-8");
	}, [displayedText, tab.path]);

	const handleExportPdf = useCallback(async () => {
		if (exportingPdf) return;
		const article = viewerRef.current?.querySelector("article");
		const fallbackHtml = `<pre class="tr-code-text">${(displayedText ?? "")
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")}</pre>`;
		const bodyHtml = article?.innerHTML ?? fallbackHtml;
		const title = extractReportTitle(displayedText ?? "", tab.path);
		setExportingPdf(true);
		try {
			const res = await getTransport().request("fs.exportPdf", {
				workspaceId: tab.workspaceId,
				path: tab.path,
				bodyHtml,
				title,
			});
			if (res.ok && res.path) {
				toast.success(t("panels.filePane.exportPdfDone", { path: res.path }));
				void openFileInTab(tab.workspaceId, res.path, "keep");
				return;
			}
			if (res.fallbackHtml) {
				const stem = fileName(tab.path).replace(/\.(md|mdx)$/i, "");
				triggerFileDownload(`${stem}.report.html`, res.fallbackHtml, "text/html;charset=utf-8");
				toast.info(t("panels.filePane.exportHtmlFallback"));
				return;
			}
			toast.error(t("panels.filePane.exportPdfFailed"));
		} catch (error) {
			toast.error(errorText(error), t("panels.filePane.exportPdfFailed"));
		} finally {
			setExportingPdf(false);
		}
	}, [displayedText, exportingPdf, t, tab.path, tab.workspaceId]);

	const showToolbar =
		canEdit ||
		isMarkdown ||
		candidates.length >= 2 ||
		fileHasDraft ||
		opensInBrowser ||
		Boolean(tab.dirty);

	return (
		<div data-file-pane className="flex h-full min-h-0 flex-col">
			{showToolbar ? (
				<Toolbar
					data-testid="resource-view-toggle"
					aria-label={t("panels.filePane.resourceView")}
					className="flex h-panel-header-row shrink-0 items-center justify-end gap-8 border-border-default border-b bg-container-header-bg px-12"
				>
					<div className="flex min-w-0 flex-1 items-center gap-6">
						<FileTypeIcon path={tab.path} active className="size-14 shrink-0" />
						<span
							data-testid="file-pane-path"
							title={tab.path}
							className="min-w-0 truncate tr-code-text-small text-text-muted"
						>
							{tab.path}
						</span>
						{tab.dirty ? (
							<span
								data-testid="file-pane-dirty-indicator"
								className="size-6 shrink-0 rounded-full bg-feedback-warning"
							/>
						) : null}
					</div>
					<div className="flex shrink-0 items-center gap-4">
						{canEdit && tab.dirty ? (
							<>
								<Button
									size="s"
									variant="ghost"
									iconLeft={RiArrowGoBackLine}
									data-testid="file-pane-revert"
									disabled={tab.saving}
									onClick={handleRevert}
								>
									{t("panels.filePane.revert")}
								</Button>
								<Button
									size="s"
									variant="primary"
									iconLeft={RiSave3Line}
									data-testid="file-pane-save"
									disabled={tab.saving}
									onClick={handleSave}
								>
									{tab.saving ? t("panels.filePane.saving") : t("panels.filePane.save")}
								</Button>
							</>
						) : null}
						<OpenInBrowserButton workspaceId={tab.workspaceId} path={tab.path} />
						<SendReviewButton workspaceId={tab.workspaceId} path={tab.path} />
						{isMarkdown ? (
							<>
								<IconButton
									size="s"
									variant="ghost"
									icon={RiFileCopyLine}
									label={t("panels.filePane.copyMarkdown")}
									data-testid="file-pane-copy-md"
									onClick={handleCopyMarkdown}
								/>
								<Button
									size="s"
									variant="ghost"
									iconLeft={RiFilePdf2Line}
									data-testid="file-pane-export-pdf"
									disabled={exportingPdf}
									onClick={() => void handleExportPdf()}
								>
									{exportingPdf
										? t("panels.filePane.exportingPdf")
										: t("panels.filePane.exportPdf")}
								</Button>
								<DropdownMenu>
									<DropdownMenuTrigger asChild>
										<IconButton
											size="s"
											variant="ghost"
											icon={RiMoreFill}
											label={t("panels.filePane.exportActions")}
											data-testid="file-pane-md-actions"
										/>
									</DropdownMenuTrigger>
									<DropdownMenuContent align="end" className="min-w-192">
										<DropdownMenuItem onSelect={handleCopyMarkdown}>
											<RiFileCopyLine className="size-14" aria-hidden="true" />
											{t("panels.filePane.copyMarkdown")}
										</DropdownMenuItem>
										<DropdownMenuItem onSelect={handleCopyRichHtml}>
											<RiCodeSSlashLine className="size-14" aria-hidden="true" />
											{t("panels.filePane.copyRichHtml")}
										</DropdownMenuItem>
										<DropdownMenuItem onSelect={handleDownloadMarkdown}>
											<RiDownloadLine className="size-14" aria-hidden="true" />
											{t("panels.filePane.downloadMd")}
										</DropdownMenuItem>
										<DropdownMenuItem onSelect={() => void handleExportPdf()}>
											<RiFilePdf2Line className="size-14" aria-hidden="true" />
											{t("panels.filePane.exportPdf")}
										</DropdownMenuItem>
										<DropdownMenuSeparator />
										<DropdownMenuItem
											onSelect={() => copyWorkspacePath(tab.workspaceId, tab.path, true)}
										>
											<RiLinkM className="size-14" aria-hidden="true" />
											{t("panels.filePane.copyAbsPath")}
										</DropdownMenuItem>
										<DropdownMenuItem
											onSelect={() => copyWorkspacePath(tab.workspaceId, tab.path, false)}
										>
											<RiLinkM className="size-14" aria-hidden="true" />
											{t("panels.filePane.copyRelPath")}
										</DropdownMenuItem>
										{revealSupported ? (
											<DropdownMenuItem
												onSelect={() => revealInFileManager(tab.workspaceId, tab.path)}
											>
												<RiFolderOpenLine className="size-14" aria-hidden="true" />
												{t(revealLabel)}
											</DropdownMenuItem>
										) : null}
										{openExternalSupported ? (
											<DropdownMenuItem
												onSelect={() => openWithDefaultApp(tab.workspaceId, tab.path)}
											>
												<RiExternalLinkLine className="size-14" aria-hidden="true" />
												{t("panels.filePane.openDefault")}
											</DropdownMenuItem>
										) : null}
									</DropdownMenuContent>
								</DropdownMenu>
							</>
						) : null}
						{sourceSurface ? (
							<>
								<Button
									size="s"
									variant={usagesPopup ? "primary" : "ghost"}
									iconLeft={RiCodeSSlashLine}
									data-testid="file-pane-usages"
									onClick={() => openUsages(cursor.line, cursor.column, "references")}
								>
									{t("panels.filePane.usages")}
								</Button>
								<Button
									size="s"
									variant={blameOpen ? "primary" : "ghost"}
									iconLeft={RiGroupLine}
									onClick={() => {
										const next = !blameOpen;
										setBlameOpen(next);
										if (next) {
											void getTransport()
												.request("git.blame", { workspaceId: tab.workspaceId, path: tab.path })
												.then(setBlameLines)
												.catch(() => setBlameLines([]));
										}
									}}
								>
									{t("panels.filePane.blame")}
								</Button>
								<Button
									size="s"
									variant={historyOpen ? "primary" : "ghost"}
									iconLeft={RiHistoryLine}
									onClick={() => {
										const next = !historyOpen;
										setHistoryOpen(next);
										if (next) {
											void getTransport()
												.request("git.fileHistory", {
													workspaceId: tab.workspaceId,
													path: tab.path,
													limit: 25,
												})
												.then(setHistoryCommits)
												.catch(() => setHistoryCommits([]));
										}
									}}
								>
									{t("panels.filePane.history")}
								</Button>
							</>
						) : null}
						<RendererToggles
							candidates={candidates}
							renderer={renderer}
							onRendererId={(rendererId) => setTabRenderer(tab.workspaceId, tab.id, rendererId)}
						/>
					</div>
				</Toolbar>
			) : null}
			{tab.diskConflict ? (
				<div
					role="alert"
					data-testid="file-pane-conflict"
					className="flex shrink-0 items-center gap-8 border-border-default border-b bg-feedback-warning-subtle px-12 py-6 tr-text-metadata text-text-default"
				>
					<RiErrorWarningLine className="size-14 shrink-0 text-feedback-warning" />
					<span className="min-w-0 flex-1 truncate">{t("panels.filePane.conflictMessage")}</span>
					<Button
						size="s"
						variant="ghost"
						data-testid="file-pane-conflict-reload"
						onClick={handleRevert}
					>
						{t("panels.filePane.conflictReload")}
					</Button>
					<Button
						size="s"
						variant="primary"
						data-testid="file-pane-conflict-overwrite"
						onClick={() => void saveFileTab(tab.workspaceId, tab.id, { force: true })}
					>
						{t("panels.filePane.conflictOverwrite")}
					</Button>
				</div>
			) : null}
			<UnplacedReviewStrip
				reviews={reviews}
				renderer={renderer}
				intent="view"
				candidates={candidates}
				{...(placedThreadIds ? { placedThreadIds } : {})}
				onSelectRenderer={(rendererId) => setTabRenderer(tab.workspaceId, tab.id, rendererId)}
			/>
			<div ref={viewerRef} className="relative min-h-0 flex-1">
				<Suspense fallback={loading}>
					<RendererView
						key={implementationKey}
						focusHome
						renderer={renderer}
						mobile={mobile}
						resource={resource}
						content={content}
						{...(reviewable ? { review: review.worktree } : {})}
						onPlacedThreadIds={onPlacedThreadIds}
						viewState={tab.viewState}
						onViewState={saveViewState}
						editable={canEdit}
						{...(debugOverlay ? { debug: debugOverlay } : {})}
						{...(canEdit
							? {
									onChange: handleChange,
									onSave: handleSave,
								}
							: {})}
						{...(sourceSurface
							? {
									onCursorChange: setCursor,
									onDiagnosticsChange: handleDiagnosticsChange,
								}
							: {})}
						{...(tab.reveal
							? {
									reveal: tab.reveal,
									onRevealHandled: (tick: number) =>
										useAppStore.getState().clearFileTabReveal(tab.workspaceId, tab.id, tick),
								}
							: {})}
					/>
				</Suspense>
				{usagesPopup ? (
					<FileUsagesPanel
						symbol={usagesPopup.symbol}
						sourcePath={tab.path}
						mode={usagesPopup.mode}
						locations={usagesPopup.items}
						source={usagesPopup.source}
						loading={usagesPopup.loading}
						onClose={() => setUsagesPopup(null)}
						onOpen={(location) => {
							void openFileAtLine(
								tab.workspaceId,
								location.path,
								{ line: location.line, column: location.column },
								"keep",
							);
							setUsagesPopup(null);
						}}
					/>
				) : null}
			</div>
			{blameOpen ? (
				<div className="flex h-44 shrink-0 flex-col border-border-default border-t bg-container-sidebar-bg">
					<div className="flex items-center justify-between border-border-muted border-b px-12 py-4 tr-text-metadata text-text-muted">
						<span>{t("panels.filePane.blameTitle", { count: blameLines.length })}</span>
						<IconButton
							size="s"
							variant="ghost"
							icon={RiCloseLine}
							label={t("panels.filePane.blame")}
							onClick={() => setBlameOpen(false)}
						/>
					</div>
					<div className="flex-1 overflow-y-auto tr-code-text">
						{blameLines.map((b) => (
							<button
								key={`${b.commit}:${b.line}`}
								type="button"
								onClick={() =>
									void openFileAtLine(tab.workspaceId, tab.path, { line: b.line }, "keep")
								}
								className="flex w-full items-center gap-8 px-12 py-2 text-left hover:bg-control-bg-hovered"
							>
								<span className="w-10 shrink-0 text-text-muted">{b.line}</span>
								<span className="w-16 shrink-0 text-primary">{b.dateLabel}</span>
								<span className="w-28 shrink-0 truncate text-text-default">{b.author}</span>
								<span className="w-16 shrink-0 text-text-muted">{b.shortHash}</span>
								<span className="truncate text-text-muted">{b.summary}</span>
							</button>
						))}
					</div>
				</div>
			) : null}
			{historyOpen ? (
				<div className="flex h-48 shrink-0 flex-col border-border-default border-t bg-container-sidebar-bg">
					<div className="flex items-center justify-between border-border-muted border-b px-12 py-4 tr-text-metadata text-text-muted">
						<span>{t("panels.filePane.historyTitle", { count: historyCommits.length })}</span>
						<IconButton
							size="s"
							variant="ghost"
							icon={RiCloseLine}
							label={t("panels.filePane.history")}
							onClick={() => setHistoryOpen(false)}
						/>
					</div>
					<div className="flex-1 overflow-y-auto px-12 py-4 tr-text-metadata">
						{historyCommits.map((c) => (
							<div key={c.commit} className="border-border-muted border-b py-4">
								<div className="flex items-center gap-8">
									<code className="tr-code-text text-primary">{c.shortHash}</code>
									<span className="tr-title-compact text-text-default">{c.author}</span>
									<span className="text-text-muted">{c.date}</span>
									<span className="min-w-0 flex-1 truncate text-text-default">{c.subject}</span>
								</div>
								{c.files && c.files.length > 0 ? (
									<div className="mt-2 truncate text-text-muted">
										{t("panels.filePane.changedFiles", { files: c.files.join(", ") })}
									</div>
								) : null}
							</div>
						))}
					</div>
				</div>
			) : null}
			{problemsOpen ? (
				<div
					data-testid="file-pane-problems"
					className="flex h-44 shrink-0 flex-col border-border-default border-t bg-container-sidebar-bg"
				>
					<div className="flex items-center justify-between border-border-muted border-b px-12 py-4 tr-text-metadata text-text-muted">
						<span>{t("panels.filePane.problemsTitle", { count: diagnostics.length })}</span>
						<IconButton
							size="s"
							variant="ghost"
							icon={RiCloseLine}
							label={t("panels.filePane.problemsTitle", { count: diagnostics.length })}
							onClick={() => setProblemsOpen(false)}
						/>
					</div>
					<div className="flex-1 overflow-y-auto tr-text-metadata">
						{diagnostics.length === 0 ? (
							<div className="px-12 py-8 text-text-muted">{t("panels.filePane.problemsEmpty")}</div>
						) : (
							diagnostics.map((d, idx) => (
								<button
									key={`${d.startLine}:${d.startColumn}:${d.code ?? ""}:${idx}`}
									type="button"
									onClick={() =>
										void openFileAtLine(
											tab.workspaceId,
											tab.path,
											{ line: d.startLine, column: d.startColumn },
											"keep",
										)
									}
									className="flex w-full items-center gap-8 px-12 py-4 text-left hover:bg-control-bg-hovered focus-visible:focus-ring"
								>
									{d.severity === "error" ? (
										<RiCloseCircleLine className="size-14 shrink-0 text-feedback-error" />
									) : d.severity === "warning" ? (
										<RiErrorWarningLine className="size-14 shrink-0 text-feedback-warning" />
									) : (
										<RiInformationLine className="size-14 shrink-0 text-feedback-info" />
									)}
									<span className="min-w-0 flex-1 truncate text-text-default">{d.message}</span>
									{d.source ? <span className="shrink-0 text-text-subtle">{d.source}</span> : null}
									<span className="shrink-0 tabular-nums text-text-muted">
										{d.startLine}:{d.startColumn}
									</span>
								</button>
							))
						)}
					</div>
				</div>
			) : null}
			{canEdit ? (
				<div
					data-testid="file-pane-status"
					className="flex h-24 shrink-0 items-center justify-between gap-12 border-border-default border-t bg-container-header-bg px-12 tr-text-metadata text-text-muted"
				>
					<div className="flex items-center gap-12">
						<span className="tabular-nums">
							{t("panels.filePane.cursor", { line: cursor.line, column: cursor.column })}
						</span>
						<button
							type="button"
							data-testid="file-pane-problems-toggle"
							onClick={() => setProblemsOpen((prev) => !prev)}
							className="flex items-center gap-6 rounded-xs px-4 py-2 hover:bg-control-bg-hovered focus-visible:focus-ring"
						>
							<span
								className={
									errorCount > 0
										? "inline-flex items-center gap-2 text-feedback-error tabular-nums"
										: "inline-flex items-center gap-2 text-text-muted tabular-nums"
								}
							>
								<RiCloseCircleLine className="size-12 shrink-0" />
								{errorCount}
							</span>
							<span
								className={
									warningCount > 0
										? "inline-flex items-center gap-2 text-feedback-warning tabular-nums"
										: "inline-flex items-center gap-2 text-text-muted tabular-nums"
								}
							>
								<RiErrorWarningLine className="size-12 shrink-0" />
								{warningCount}
							</span>
						</button>
					</div>
					<div className="flex items-center gap-12">
						{indexStatus && indexStatus.phase !== "idle" ? (
							<button
								type="button"
								data-testid="file-pane-index-status"
								onClick={() =>
									void getTransport().request("codeIndex.reindex", {
										workspaceId: tab.workspaceId,
									})
								}
								title={t("panels.filePane.indexReindexHint")}
								className="rounded-xs px-4 py-2 tabular-nums text-text-subtle hover:bg-control-bg-hovered hover:text-text-default focus-visible:focus-ring"
							>
								{indexStatus.phase === "indexing-project"
									? t("panels.filePane.indexingProject", {
											done: indexStatus.filesIndexed,
											total: indexStatus.filesTotal,
										})
									: indexStatus.phase === "indexing-deps"
										? t("panels.filePane.indexingDeps", {
												done: indexStatus.depsIndexed,
												total: indexStatus.depsTotal,
											})
										: t("panels.filePane.indexReady", { types: indexStatus.typesCount })}
							</button>
						) : null}
						{diagnosticSource ? <span className="text-text-subtle">{diagnosticSource}</span> : null}
						{resource.language ? <span className="uppercase">{resource.language}</span> : null}
						<span>
							{tab.saving
								? t("panels.filePane.saving")
								: tab.dirty
									? t("panels.filePane.modified")
									: t("panels.filePane.saved")}
						</span>
					</div>
				</div>
			) : null}
		</div>
	);
}
