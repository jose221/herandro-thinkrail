import { RiArrowGoBackLine, RiErrorWarningLine, RiSave3Line } from "@remixicon/react";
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
import { Button } from "@thinkrail/ui/button";
import { FileTypeIcon } from "@thinkrail/ui/file-icon";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { Toolbar } from "@thinkrail/ui/toolbar";
import { Suspense, useCallback, useMemo, useState } from "react";
import { isPhoneViewport } from "../lib";
import {
	EMPTY_WORKSPACE_DEBUG_STATE,
	type FileTab,
	selectWorkspaceById,
	useAppStore,
} from "../store";
import { getTransport } from "../transport";
import { supportsDebug, toggleWorkspaceBreakpoint } from "./debugActions";
import { saveFileTab, supportsEditorCoding } from "./fileTreeActions";
import { OpenInBrowserButton, useOpensInBrowser } from "./OpenInBrowserButton";
import { resourceBytesUrl, useResetViewStateOnImplementationChange } from "./resourcePane";
import { reviewFlagFor } from "./reviewModel";
import { SendReviewButton } from "./SendReviewButton";
import { useLiveTabContent } from "./useLiveTabContent";
import { useFileReview } from "./useReviewCommenting";

const loading = <LoadingRegion rows={12} className="h-full p-12" testId="file-pane-loading" />;

export function FilePane({ tab }: { tab: FileTab }) {
	const t = useT();
	const [cursor, setCursor] = useState({ line: 1, column: 1 });
	const setTabRenderer = useAppStore((state) => state.setTabRenderer);
	const codingSupported = useAppStore((state) => supportsEditorCoding(state.protocolVersion));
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
	const reviews = reviewable ? [review.worktree] : [];
	const opensInBrowser = useOpensInBrowser(tab.path);
	const canEdit =
		codingSupported &&
		!mobile &&
		renderer.id === SOURCE_RENDERER_ID &&
		(tab.meta?.text ?? true) &&
		content.kind === "text";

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

	const showToolbar =
		canEdit || candidates.length >= 2 || fileHasDraft || opensInBrowser || Boolean(tab.dirty);

	return (
		<div data-file-pane className="flex h-full min-h-0 flex-col">
			{showToolbar ? (
				<Toolbar
					data-testid="resource-view-toggle"
					aria-label={t("panels.filePane.resourceView")}
					className="flex h-32 shrink-0 items-center gap-8 border-border-default border-b bg-container-header-bg px-12"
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
			<div className="min-h-0 flex-1">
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
									onCursorChange: setCursor,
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
			</div>
			{canEdit ? (
				<div
					data-testid="file-pane-status"
					className="flex h-24 shrink-0 items-center justify-between gap-12 border-border-default border-t bg-container-header-bg px-12 tr-text-metadata text-text-muted"
				>
					<span className="tabular-nums">
						{t("panels.filePane.cursor", { line: cursor.line, column: cursor.column })}
					</span>
					<div className="flex items-center gap-12">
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
