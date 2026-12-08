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
import { fileName } from "../lib";

export type FileEntryDialogMode =
	| { kind: "create-file"; parentDirectory: string }
	| { kind: "create-dir"; parentDirectory: string }
	| { kind: "rename"; path: string };

export function FileEntryDialog({
	mode,
	onOpenChange,
	onConfirm,
}: {
	mode: FileEntryDialogMode | null;
	onOpenChange: (open: boolean) => void;
	onConfirm: (value: string) => Promise<void>;
}) {
	const t = useT();
	const [value, setValue] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const inputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		if (!mode) return;
		setValue(mode.kind === "rename" ? fileName(mode.path) : "");
		setSubmitting(false);
	}, [mode]);

	const title =
		mode?.kind === "create-file"
			? t("panels.fileTree.createFileTitle")
			: mode?.kind === "create-dir"
				? t("panels.fileTree.createDirTitle")
				: mode?.kind === "rename"
					? t("panels.fileTree.renameTitle", { name: fileName(mode.path) })
					: "";

	const description =
		mode && mode.kind !== "rename" && mode.parentDirectory !== "."
			? t("panels.fileTree.createInFolder", { folder: mode.parentDirectory })
			: undefined;

	const placeholder =
		mode?.kind === "create-file"
			? t("panels.fileTree.createFilePlaceholder")
			: mode?.kind === "create-dir"
				? t("panels.fileTree.createDirPlaceholder")
				: undefined;

	const submit = async () => {
		const trimmed = value.trim();
		if (!trimmed || submitting) return;
		setSubmitting(true);
		try {
			await onConfirm(trimmed);
			setSubmitting(false);
			onOpenChange(false);
		} catch (error) {
			setSubmitting(false);
			throw error;
		}
	};

	return (
		<Dialog open={mode !== null} onOpenChange={onOpenChange}>
			<DialogContent
				data-testid="file-entry-dialog"
				className="w-[min(26rem,calc(100vw-32px))]"
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					inputRef.current?.focus();
					inputRef.current?.select();
				}}
			>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					{description ? <DialogDescription>{description}</DialogDescription> : null}
				</DialogHeader>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
					}}
					className="flex flex-col gap-12"
				>
					<input
						ref={inputRef}
						data-testid="file-entry-input"
						type="text"
						value={value}
						placeholder={placeholder}
						onChange={(event) => setValue(event.target.value)}
						className="min-h-32 w-full rounded-sm border border-control-border-default bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-muted focus-visible:border-control-border-active focus-visible:focus-ring"
					/>
					<DialogFooter>
						<Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
							{t("common.cancel")}
						</Button>
						<Button
							type="submit"
							variant="primary"
							disabled={value.trim().length === 0 || submitting}
							data-testid="file-entry-confirm"
						>
							{t("common.confirm")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
