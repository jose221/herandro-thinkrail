import {
	RiAddLine as Add,
	RiArrowDownLine as ArrowDown,
	RiArrowUpLine as ArrowUp,
	RiCheckLine as Check,
	RiCloseCircleFill as CloseCircle,
	RiCloudLine as Cloud,
	RiFileCopyLine as Copy,
	RiExternalLinkLine as ExternalLink,
	RiGitBranchLine as GitBranch,
	RiLoader4Line as Loader,
	RiFolderAddLine as NewFolder,
	RiPencilLine as Pencil,
	RiGitPullRequestLine as PullRequest,
	RiShareForwardLine as ShareForward,
} from "@remixicon/react";
import type {
	GitControlBranches,
	OpenBranchReview,
	ReviewChecks,
	Workspace,
} from "@thinkrail/contracts";
import { T, type Translator, useT } from "@thinkrail/locales/react";
import { Button, buttonVariants, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { Input } from "@thinkrail/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@thinkrail/ui/popover";
import { IconTooltip } from "@thinkrail/ui/tooltip";
import { cn } from "@thinkrail/ui/utils";
import { type ReactNode, useId, useMemo, useRef, useState } from "react";
import { requestContinuation } from "../../chat/continuations";
import { copyText } from "../../lib";
import { BranchPicker } from "../../panels/BranchPicker";
import {
	type BranchConflictTarget,
	BranchSwitchConflictDialog,
} from "../../panels/BranchSwitchConflictDialog";
import {
	isProtectedBranch,
	normalizeBranchName,
	normalizeBranchNameDraft,
	useBranchList,
} from "../../panels/branches";
import type { BranchFacts } from "../../panels/branchStatusState";
import { NewWorktreeDialog } from "../../panels/NewWorktreeDialog";
import { isOpenBranchReview, openReviewLabel } from "../../panels/useBranchStatus";
import {
	isUserOwnedWorkspace,
	selectDiffBaseRef,
	selectWorkspaceById,
	toast,
	useAppStore,
} from "../../store";
import { errorText, getTransport } from "../../transport";
import {
	checksSummary,
	checksVerdict,
	remoteCounts,
	reviewChipLabel,
	reviewStateLabel,
	reviewSummary,
	reviewTone,
} from "./locationModel";
import { chipClass, pillClass, Segment, StatusSegment } from "./Segment";

function Row({
	label,
	children,
	action,
}: {
	label: string;
	children: ReactNode;
	action?: ReactNode;
}) {
	return (
		<div className="flex min-h-28 items-center gap-8 px-12">
			<span className="w-[88px] shrink-0 wrap-anywhere py-4 text-text-subtle tr-text-metadata">
				{label}
			</span>
			<span className="flex min-w-0 flex-1 items-center gap-8 text-text-default tr-text-ui">
				{children}
			</span>
			{action}
		</div>
	);
}

interface RemoteSummary {
	text: string;
	diverges: boolean;
}

function countsSummary(t: Translator, ahead: number, behind: number): RemoteSummary {
	const parts = [
		ahead > 0 ? t("shell.location.remote.unpushedCommits", { count: ahead }) : null,
		behind > 0 ? t("shell.location.remote.behindCommits", { count: behind }) : null,
	].filter(Boolean);
	return parts.length > 0
		? { text: parts.join(" · "), diverges: true }
		: { text: t("shell.location.remote.inSync"), diverges: false };
}

function statusSummary(t: Translator, status: BranchFacts): RemoteSummary | null {
	if (!status.hasOrigin) return { text: t("shell.location.remote.noOrigin"), diverges: false };
	if (status.published === null)
		return { text: t("shell.location.remote.unreadable"), diverges: false };
	if (!status.published) return { text: t("shell.location.remote.notPublished"), diverges: false };
	if (status.ahead === undefined || status.behind === undefined) return null;
	return countsSummary(t, status.ahead, status.behind);
}

export function BranchSegment({
	workspace,
	review,
	reviewDetailsKnown,
	status,
}: {
	workspace: Workspace;
	review: OpenBranchReview | null;
	reviewDetailsKnown: boolean;
	status: BranchFacts | null;
}) {
	const t = useT();
	const baseId = useId();
	const createInputId = useId();
	const [open, setOpen] = useState(false);
	const [switchingBranch, setSwitchingBranch] = useState(false);
	const [renameOpen, setRenameOpen] = useState(false);
	const [renameValue, setRenameValue] = useState("");
	const [renaming, setRenaming] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);
	const [createName, setCreateName] = useState("");
	const [createBaseRef, setCreateBaseRef] = useState("");
	const [creatingBranch, setCreatingBranch] = useState(false);
	const [continueOpen, setContinueOpen] = useState(false);
	const [continueBaseRef, setContinueBaseRef] = useState("");
	const [continuingChat, setContinuingChat] = useState(false);
	const [newWorktreeOpen, setNewWorktreeOpen] = useState(false);
	const [newWorktreeBaseRef, setNewWorktreeBaseRef] = useState<string | undefined>(undefined);
	const [conflict, setConflict] = useState<BranchConflictTarget | null>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const diffBase = useAppStore((s) => selectDiffBaseRef(s, workspace.id));
	const activeSessionId = useAppStore((s) => {
		const tabs = s.tabsByWorkspace[workspace.id] ?? [];
		const chatTab = tabs.find((tab) => tab.kind === "chat");
		return chatTab?.kind === "chat" ? chatTab.sessionId : undefined;
	});
	const { branches, failed, refreshing, refresh } = useBranchList(
		open || createOpen || continueOpen || newWorktreeOpen ? workspace.projectId : null,
	);
	const worktreeBranches = useMemo<GitControlBranches | null>(
		() =>
			branches
				? {
						current: workspace.branch,
						local: branches.local,
						remote: branches.remote,
						worktrees: [],
					}
				: null,
		[branches, workspace.branch],
	);
	const userOwned = isUserOwnedWorkspace(workspace);
	const remoteStatus = status ? null : remoteCounts(review, reviewDetailsKnown);
	const remote = remoteStatus === "unknown" ? null : remoteStatus;
	const openDetails = review && isOpenBranchReview(review) ? review.details : undefined;
	const decision = openDetails ? reviewSummary(t, openDetails) : null;
	const summary = status
		? statusSummary(t, status)
		: review && isOpenBranchReview(review) && remoteStatus !== "unknown"
			? countsSummary(t, remote?.unpushed ?? 0, remote?.behind ?? 0)
			: null;

	const copyBranch = () => {
		void copyText(workspace.branch).then((ok) => {
			if (ok) toast.success(t("shell.location.branch.copied", { branch: workspace.branch }));
			else toast.error(t("shell.location.branch.clipboardFailed"));
		});
	};
	const canRenameBranch =
		workspace.branch.trim().length > 0 &&
		!isProtectedBranch(workspace.branch, branches?.defaultBranch ?? "");
	const openRenameDialog = () => {
		if (!canRenameBranch) return;
		setRenameValue(workspace.branch);
		setOpen(false);
		setRenameOpen(true);
	};
	const submitRename = async () => {
		const next = normalizeBranchName(renameValue);
		if (!next || next === workspace.branch || renaming) return;
		setRenaming(true);
		try {
			await getTransport().request("git.control.renameBranch", {
				workspaceId: workspace.id,
				name: workspace.branch,
				newName: next,
			});
			setRenameOpen(false);
			await refresh();
			toast.success(t("git.branchRenamed", { branch: next }));
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setRenaming(false);
		}
	};
	const pointDiffBaseAt = async (ref: string) => {
		try {
			await getTransport().request("workspace.setDiffBase", { id: workspace.id, ref });
		} catch (error) {
			toast.error(t("shell.location.branch.compareFailed", { error: errorText(error) }));
		}
	};
	const switchBranchTo = async (name: string) => {
		if (!name || name === workspace.branch || switchingBranch) return;
		setSwitchingBranch(true);
		try {
			const controlBranches = await getTransport()
				.request("git.control.branches", { workspaceId: workspace.id })
				.catch(() => null);
			const holder = controlBranches?.worktrees?.find((wt) => !wt.isCurrent && wt.branch === name);
			if (holder) {
				setOpen(false);
				setConflict({
					branch: name,
					otherWorkspaceId: holder.workspaceId,
					otherWorkspaceName: holder.workspaceName,
					otherPath: holder.path,
				});
				return;
			}
			const res = await getTransport().request("git.control.switchBranch", {
				workspaceId: workspace.id,
				name,
				carryChanges: true,
			});
			await refresh();
			toast.success(t("shell.location.branch.switched", { branch: name }), res.output);
		} catch (error) {
			toast.error(t("shell.location.branch.switchFailed", { error: errorText(error) }));
		} finally {
			setSwitchingBranch(false);
		}
	};

	const openCreateBranchDialog = () => {
		setCreateName("");
		setCreateBaseRef(workspace.branch || branches?.defaultBranch || "");
		setOpen(false);
		setCreateOpen(true);
	};

	const submitCreateBranch = async () => {
		const next = normalizeBranchName(createName);
		if (!next || creatingBranch) return;
		setCreatingBranch(true);
		try {
			const base = createBaseRef.trim();
			await getTransport().request("git.control.createBranch", {
				workspaceId: workspace.id,
				name: next,
				...(base && base !== workspace.branch ? { baseRef: base } : {}),
			});
			setCreateOpen(false);
			setCreateName("");
			await refresh();
			toast.success(t("git.branchCreated", { branch: next }));
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setCreatingBranch(false);
		}
	};

	const openNewWorkspaceFrom = (baseRef?: string) => {
		setNewWorktreeBaseRef(baseRef ?? (workspace.branch || undefined));
		setOpen(false);
		setNewWorktreeOpen(true);
	};

	const openContinueDialog = () => {
		setContinueBaseRef(workspace.branch || branches?.defaultBranch || "");
		setOpen(false);
		setContinueOpen(true);
	};

	const submitContinueInWorkspace = async () => {
		if (!activeSessionId || continuingChat) return;
		setContinuingChat(true);
		try {
			const base = continueBaseRef.trim() || workspace.branch;
			await requestContinuation(workspace.id, workspace.projectId, {
				...(base ? { baseRef: base } : {}),
				sessionId: activeSessionId,
			});
			setContinueOpen(false);
			toast.info(t("git.branchConflictContinueStarted", { branch: base }));
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setContinuingChat(false);
		}
	};

	const switchToExistingWorkspace = (targetWorkspaceId: string, branch: string) => {
		const ws = selectWorkspaceById(useAppStore.getState(), targetWorkspaceId);
		if (!ws) return;
		useAppStore.getState().activateWorkspace(ws);
		toast.info(t("git.switchedWorktreeWorkspace", { branch, workspace: ws.name || branch }));
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<Segment
				testid="scope-branch-segment"
				className="hidden max-w-[440px] shrink-[4] overflow-hidden md:flex"
				separated
			>
				<PopoverTrigger
					data-testid="scope-branch-trigger"
					aria-label={t("shell.location.branch.label", { branch: workspace.branch })}
					aria-describedby={userOwned ? undefined : baseId}
					className={pillClass}
				>
					<GitBranch aria-hidden="true" className="size-14 shrink-0" />
					<span data-testid="scope-branch" className="truncate tr-title-section">
						{workspace.branch}
					</span>
					{userOwned ? null : (
						<span id={baseId} className="min-w-0 truncate text-text-subtle tr-text-metadata">
							<T
								i18nKey="shell.location.branch.fromBase"
								values={{ base: workspace.baseBranch }}
								components={[<span key="base" data-testid="scope-base" />]}
							/>
						</span>
					)}
				</PopoverTrigger>
			</Segment>
			{remote ? (
				<StatusSegment
					testid="scope-remote-segment"
					icon={Cloud}
					caption={t("shell.location.remote.caption")}
					className="hidden shrink-0 md:flex"
				>
					{remote.unpushed > 0 ? (
						<button
							type="button"
							data-testid="scope-remote-unpushed"
							className={chipClass("warning", true)}
							onClick={() => setOpen(true)}
						>
							<ArrowUp aria-hidden="true" />
							{t("shell.location.remote.unpushedChip", { count: remote.unpushed })}
						</button>
					) : null}
					{remote.behind > 0 ? (
						<button
							type="button"
							data-testid="scope-remote-behind"
							className={chipClass("info", true)}
							onClick={() => setOpen(true)}
						>
							<ArrowDown aria-hidden="true" />
							{t("shell.location.remote.behindChip", { count: remote.behind })}
						</button>
					) : null}
				</StatusSegment>
			) : null}
			<PopoverContent
				align="start"
				data-testid="scope-branch-popover"
				className="flex w-416 flex-col py-8"
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					contentRef.current?.focus();
				}}
				ref={contentRef}
			>
				<Row
					label={t("shell.location.branch.caption")}
					action={
						<div className="flex shrink-0 items-center gap-2">
							{canRenameBranch ? (
								<IconButton
									variant="ghost"
									size="m"
									icon={Pencil}
									label={t("git.renameBranch")}
									tooltip={t("git.renameBranch")}
									data-testid="scope-branch-rename"
									className="shrink-0"
									onClick={openRenameDialog}
								/>
							) : null}
							<IconButton
								variant="ghost"
								size="m"
								icon={Copy}
								label={t("shell.location.branch.copyName")}
								data-testid="scope-branch-copy"
								className="shrink-0"
								onClick={copyBranch}
							/>
						</div>
					}
				>
					<BranchPicker
						branches={branches}
						failed={failed}
						selected={workspace.branch}
						refreshing={refreshing || switchingBranch}
						disabled={switchingBranch}
						showRemote={false}
						label=""
						testid="scope-branch-switch"
						onSelect={(ref) => void switchBranchTo(ref)}
						onRefresh={refresh}
					/>
				</Row>
				{userOwned ? null : (
					<Row label={t("shell.location.branch.basedOn")}>
						<span className="truncate tr-code-text">{workspace.baseBranch}</span>
					</Row>
				)}
				<Row label={t("shell.location.branch.compareTo")}>
					<BranchPicker
						branches={branches}
						failed={failed}
						selected={diffBase}
						refreshing={refreshing}
						label=""
						testid="scope-diff-base"
						onSelect={(ref) => void pointDiffBaseAt(ref)}
						onRefresh={refresh}
					/>
				</Row>
				{summary ? (
					<Row label={t("shell.location.remote.caption")}>
						<span
							data-testid="scope-remote-summary"
							className={cn(
								summary.diverges ? "text-text-default" : "text-text-muted",
								"min-w-0 wrap-anywhere tr-text-ui",
							)}
						>
							{summary.text}
						</span>
					</Row>
				) : null}
				{review ? (
					<Row
						label={
							review.kind === "pull-request"
								? t("shell.location.review.pullRequest")
								: t("shell.location.review.mergeRequest")
						}
						action={
							review.url ? (
								<IconTooltip
									label={t("shell.location.review.openLink", { label: openReviewLabel(review) })}
								>
									<a
										data-testid="scope-review-open"
										aria-label={t("shell.location.review.openLink", {
											label: openReviewLabel(review),
										})}
										href={review.url}
										target="_blank"
										rel="noreferrer"
										className={buttonVariants({
											variant: "ghost",
											size: "m",
											shape: "icon",
											className: "shrink-0",
										})}
									>
										<ExternalLink aria-hidden />
									</a>
								</IconTooltip>
							) : null
						}
					>
						<PullRequest
							aria-hidden="true"
							className={cn(
								"size-14 shrink-0",
								reviewTone(review) === "success"
									? "text-feedback-success"
									: reviewTone(review) === "info"
										? "text-feedback-info"
										: "text-text-muted",
							)}
						/>
						<span className="truncate" data-testid="scope-review-state">
							{t("shell.location.review.stateLine", {
								label: openReviewLabel(review),
								state: reviewStateLabel(t, review),
							})}
						</span>
					</Row>
				) : null}
				{openDetails?.checks ? (
					<Row label={t("shell.location.review.checksCaption")}>
						<ChecksGlyph checks={openDetails.checks} />
						<span data-testid="scope-review-checks" className="truncate">
							{checksSummary(t, openDetails.checks)}
						</span>
					</Row>
				) : null}
				{decision ? (
					<Row label={t("shell.location.review.decisionCaption")}>
						<span
							data-testid="scope-review-decision"
							data-tone={decision.tone}
							className={cn(
								"truncate",
								decision.tone === "success"
									? "text-feedback-success"
									: decision.tone === "warning"
										? "text-feedback-warning"
										: "text-text-muted",
							)}
						>
							{decision.text}
						</span>
					</Row>
				) : null}
				<div className="mt-4 flex flex-col gap-2 border-border-muted border-t px-8 pt-6">
					<Button
						type="button"
						variant="ghost"
						size="s"
						iconLeft={Add}
						className="w-full justify-start"
						data-testid="scope-branch-create-here"
						onClick={openCreateBranchDialog}
					>
						{t("shell.location.branch.createHere")}
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="s"
						iconLeft={NewFolder}
						className="w-full justify-start"
						data-testid="scope-branch-new-workspace"
						onClick={() => openNewWorkspaceFrom(workspace.branch)}
					>
						{t("shell.location.branch.newWorkspaceFrom")}
					</Button>
					{activeSessionId ? (
						<Button
							type="button"
							variant="ghost"
							size="s"
							iconLeft={ShareForward}
							className="w-full justify-start"
							data-testid="scope-branch-continue-workspace"
							onClick={openContinueDialog}
						>
							{t("shell.location.branch.continueInWorkspace")}
						</Button>
					) : null}
				</div>
			</PopoverContent>
			<Dialog open={renameOpen} onOpenChange={setRenameOpen}>
				<DialogContent className="max-w-[28rem]" data-testid="scope-branch-rename-modal">
					<DialogHeader>
						<DialogTitle>{t("git.renameBranchTitle", { branch: workspace.branch })}</DialogTitle>
						<DialogDescription>{t("git.renameBranchDescription")}</DialogDescription>
					</DialogHeader>
					<form
						className="flex flex-col gap-12"
						onSubmit={(event) => {
							event.preventDefault();
							void submitRename();
						}}
					>
						<Input
							type="text"
							value={renameValue}
							autoFocus
							placeholder={t("git.renameBranchPlaceholder")}
							aria-label={t("git.renameBranchPlaceholder")}
							data-testid="scope-branch-rename-input"
							className="bg-control-bg"
							onChange={(event) => {
								const value = event.currentTarget.value;
								setRenameValue(normalizeBranchNameDraft(value));
							}}
						/>
						<DialogFooter>
							<Button
								type="button"
								variant="ghost"
								size="m"
								disabled={renaming}
								onClick={() => setRenameOpen(false)}
							>
								{t("common.cancel")}
							</Button>
							<Button
								type="submit"
								variant="primary"
								size="m"
								loading={renaming}
								data-testid="scope-branch-rename-save"
								disabled={
									renaming ||
									normalizeBranchName(renameValue).length === 0 ||
									normalizeBranchName(renameValue) === workspace.branch
								}
							>
								{t("git.renameBranch")}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<Dialog open={createOpen} onOpenChange={setCreateOpen}>
				<DialogContent className="max-w-[28rem]" data-testid="scope-branch-create-modal">
					<DialogHeader>
						<DialogTitle>{t("shell.location.branch.createHereTitle")}</DialogTitle>
						<DialogDescription>
							{t("shell.location.branch.createHereDescription")}
						</DialogDescription>
					</DialogHeader>
					<form
						className="flex flex-col gap-12"
						onSubmit={(event) => {
							event.preventDefault();
							void submitCreateBranch();
						}}
					>
						<div className="flex flex-col gap-4">
							<label htmlFor={createInputId} className="tr-text-metadata text-text-muted">
								{t("git.branchConflictNewBranchLabel")}
							</label>
							<Input
								id={createInputId}
								type="text"
								value={createName}
								autoFocus
								placeholder={t("git.branchCreatePlaceholder")}
								aria-label={t("git.branchCreatePlaceholder")}
								data-testid="scope-branch-create-input"
								className="bg-control-bg"
								onChange={(event) =>
									setCreateName(normalizeBranchNameDraft(event.currentTarget.value))
								}
							/>
						</div>
						<div className="flex flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">{t("git.branchBaseLabel")}</span>
							<BranchPicker
								branches={branches}
								failed={failed}
								selected={createBaseRef}
								refreshing={refreshing}
								label=""
								testid="scope-branch-create-base"
								onSelect={setCreateBaseRef}
								onRefresh={refresh}
							/>
						</div>
						<DialogFooter>
							<Button
								type="button"
								variant="ghost"
								size="m"
								disabled={creatingBranch}
								onClick={() => setCreateOpen(false)}
							>
								{t("common.cancel")}
							</Button>
							<Button
								type="submit"
								variant="primary"
								size="m"
								loading={creatingBranch}
								data-testid="scope-branch-create-submit"
								disabled={creatingBranch || normalizeBranchName(createName).length === 0}
							>
								{t("git.createBranch")}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<Dialog open={continueOpen} onOpenChange={setContinueOpen}>
				<DialogContent className="max-w-[28rem]" data-testid="scope-branch-continue-modal">
					<DialogHeader>
						<DialogTitle>{t("shell.location.branch.continueInWorkspaceTitle")}</DialogTitle>
						<DialogDescription>
							{t("shell.location.branch.continueInWorkspaceDescription")}
						</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">{t("git.branchBaseLabel")}</span>
						<BranchPicker
							branches={branches}
							failed={failed}
							selected={continueBaseRef}
							refreshing={refreshing}
							label=""
							testid="scope-branch-continue-base"
							onSelect={setContinueBaseRef}
							onRefresh={refresh}
						/>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="ghost"
							size="m"
							disabled={continuingChat}
							onClick={() => setContinueOpen(false)}
						>
							{t("common.cancel")}
						</Button>
						<Button
							type="button"
							variant="primary"
							size="m"
							iconLeft={ShareForward}
							loading={continuingChat}
							data-testid="scope-branch-continue-submit"
							disabled={continuingChat || !activeSessionId}
							onClick={() => void submitContinueInWorkspace()}
						>
							{t("shell.location.branch.continueInWorkspaceSubmit")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<NewWorktreeDialog
				open={newWorktreeOpen}
				onOpenChange={setNewWorktreeOpen}
				projectId={workspace.projectId}
				branches={worktreeBranches}
				initialBaseRef={newWorktreeBaseRef}
				onRefreshBranches={() => void refresh()}
				onCreated={(created) => {
					useAppStore.getState().activateWorkspace(created);
					toast.success(t("git.worktreeCreated", { branch: created.branch }));
				}}
			/>
			<BranchSwitchConflictDialog
				conflict={conflict}
				workspaceId={workspace.id}
				projectId={workspace.projectId}
				activeSessionId={activeSessionId}
				onOpenChange={(next) => {
					if (!next) setConflict(null);
				}}
				onBranchCreated={async () => {
					await refresh();
				}}
				onSwitchWorkspace={switchToExistingWorkspace}
				onCreateWorkspace={(baseRef) => openNewWorkspaceFrom(baseRef)}
			/>
		</Popover>
	);
}

