import { RiAddLine, RiDeleteBinLine, RiEditLine, RiRestartLine } from "@remixicon/react";
import type { MessageKey } from "@thinkrail/locales";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@thinkrail/ui/dialog";
import { ToggleSegment } from "@thinkrail/ui/toggle-segment";
import { cn } from "@thinkrail/ui/utils";
import { useState } from "react";
import {
	CONSOLE_HIGHLIGHT_COLORS,
	CONSOLE_HIGHLIGHT_SCOPES,
	CONSOLE_HIGHLIGHT_STYLES,
	type ConsoleHighlightColor,
	type ConsoleHighlightPrefs,
	type ConsoleHighlightRule,
	type ConsoleHighlightScope,
	type ConsoleHighlightStyle,
	defaultConsoleHighlightRules,
	highlightLineClasses,
	highlightMatchClasses,
	highlightSwatchClass,
	validateHighlightPattern,
} from "./debugConsoleHighlight";

const COLOR_KEYS: Record<ConsoleHighlightColor, MessageKey> = {
	error: "debug.highlights.color.error",
	warning: "debug.highlights.color.warning",
	info: "debug.highlights.color.info",
	success: "debug.highlights.color.success",
	accent: "debug.highlights.color.accent",
	neutral: "debug.highlights.color.neutral",
};

const SCOPE_KEYS: Record<ConsoleHighlightScope, MessageKey> = {
	match: "debug.highlights.scope.match",
	line: "debug.highlights.scope.line",
};

const STYLE_KEYS: Record<ConsoleHighlightStyle, MessageKey> = {
	text: "debug.highlights.style.text",
	background: "debug.highlights.style.background",
	both: "debug.highlights.style.both",
};

const FIELD_CLASS =
	"min-h-28 w-full rounded-md border-0 bg-control-bg px-8 tr-text-ui text-text-default placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring";

function emptyDraft(): ConsoleHighlightRule {
	return {
		id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
		label: "",
		pattern: "",
		isRegex: false,
		caseSensitive: false,
		enabled: true,
		color: "warning",
		scope: "match",
		style: "both",
	};
}

interface DebugConsoleHighlightsDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	prefs: ConsoleHighlightPrefs;
	onChange: (next: ConsoleHighlightPrefs) => void;
	defaultRules?: () => ConsoleHighlightRule[];
	testId?: string;
}

