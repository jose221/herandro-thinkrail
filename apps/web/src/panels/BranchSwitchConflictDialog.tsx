import {
	RiArrowRightUpLine as ArrowRightUp,
	RiGitBranchLine as GitBranch,
	RiFolderAddLine as NewFolder,
	RiShareForwardLine as ShareForward,
} from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { Input } from "@thinkrail/ui/input";
import { useEffect, useId, useState } from "react";
import { requestContinuation } from "../chat/continuations";
import { toast } from "../store";
import { errorText, getTransport } from "../transport";
import { normalizeBranchName, normalizeBranchNameDraft } from "./branches";

export interface BranchConflictTarget {
	branch: string;
	otherWorkspaceId?: string | undefined;
	otherWorkspaceName?: string | undefined;
	otherPath: string;
}

function suggestedBranchFrom(base: string): string {
	const cleaned = normalizeBranchName(base.replace(/^origin\//, ""));
	return cleaned ? `${cleaned}-work` : "work";
}

export function BranchSwitchConflictDialog({
	conflict,
	workspaceId,
	projectId,
	activeSessionId,
	onOpenChange,
	onBranchCreated,
	onSwitchWorkspace,
	onCreateWorkspace,
}: {
	conflict: BranchConflictTarget | null;
	workspaceId: string;
	projectId: string | null;
	activeSessionId?: string | undefined;
	onOpenChange: (open: boolean) => void;
	onBranchCreated: (branchName: string) => Promise<void> | void;
	onSwitchWorkspace?: ((targetWorkspaceId: string, branch: string) => void) | undefined;
	onCreateWorkspace: (baseRef: string) => void;
}) {
	const t = useT();
	const newBranchInputId = useId();
	const [newBranchName, setNewBranchName] = useState("");
	const [busy, setBusy] = useState<"create" | "continue" | null>(null);

	useEffect(() => {
		if (!conflict) {
			setBusy(null);
			return;
		}
		setNewBranchName(suggestedBranchFrom(conflict.branch));
		setBusy(null);
	}, [conflict]);

	if (!conflict) return null;

	const normalized = normalizeBranchName(newBranchName);
	const canContinue = Boolean(projectId && activeSessionId);

	const handleCreateBranchHere = async () => {
		if (!normalized || busy !== null) return;
		setBusy("create");
		try {
			await getTransport().request("git.control.createBranch", {
				workspaceId,
				name: normalized,
				baseRef: conflict.branch,
			});
			onOpenChange(false);
			await onBranchCreated(normalized);
			toast.success(t("git.branchCreated", { branch: normalized }));
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setBusy(null);
		}
	};

	const handleContinueInNewWorkspace = async () => {
		if (!projectId || !activeSessionId || busy !== null) return;
		setBusy("continue");
		try {
			await requestContinuation(workspaceId, projectId, {
				baseRef: conflict.branch,
				sessionId: activeSessionId,
			});
			toast.info(t("git.branchConflictContinueStarted", { branch: conflict.branch }));
			onOpenChange(false);
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setBusy(null);
		}
	};

	return (
		<Dialog open={conflict !== null} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-[30rem]" data-testid="branch-conflict-dialog">
				<DialogHeader>
					<DialogTitle>{t("git.branchConflictTitle", { branch: conflict.branch })}</DialogTitle>
					<DialogDescription>
						{conflict.otherWorkspaceName
							? t("git.branchConflictDescription", {
									branch: conflict.branch,
									workspace: conflict.otherWorkspaceName,
								})
							: t("git.branchConflictDescriptionPath", {
									branch: conflict.branch,
									path: conflict.otherPath,
								})}
					</DialogDescription>
				</DialogHeader>

				<form
					className="flex flex-col gap-8 rounded-sm border border-border-muted bg-control-bg p-12"
					onSubmit={(event) => {
						event.preventDefault();
						void handleCreateBranchHere();
					}}
				>
					<span className="tr-text-metadata text-text-muted">
						{t("git.branchConflictCreateBranchHint", { branch: conflict.branch })}
					</span>
					<div className="flex flex-col gap-4">
						<label htmlFor={newBranchInputId} className="tr-text-metadata text-text-subtle">
							{t("git.branchConflictNewBranchLabel")}
						</label>
						<Input
							id={newBranchInputId}
							type="text"
							value={newBranchName}
							autoFocus
							data-testid="branch-conflict-new-name"
							placeholder={t("git.branchCreatePlaceholder")}
							onChange={(event) =>
								setNewBranchName(normalizeBranchNameDraft(event.currentTarget.value))
							}
						/>
					</div>
					<Button
						type="submit"
						variant="primary"
						size="m"
						iconLeft={GitBranch}
						loading={busy === "create"}
						disabled={busy !== null || !normalized}
						data-testid="branch-conflict-create-here"
					>
						{t("git.branchConflictCreateBranch", { branch: conflict.branch })}
					</Button>
				</form>

				<div className="flex flex-col gap-6">
					{canContinue ? (
						<Button
							type="button"
							variant="outline"
							size="m"
							iconLeft={ShareForward}
							loading={busy === "continue"}
							disabled={busy !== null}
							data-testid="branch-conflict-continue-chat"
							onClick={() => void handleContinueInNewWorkspace()}
						>
							{t("git.branchConflictContinueChat", { branch: conflict.branch })}
						</Button>
					) : null}
					<Button
						type="button"
						variant="outline"
						size="m"
						iconLeft={NewFolder}
						disabled={busy !== null}
						data-testid="branch-conflict-new-workspace"
						onClick={() => {
							const targetBase = conflict.branch;
							onOpenChange(false);
							onCreateWorkspace(targetBase);
						}}
					>
						{t("git.branchConflictCreateWorkspace", { branch: conflict.branch })}
					</Button>
					{conflict.otherWorkspaceId && onSwitchWorkspace ? (
						<Button
							type="button"
							variant="ghost"
							size="m"
							iconLeft={ArrowRightUp}
							disabled={busy !== null}
							data-testid="branch-conflict-switch-workspace"
							onClick={() => {
								const targetWsId = conflict.otherWorkspaceId;
								const branch = conflict.branch;
								onOpenChange(false);
								if (targetWsId) onSwitchWorkspace(targetWsId, branch);
							}}
						>
							{t("git.branchConflictSwitchWorkspace", {
								workspace: conflict.otherWorkspaceName ?? conflict.branch,
							})}
						</Button>
					) : null}
				</div>

				<DialogFooter>
					<Button
						type="button"
						variant="ghost"
						size="m"
						disabled={busy !== null}
						onClick={() => onOpenChange(false)}
					>
						{t("common.cancel")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
