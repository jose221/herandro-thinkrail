import { RiArrowLeftRightLine, RiGitMergeLine } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { cn } from "@thinkrail/ui/utils";
import { useEffect, useState } from "react";

const SELECT_CLASS =
	"min-h-28 min-w-0 rounded-sm border border-control-border-default bg-control-bg px-8 tr-text-ui text-text-default focus-visible:border-control-border-active focus-visible:focus-ring disabled:border-control-disabled-border disabled:bg-control-disabled-bg disabled:text-control-disabled-text";

export function MergeBranchDialog({
	open,
	onOpenChange,
	localBranches,
	remoteBranches,
	currentBranch,
	busy,
	onMerge,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	localBranches: readonly string[];
	remoteBranches: readonly string[];
	currentBranch: string;
	busy: boolean;
	onMerge: (source: string, destination: string) => void;
}) {
	const t = useT();
	const [source, setSource] = useState(currentBranch);
	const [destination, setDestination] = useState("");

	useEffect(() => {
		if (!open) return;
		setSource(currentBranch);
		setDestination("");
	}, [open, currentBranch]);

	const ready = source !== "" && destination !== "" && source !== destination;
	const canSwap = destination !== "" && localBranches.includes(source);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent size="md" data-testid="merge-dialog">
				<DialogHeader>
					<DialogTitle>{t("git.mergeDialogTitle")}</DialogTitle>
					<DialogDescription>{t("git.mergeDialogDescription")}</DialogDescription>
				</DialogHeader>
				<form
					className="flex flex-col gap-12"
					onSubmit={(event) => {
						event.preventDefault();
						if (ready) onMerge(source, destination);
					}}
				>
					<div className="flex flex-col gap-8 sm:flex-row sm:items-end">
						<label className="flex min-w-0 flex-1 flex-col gap-4">
							<span className="tr-text-eyebrow text-text-muted">{t("git.mergeSource")}</span>
							<select
								className={cn(SELECT_CLASS, "tr-code-text")}
								value={source}
								disabled={busy}
								onChange={(event) => setSource(event.currentTarget.value)}
								data-testid="merge-source"
							>
								<option value="" disabled>
									{t("git.mergeSourcePlaceholder")}
								</option>
								<optgroup label={t("git.localBranches")}>
									{localBranches.map((name) => (
										<option key={`local:${name}`} value={name}>
											{name}
										</option>
									))}
								</optgroup>
								{remoteBranches.length > 0 ? (
									<optgroup label={t("git.remoteBranches")}>
										{remoteBranches.map((name) => (
											<option key={`remote:${name}`} value={name}>
												{name}
											</option>
										))}
									</optgroup>
								) : null}
							</select>
						</label>
						<IconButton
							icon={RiArrowLeftRightLine}
							label={t("git.mergeSwap")}
							variant="outline"
							size="m"
							className="shrink-0 self-start sm:self-end"
							disabled={!canSwap || busy}
							onClick={() => {
								setSource(destination);
								setDestination(source);
							}}
							data-testid="merge-swap"
						/>
						<label className="flex min-w-0 flex-1 flex-col gap-4">
							<span className="tr-text-eyebrow text-text-muted">{t("git.mergeDestination")}</span>
							<select
								className={cn(SELECT_CLASS, "tr-code-text")}
								value={destination}
								disabled={busy}
								onChange={(event) => setDestination(event.currentTarget.value)}
								data-testid="merge-destination"
							>
								<option value="" disabled>
									{t("git.mergeDestinationPlaceholder")}
								</option>
								{localBranches.map((name) => (
									<option key={`dest:${name}`} value={name}>
										{name}
									</option>
								))}
							</select>
						</label>
					</div>
					<p
						className="rounded-sm border border-border-default bg-control-bg px-8 py-6 tr-text-metadata text-text-muted"
						data-testid="merge-summary"
					>
						{ready ? t("git.mergeSummary", { source, destination }) : t("git.mergeHint")}
					</p>
					<DialogFooter>
						<Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
							{t("common.cancel")}
						</Button>
						<Button
							type="submit"
							variant="primary"
							iconLeft={RiGitMergeLine}
							loading={busy}
							disabled={!ready}
							data-testid="merge-submit"
						>
							{t("git.mergeSubmit")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
