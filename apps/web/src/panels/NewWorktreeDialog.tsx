import type { GitControlBranches, Workspace } from "@thinkrail/contracts";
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
import { useEffect, useRef, useState } from "react";
import { errorText, getTransport } from "../transport";

export function NewWorktreeDialog({
	open,
	onOpenChange,
	projectId,
	branches,
	onCreated,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	projectId: string | null;
	branches: GitControlBranches | null;
	onCreated: (workspace: Workspace) => Promise<void> | void;
}) {
	const t = useT();
	const [name, setName] = useState("");
	const [baseRef, setBaseRef] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const nameRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		if (!open) return;
		setName("");
		setBaseRef(branches?.current ?? branches?.local[0] ?? branches?.remote[0] ?? "");
		setSubmitting(false);
		setError(null);
	}, [branches?.current, branches?.local, branches?.remote, open]);

	const options = [...(branches?.local ?? []), ...(branches?.remote ?? [])].filter(
		(ref, index, list) => ref && list.indexOf(ref) === index,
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
							className="min-h-32 w-full rounded-sm border border-control-border-default bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-muted focus-visible:border-control-border-active focus-visible:focus-ring"
						/>
					</label>
					<label className="flex min-w-0 flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">{t("git.worktreeBase")}</span>
						<select
							data-testid="new-worktree-base"
							value={baseRef}
							onChange={(event) => setBaseRef(event.currentTarget.value)}
							className="min-h-32 w-full rounded-sm border border-control-border-default bg-control-bg px-8 tr-code-text text-text-default focus-visible:border-control-border-active focus-visible:focus-ring"
						>
							{options.map((ref) => (
								<option key={ref} value={ref}>
									{ref}
								</option>
							))}
						</select>
					</label>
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