function ChecksGlyph({ checks }: { checks: ReviewChecks }) {
	switch (checksVerdict(checks)) {
		case "failing":
			return <CloseCircle aria-hidden="true" className="size-12 shrink-0 text-feedback-error" />;
		case "pending":
			return (
				<Loader aria-hidden="true" className="size-12 shrink-0 animate-spin text-text-muted" />
			);
		case "passing":
			return <Check aria-hidden="true" className="size-12 shrink-0 text-feedback-success" />;
	}
}

export function ReviewChip({ review }: { review: OpenBranchReview }) {
	const t = useT();
	const label = reviewChipLabel(t, review);
	const tone = reviewTone(review);
	const checks = isOpenBranchReview(review) ? review.details?.checks : undefined;
	const checksText = checks ? checksSummary(t, checks) : null;
	const chip = (
		<>
			<span aria-hidden="true" className="size-6 shrink-0 rounded-full bg-current" />
			{label}
			{checks ? (
				<span data-testid="scope-review-checks-glyph" data-verdict={checksVerdict(checks)}>
					<ChecksGlyph checks={checks} />
				</span>
			) : review.url ? (
				<ExternalLink aria-hidden="true" />
			) : null}
		</>
	);
	const described = checksText ? `${label} · ${checksText}` : label;
	const element = review.url ? (
		<a
			data-testid="scope-review"
			data-kind={review.kind}
			href={review.url}
			target="_blank"
			rel="noreferrer"
			aria-label={t("shell.location.review.openLink", { label: described })}
			data-state-tone={tone}
			className={chipClass(tone, true)}
		>
			{chip}
		</a>
	) : (
		<span
			data-testid="scope-review"
			data-kind={review.kind}
			data-state-tone={tone}
			className={chipClass(tone)}
		>
			{chip}
			{checksText ? <span className="sr-only">{checksText}</span> : null}
		</span>
	);
	return checksText ? <IconTooltip label={checksText}>{element}</IconTooltip> : element;
}

export function ReviewSegment({ review }: { review: OpenBranchReview }) {
	const t = useT();
	return (
		<StatusSegment
			testid="scope-review-segment"
			icon={PullRequest}
			caption={
				review.kind === "pull-request"
					? t("shell.location.review.pullRequest")
					: t("shell.location.review.mergeRequest")
			}
			className="hidden shrink-0 sm:flex"
		>
			<ReviewChip review={review} />
		</StatusSegment>
	);
}
