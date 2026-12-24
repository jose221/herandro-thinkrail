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
import { errorText } from "../transport";

export function GitNameDialog({
	open,
	title,
	description,
	label,
	initialValue = "",
	placeholder,
	confirmLabel,
	transform,
	finalize,
	onOpenChange,
	onSubmit,
}: {
	open: boolean;
	title: string;
	description?: string | undefined;
	label?: string;
	initialValue?: string;
	placeholder?: string;
	confirmLabel?: string;
	transform?: ((raw: string) => string) | undefined;
	finalize?: ((value: string) => string) | undefined;
	onOpenChange: (open: boolean) => void;
	onSubmit: (value: string) => Promise<void> | void;
}) {
	const t = useT();
	const [value, setValue] = useState(initialValue);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		if (!open) return;
		setValue(initialValue);
		setSubmitting(false);
		setError(null);
	}, [initialValue, open]);

	const submit = async () => {
		const trimmed = finalize ? finalize(value) : value.trim();
		if (!trimmed || submitting) return;
		setSubmitting(true);
		setError(null);
		try {
			await onSubmit(trimmed);
			setSubmitting(false);
		} catch (err) {
			setSubmitting(false);
			setError(errorText(err, t("git.actionFailed")));
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				className="w-[min(26rem,calc(100vw-32px))]"
				data-testid="git-name-dialog"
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
					className="flex flex-col gap-12"
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
					}}
				>
					<label className="flex min-w-0 flex-col gap-4">
						{label ? <span className="tr-text-metadata text-text-muted">{label}</span> : null}
						<input
							ref={inputRef}
							data-testid="git-name-input"
							type="text"
							value={value}
							placeholder={placeholder}
							maxLength={200}
							onChange={(event) => {
								const next = event.currentTarget.value;
								setValue(transform ? transform(next) : next);
							}}
							className="min-h-32 w-full rounded-sm border border-transparent bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-muted focus-visible:border-transparent focus-visible:focus-ring"
						/>
					</label>
					{error ? (
						<p
							role="alert"
							data-testid="git-name-error"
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
							disabled={(finalize ? finalize(value) : value.trim()).length === 0 || submitting}
							data-testid="git-name-confirm"
						>
							{confirmLabel ?? t("common.confirm")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