export function DebugConsoleHighlightsDialog({
	open,
	onOpenChange,
	prefs,
	onChange,
	defaultRules = defaultConsoleHighlightRules,
	testId = "debug-highlights-modal",
}: DebugConsoleHighlightsDialogProps) {
	const t = useT();
	const [draft, setDraft] = useState<ConsoleHighlightRule | null>(null);
	const [editingExisting, setEditingExisting] = useState(false);

	const startNew = () => {
		setEditingExisting(false);
		setDraft(emptyDraft());
	};

	const startEdit = (rule: ConsoleHighlightRule) => {
		setEditingExisting(true);
		setDraft({ ...rule });
	};

	const closeDraft = () => {
		setDraft(null);
		setEditingExisting(false);
	};

	const toggleEnabled = (id: string) => {
		onChange({
			...prefs,
			rules: prefs.rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
		});
	};

	const deleteRule = (id: string) => {
		onChange({
			...prefs,
			rules: prefs.rules.filter((r) => r.id !== id),
		});
		if (draft?.id === id) closeDraft();
	};

	const saveDraft = () => {
		if (!draft || !validateHighlightPattern(draft.pattern, draft.isRegex)) return;
		const normalized: ConsoleHighlightRule = {
			...draft,
			label: draft.label.trim() || draft.pattern.trim().slice(0, 40),
			pattern: draft.pattern,
		};
		const rules = editingExisting
			? prefs.rules.map((r) => (r.id === normalized.id ? normalized : r))
			: [...prefs.rules, normalized];
		onChange({ ...prefs, rules });
		closeDraft();
	};

	const patternValid = draft ? validateHighlightPattern(draft.pattern, draft.isRegex) : true;
	const showPatternError = Boolean(draft && draft.pattern.trim().length > 0 && !patternValid);

	return (
		<Dialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) closeDraft();
				onOpenChange(nextOpen);
			}}
		>
			<DialogContent className="max-w-[34rem]" data-testid={testId}>
				<DialogHeader>
					<DialogTitle>{t("debug.highlights.title")}</DialogTitle>
				</DialogHeader>

				<div className="flex min-w-0 flex-col gap-12">
					<div className="flex flex-wrap items-center justify-between gap-8 rounded-md bg-control-bg px-8 py-8">
						<label className="flex cursor-pointer items-center gap-8">
							<input
								type="checkbox"
								data-testid="debug-highlights-enabled"
								className="size-14 shrink-0 accent-primary"
								checked={prefs.enabled}
								onChange={(event) => {
									const checked = event.currentTarget.checked;
									onChange({ ...prefs, enabled: checked });
								}}
							/>
							<span className="tr-text-ui text-text-default">
								{t("debug.highlights.enableAll")}
							</span>
						</label>
						<div className="flex items-center gap-4">
							<Button
								variant="ghost"
								size="s"
								iconLeft={RiRestartLine}
								onClick={() => {
									onChange({ enabled: true, rules: defaultRules() });
									closeDraft();
								}}
							>
								{t("debug.highlights.reset")}
							</Button>
							{!draft ? (
								<Button
									variant="primary"
									size="s"
									iconLeft={RiAddLine}
									data-testid="debug-highlights-add"
									onClick={startNew}
								>
									{t("debug.highlights.add")}
								</Button>
							) : null}
						</div>
					</div>

					{draft ? (
						<div
							data-testid="debug-highlights-editor"
							className="flex min-w-0 flex-col gap-8 rounded-md border border-border-muted p-12"
						>
							<div className="grid gap-8 sm:grid-cols-2">
								<label className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("debug.highlights.label")}
									</span>
									<input
										type="text"
										data-testid="debug-highlights-label-input"
										value={draft.label}
										placeholder={t("debug.highlights.labelPlaceholder")}
										onChange={(event) => {
											const value = event.currentTarget.value;
											setDraft((prev) => (prev ? { ...prev, label: value } : prev));
										}}
										className={FIELD_CLASS}
									/>
								</label>
								<label className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("debug.highlights.pattern")}
									</span>
									<input
										type="text"
										data-testid="debug-highlights-pattern-input"
										value={draft.pattern}
										placeholder={t("debug.highlights.patternPlaceholder")}
										onChange={(event) => {
											const value = event.currentTarget.value;
											setDraft((prev) => (prev ? { ...prev, pattern: value } : prev));
										}}
										className={cn(FIELD_CLASS, "tr-code-text-small")}
									/>
								</label>
							</div>
							{showPatternError ? (
								<p className="tr-text-metadata text-feedback-error">
									{t("debug.highlights.invalidRegex")}
								</p>
							) : null}

							<div className="flex flex-col gap-4">
								<span className="tr-text-metadata text-text-muted">
									{t("debug.highlights.colorLabel")}
								</span>
								<div className="flex flex-wrap items-center gap-4">
									{CONSOLE_HIGHLIGHT_COLORS.map((color) => (
										<button
											key={color}
											type="button"
											data-testid={`debug-highlights-color-${color}`}
											aria-pressed={draft.color === color}
											onClick={() => setDraft((prev) => (prev ? { ...prev, color } : prev))}
											className={cn(
												"flex items-center gap-4 rounded-full px-8 py-4 tr-text-metadata transition-colors",
												draft.color === color
													? "bg-primary-subtle text-text-default ring-1 ring-control-border-active"
													: "bg-control-bg text-text-muted hover:bg-control-bg-hovered",
											)}
										>
											<span
												className={cn("size-8 rounded-full", highlightSwatchClass(color))}
												aria-hidden="true"
											/>
											{t(COLOR_KEYS[color])}
										</button>
									))}
								</div>
							</div>

							<div className="flex flex-wrap gap-12">
								<div className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("debug.highlights.scopeLabel")}
									</span>
									<div className="flex items-center gap-2 rounded-md bg-control-bg p-2">
										{CONSOLE_HIGHLIGHT_SCOPES.map((scope) => (
											<ToggleSegment
												key={scope}
												testid={`debug-highlights-scope-${scope}`}
												label={t(SCOPE_KEYS[scope])}
												active={draft.scope === scope}
												onClick={() => setDraft((prev) => (prev ? { ...prev, scope } : prev))}
											/>
										))}
									</div>
								</div>

								<div className="flex flex-col gap-4">
									<span className="tr-text-metadata text-text-muted">
										{t("debug.highlights.styleLabel")}
									</span>
									<div className="flex items-center gap-2 rounded-md bg-control-bg p-2">
										{CONSOLE_HIGHLIGHT_STYLES.map((style) => (
											<ToggleSegment
												key={style}
												testid={`debug-highlights-style-${style}`}
												label={t(STYLE_KEYS[style])}
												active={draft.style === style}
												onClick={() => setDraft((prev) => (prev ? { ...prev, style } : prev))}
											/>
										))}
									</div>
								</div>
							</div>

							<div className="flex flex-wrap items-center gap-12">
								<label className="flex cursor-pointer items-center gap-6 tr-text-metadata text-text-muted">
									<input
										type="checkbox"
										className="size-12 accent-primary"
										checked={draft.isRegex}
										onChange={(event) => {
											const checked = event.currentTarget.checked;
											setDraft((prev) => (prev ? { ...prev, isRegex: checked } : prev));
										}}
									/>
									{t("debug.highlights.regex")}
								</label>
								<label className="flex cursor-pointer items-center gap-6 tr-text-metadata text-text-muted">
									<input
										type="checkbox"
										className="size-12 accent-primary"
										checked={draft.caseSensitive}
										onChange={(event) => {
											const checked = event.currentTarget.checked;
											setDraft((prev) => (prev ? { ...prev, caseSensitive: checked } : prev));
										}}
									/>
									{t("debug.highlights.caseSensitive")}
								</label>
							</div>

							<div className="flex flex-col gap-4">
								<span className="tr-text-metadata text-text-muted">
									{t("debug.highlights.preview")}
								</span>
								<div className="rounded-md bg-sunken px-8 py-6 tr-code-text-small text-text-default">
									{draft.scope === "line" ? (
										<div className={cn("py-2", highlightLineClasses(draft))}>
											{t("debug.highlights.previewLine", {
												token: draft.pattern.trim() || "warning",
											})}
										</div>
									) : (
										<div>
											{t("debug.highlights.previewPrefix")}{" "}
											<span className={highlightMatchClasses(draft)}>
												{draft.pattern.trim() || "warning"}
											</span>{" "}
											{t("debug.highlights.previewSuffix")}
										</div>
									)}
								</div>
							</div>

							<div className="flex justify-end gap-6">
								<Button variant="ghost" size="s" onClick={closeDraft}>
									{t("common.cancel")}
								</Button>
								<Button
									variant="primary"
									size="s"
									data-testid="debug-highlights-save"
									disabled={!patternValid}
									onClick={saveDraft}
								>
									{t("debug.highlights.save")}
								</Button>
							</div>
						</div>
					) : null}

					<div className="flex max-h-[18rem] flex-col gap-4 overflow-y-auto">
						{prefs.rules.length === 0 ? (
							<p className="py-8 text-center tr-text-metadata text-text-subtle">
								{t("debug.highlights.empty")}
							</p>
						) : (
							prefs.rules.map((rule) => (
								<div
									key={rule.id}
									className="flex min-w-0 items-center gap-8 rounded-md bg-control-bg px-8 py-6"
								>
									<input
										type="checkbox"
										className="size-12 shrink-0 accent-primary"
										aria-label={rule.label}
										checked={rule.enabled}
										onChange={() => toggleEnabled(rule.id)}
									/>
									<span
										className={cn("size-8 shrink-0 rounded-full", highlightSwatchClass(rule.color))}
										aria-hidden="true"
									/>
									<button
										type="button"
										onClick={() => startEdit(rule)}
										className="flex min-w-0 flex-1 flex-col items-start gap-2 text-left"
									>
										<span className="truncate tr-text-ui text-text-default">{rule.label}</span>
										<span className="max-w-full truncate tr-code-text-small text-text-subtle">
											{rule.pattern}
										</span>
									</button>
									<span className="hidden shrink-0 rounded-sm bg-sunken px-6 py-2 tr-text-metadata text-text-muted sm:inline">
										{t(SCOPE_KEYS[rule.scope])} · {t(STYLE_KEYS[rule.style])}
									</span>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiEditLine}
										label={t("debug.highlights.edit")}
										onClick={() => startEdit(rule)}
									/>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiDeleteBinLine}
										label={t("common.delete")}
										onClick={() => deleteRule(rule.id)}
									/>
								</div>
							))
						)}
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
