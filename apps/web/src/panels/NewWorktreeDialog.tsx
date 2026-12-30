import type { BranchList, GitControlBranches, Workspace } from "@thinkrail/contracts";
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
import { useEffect, useMemo, useRef, useState } from "react";
import { errorText, getTransport } from "../transport";
import { BranchPicker } from "./BranchPicker";

const FIELD_PILL =
	"flex h-32 w-full min-w-0 items-center gap-8 rounded-sm bg-control-bg px-8 tr-text-ui text-text-default transition-colors hover:bg-control-bg-hovered focus-visible:focus-ring data-[open=true]:bg-control-bg-selected";

export function NewWorktreeDialog({
	open,
	onOpenChange,
	projectId,
	branches,
	initialBaseRef,
	onRefreshBranches,
	onCreated,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	projectId: string | null;
	branches: GitControlBranches | null;
	initialBaseRef?: string | undefined;
	onRefreshBranches: () => void;
	onCreated: (workspace: Workspace) => Promise<void> | void;
}) {
	const t = useT();
	const [name, setName] = useState("");
	const [baseRef, setBaseRef] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const nameRef = useRef<HTMLInputElement | null>(null);
	const initializedRef = useRef(false);

	useEffect(() => {
		if (!open) {
			initializedRef.current = false;
			return;
		}
		if (initializedRef.current) return;
		initializedRef.current = true;
		setName("");
		setBaseRef(
			initialBaseRef?.trim() ||
				branches?.current ||
				branches?.local[0] ||
				branches?.remote[0] ||
				"",
		);
		setSubmitting(false);
		setError(null);
	}, [branches?.current, branches?.local, branches?.remote, initialBaseRef, open]);

	const branchList = useMemo<BranchList>(
		() => ({
			local: branches?.local ?? [],
			remote: branches?.remote ?? [],
			defaultBranch: branches?.current ?? "",
		}),
		[branches],
	);
	const submit = async () => {
		if (!projectId || submitting) return;
		setSubmitting(true);
		setError(null);
		const trimmedName = name.trim();
		const request = {
			projectId,
			...(trimmedName ? { name: trimmedName } : {}),
			...(baseRef ? { baseRef } : {}),
		};
		try {
			const workspace = await getTransport().request("workspace.create", request);
			await onCreated(workspace);
			onOpenChange(false);
			setSubmitting(false);
		} catch (err) {
			setSubmitting(false);
			setError(errorText(err, t("git.actionFailed")));
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				className="w-[min(28rem,calc(100vw-32px))]"
				data-testid="new-worktree-dialog"
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					nameRef.current?.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("git.newWorktreeTitle")}</DialogTitle>
					<DialogDescription>{t("git.newWorktreeDescription")}</DialogDescription>
				</DialogHeader>
				<form
					className="flex flex-col gap-12"
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
					}}
				>
					<label className="flex min-w-0 flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">{t("git.worktreeNameLabel")}</span>
						<input
							ref={nameRef}
							data-testid="new-worktree-name"
							type="text"
							value={name}
							maxLength={80}
							placeholder={t("git.worktreeNamePlaceholder")}
							onChange={(event) => setName(event.currentTarget.value)}
							className="min-h-32 w-full rounded-sm border border-transparent bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-muted focus-visible:border-transparent focus-visible:focus-ring"
						/>
					</label>
					<div className="flex min-w-0 flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">{t("git.worktreeBase")}</span>
						<BranchPicker
							branches={branchList}
							selected={baseRef}
							label=""
							testid="new-worktree-base"
							triggerClassName={FIELD_PILL}
							showLocalOnly={false}
							onSelect={setBaseRef}
							onRefresh={onRefreshBranches}
						/>
					</div>
					{error ? (
						<p
							role="alert"
							data-testid="new-worktree-error"
							className="rounded-sm bg-feedback-error-subtle px-8 py-6 text-feedback-error tr-text-metadata"
						>
							{error}
						</p>
					) : null}
					<DialogFooter>
						<Button
							type="button"
							variant="ghost"
							disabled={submitting}
							onClick={() => onOpenChange(false)}
						>
							{t("common.cancel")}
						</Button>
						<Button
							type="submit"
							variant="primary"
							loading={submitting}
							disabled={!projectId || submitting}
							data-testid="new-worktree-confirm"
						>
							{t("git.createWorktree")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
