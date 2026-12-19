import {
	RiAddLine,
	RiDeleteBinLine,
	RiEditLine,
	RiLoader4Line,
	RiRefreshLine,
	RiRobot2Line,
	RiStopLine,
	RiTerminalBoxLine,
} from "@remixicon/react";
import type {
	FileExecutableDetection,
	FileExecutablePlacement,
	FileExecutableRule,
	ThinkingLevel,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { Input } from "@thinkrail/ui/input";
import { Textarea } from "@thinkrail/ui/textarea";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SelectedAcpModel } from "@/acp";
import { parseModelRef } from "@/chat/ModelEffortLabel";
import { useModelCatalog } from "@/chat/useModelCatalog";
import { useModelPreferences } from "@/chat/useModelPreferences";
import {
	AiModelConfigControl,
	toAcpModelSelection,
	toSelectedAcpModel,
} from "@/panels/AiModelConfigControl";
import { SettingsNotice, SettingsPage, SettingsRow } from "@/settingsKit";
import { selectActiveWorkspace, selectPickerModels, toast, useAppStore } from "@/store";
import { errorText, getTransport } from "@/transport";
import { formatElapsed } from "../chat/SessionStatsBar";
import { fileName } from "../lib";
import {
	analyzeExecutablesPrompt,
	cancelExecutableAnalysis,
	createExecutableRule,
	deleteExecutableRule,
	openExecutableRunTerminal,
	stopExecutableRun,
	updateExecutableRule,
} from "./actions";
import { PlacementIcon, RunStatusIcon, useExecutablesSubscription } from "./ExecutablesBar";
import { isRunActive, RUN_STATUS_KEYS, runDurationMs, useRunClock } from "./runStatus";
import { supportsFileExecutables, useExecutablesStore, workspaceExecutablesState } from "./store";

const TOKENS_HINT = "{{file}} {{dir}} {{name}} {{stem}} {{ext}} {{absFile}} {{python}}";

function matcherLabel(rule: { extension?: string; regex?: string }): string {
	if (rule.extension) return rule.extension;
	const regex = rule.regex ?? "";
	const match = /^\\\.\(\?:([^)]+)\)\$$/.exec(regex);
	if (match?.[1]) {
		return match[1]
			.split("|")
			.map((ext) => `.${ext.replaceAll("\\", "")}`)
			.join(" ");
	}
	return regex;
}

function detectionExtensions(item: FileExecutableDetection): string[] {
	const list = item.extensions && item.extensions.length > 0 ? item.extensions : [item.extension];
	return [...new Set(list)];
}

function useActiveExecutablesWorkspace(): string | null {
	return useAppStore((s) => selectActiveWorkspace(s)?.id ?? null);
}

function PlacementSelect({
	value,
	onChange,
}: {
	value: FileExecutablePlacement;
	onChange: (next: FileExecutablePlacement) => void;
}) {
	const t = useT();
	return (
		<select
			value={value}
			onChange={(event) => onChange(event.currentTarget.value as FileExecutablePlacement)}
			aria-label={t("executables.rules.placement")}
			className="h-28 min-w-0 rounded-sm border border-control-border-default bg-control-bg px-8 tr-text-ui text-text-default focus-visible:focus-ring"
		>
			<option value="default">{t("executables.rules.placement.default")}</option>
			<option value="sandbox">{t("executables.rules.placement.sandbox")}</option>
			<option value="host">{t("executables.rules.placement.host")}</option>
		</select>
	);
}

interface RuleDraft {
	ruleId?: string;
	name: string;
	description: string;
	extension: string;
	regex: string;
	command: string;
	placement: FileExecutablePlacement;
	enabled: boolean;
}

const EMPTY_DRAFT: RuleDraft = {
	name: "",
	description: "",
	extension: "",
	regex: "",
	command: "",
	placement: "default",
	enabled: true,
};

function RuleEditorDialog({
	workspaceId,
	open,
	draft,
	onClose,
}: {
	workspaceId: string;
	open: boolean;
	draft: RuleDraft;
	onClose: () => void;
}) {
	const t = useT();
	const [form, setForm] = useState<RuleDraft>(draft);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		if (open) {
			setForm(draft);
			setError(null);
		}
	}, [draft, open]);
	const patch = (next: Partial<RuleDraft>) => setForm((prev) => ({ ...prev, ...next }));
	const save = async () => {
		if (
			!form.name.trim() ||
			!form.command.trim() ||
			(!form.extension.trim() && !form.regex.trim())
		) {
			setError(t("executables.rules.invalid"));
			return;
		}
		setSaving(true);
		setError(null);
		const input = {
			name: form.name.trim(),
			command: form.command.trim(),
			...(form.description.trim() ? { description: form.description.trim() } : {}),
			...(form.extension.trim() ? { extension: form.extension.trim() } : {}),
			...(form.regex.trim() ? { regex: form.regex.trim() } : {}),
			placement: form.placement,
			enabled: form.enabled,
		};
		const result = form.ruleId
			? await updateExecutableRule(workspaceId, form.ruleId, input)
			: await createExecutableRule(workspaceId, input);
		setSaving(false);
		if (result) onClose();
	};
	return (
		<Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
			<DialogContent className="max-w-[36rem]" data-testid="executable-rule-dialog">
				<DialogHeader>
					<DialogTitle>
						{form.ruleId ? t("executables.rules.edit") : t("executables.rules.add")}
					</DialogTitle>
				</DialogHeader>
				<div className="flex min-w-0 flex-col gap-12">
					<div className="flex flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">{t("executables.rules.name")}</span>
						<Input
							aria-label={t("executables.rules.name")}
							value={form.name}
							onChange={(event) => patch({ name: event.currentTarget.value })}
							placeholder={t("executables.rules.namePlaceholder")}
						/>
					</div>
					<div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
						<div className="flex flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">
								{t("executables.rules.extension")}
							</span>
							<Input
								aria-label={t("executables.rules.extension")}
								value={form.extension}
								onChange={(event) => patch({ extension: event.currentTarget.value })}
								placeholder={t("executables.rules.extensionPlaceholder")}
							/>
						</div>
						<div className="flex flex-col gap-4">
							<span className="tr-text-metadata text-text-muted">
								{t("executables.rules.regex")}
							</span>
							<Input
								aria-label={t("executables.rules.regex")}
								value={form.regex}
								onChange={(event) => patch({ regex: event.currentTarget.value })}
								placeholder={t("executables.rules.regexPlaceholder")}
							/>
						</div>
					</div>
					<div className="flex flex-col gap-4">
						<span className="tr-text-metadata text-text-muted">
							{t("executables.rules.command")}
						</span>
						<Input
							aria-label={t("executables.rules.command")}
							value={form.command}
							onChange={(event) => patch({ command: event.currentTarget.value })}
							placeholder={t("executables.rules.commandPlaceholder")}
						/>
						<span className="tr-text-metadata text-text-subtle">{TOKENS_HINT}</span>
					</div>
					<div className="flex flex-wrap items-center gap-12">
						<PlacementSelect
							value={form.placement}
							onChange={(placement) => patch({ placement })}
						/>
						<label className="flex items-center gap-6 tr-text-metadata text-text-default">
							<input
								type="checkbox"
								checked={form.enabled}
								onChange={(event) => patch({ enabled: event.currentTarget.checked })}
							/>
							{t("executables.rules.enabled")}
						</label>
					</div>
					{error ? <SettingsNotice variant="warning">{error}</SettingsNotice> : null}
				</div>
				<DialogFooter>
					<Button variant="ghost" size="m" onClick={onClose}>
						{t("executables.rules.cancel")}
					</Button>
					<Button
						variant="primary"
						size="m"
						loading={saving}
						disabled={saving}
						onClick={() => void save()}
					>
						{t("executables.rules.save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function DetectionList({
	workspaceId,
	onAddRule,
}: {
	workspaceId: string;
	onAddRule: (detection: FileExecutableDetection) => void;
}) {
	const t = useT();
	const [detections, setDetections] = useState<FileExecutableDetection[] | null>(null);
	const [scanned, setScanned] = useState<{ files: number; truncated: boolean } | null>(null);
	const [loading, setLoading] = useState(false);
	const [failed, setFailed] = useState(false);
	const scan = useCallback(async () => {
		setLoading(true);
		setFailed(false);
		try {
			const res = await getTransport().request("file.executables.detect", { workspaceId });
			setDetections(res.detections);
			setScanned({ files: res.scannedFiles, truncated: res.truncated });
		} catch (error) {
			toast.error(errorText(error), t("executables.actionFailed"));
			setFailed(true);
		} finally {
			setLoading(false);
		}
	}, [workspaceId, t]);
	return (
		<div className="flex min-w-0 flex-col gap-12">
			<div className="flex flex-wrap items-center gap-8">
				<Button
					variant="outline"
					size="m"
					iconLeft={RiRefreshLine}
					loading={loading}
					disabled={loading}
					onClick={() => void scan()}
				>
					{loading ? t("executables.detect.scanning") : t("executables.detect.scan")}
				</Button>
				{scanned ? (
					<span className="tr-text-metadata text-text-muted">
						{t("executables.detect.scanned", {
							files: scanned.files,
							truncated: scanned.truncated ? t("executables.detect.truncatedNote") : "",
						})}
					</span>
				) : null}
			</div>
			{failed ? (
				<SettingsNotice variant="warning">{t("executables.actionFailed")}</SettingsNotice>
			) : null}
			{detections === null ? (
				<p className="tr-text-metadata text-text-muted">{t("executables.detect.description")}</p>
			) : detections.length === 0 ? (
				<p className="tr-text-metadata text-text-muted">{t("executables.detect.empty")}</p>
			) : (
				<ul className="flex min-w-0 flex-col gap-8">
					{detections.map((item) => (
						<li
							key={detectionExtensions(item).join(",")}
							className="flex min-w-0 flex-wrap items-center gap-8 rounded-md border border-border-default bg-control-bg px-12 py-8"
						>
							<span className="tr-code-text-small text-text-default">
								{detectionExtensions(item).join(" ")}
							</span>
							<span className="tr-text-metadata text-text-muted">
								{t("executables.detect.files", { count: item.matches })}
							</span>
							<span
								className={cn(
									"rounded-sm px-6 py-2 tr-text-metadata",
									item.executable
										? "bg-feedback-success-subtle text-feedback-success"
										: "bg-control-bg-hovered text-text-muted",
								)}
							>
								{item.executable
									? t("executables.detect.runnable")
									: t("executables.detect.needsCommand")}
							</span>
							{item.coveredBy ? (
								<span className="truncate tr-text-metadata text-text-subtle">
									{item.coveredBy} · {item.suggestedCommand}
								</span>
							) : !item.executable ? (
								<span className="truncate tr-text-metadata text-text-subtle">
									{t("executables.detect.aiHint")}
								</span>
							) : null}
							<span className="ml-auto flex shrink-0 items-center gap-6">
								<Button
									variant="ghost"
									size="s"
									iconLeft={RiAddLine}
									onClick={() => onAddRule(item)}
								>
									{t("executables.detect.addRule")}
								</Button>
							</span>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

function AnalysisSection({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const state = useExecutablesStore((store) => workspaceExecutablesState(store, workspaceId));
	const [prompt, setPrompt] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [modelDialog, setModelDialog] = useState(false);
	const [acp, setAcp] = useState<SelectedAcpModel | null>(null);
	const [modelRef, setModelRef] = useState("");
	const [thinking, setThinking] = useState<ThinkingLevel>("off");
	const acpClients = useAppStore((s) => s.acpClients);
	const hiddenModels = useAppStore((s) => s.hiddenModels);
	const { models: catalogModels, refreshing, refresh } = useModelCatalog(modelDialog);
	const selectedAcp = useMemo(
		() => toSelectedAcpModel(toAcpModelSelection(acp), acpClients),
		[acp, acpClients],
	);
	const parsed = modelRef ? parseModelRef(modelRef) : null;
	const currentModel = useMemo(
		() =>
			parsed
				? (catalogModels.find((m) => m.provider === parsed.provider && m.id === parsed.id) ?? null)
				: null,
		[catalogModels, parsed],
	);
	const pickerModels = useMemo(
		() => selectPickerModels(catalogModels, hiddenModels, currentModel ? [currentModel] : []),
		[catalogModels, hiddenModels, currentModel],
	);
	const preferences = useModelPreferences(pickerModels);

	const submit = async () => {
		const trimmed = prompt.trim();
		if (!trimmed) return;
		setSubmitting(true);
		try {
			const modelSelection = modelRef ? parseModelRef(modelRef) : null;
			const acpSelection = toAcpModelSelection(acp);
			await analyzeExecutablesPrompt(workspaceId, trimmed, {
				...(acpSelection ? { acp: acpSelection } : {}),
				...(modelSelection ? { model: `${modelSelection.provider}/${modelSelection.id}` } : {}),
				...(thinking && thinking !== "off" ? { thinking } : {}),
			});
			setPrompt("");
		} catch (error) {
			toast.error(errorText(error), t("executables.actionFailed"));
		} finally {
			setSubmitting(false);
		}
	};

	const jobs = [...state.analysisJobs].reverse();
	const activeJob = jobs.find((job) => job.status === "running" || job.status === "queued");
	return (
		<div className="flex min-w-0 flex-col gap-12">
			<p className="tr-text-metadata text-text-muted">{t("executables.ai.description")}</p>
			<Textarea
				value={prompt}
				onChange={(event) => setPrompt(event.currentTarget.value)}
				placeholder={t("executables.ai.placeholder")}
				rows={3}
				disabled={submitting}
				data-testid="executable-ai-prompt"
			/>
			<div className="flex flex-wrap items-center gap-8">
				<Button
					variant="primary"
					size="m"
					iconLeft={RiRobot2Line}
					loading={submitting}
					disabled={submitting || !prompt.trim()}
					onClick={() => void submit()}
				>
					{submitting ? t("executables.ai.submitting") : t("executables.ai.submit")}
				</Button>
				<Button
					variant="outline"
					size="m"
					onClick={() => setModelDialog(true)}
					data-testid="executable-ai-model"
				>
					{selectedAcp
						? `${selectedAcp.clientName}${selectedAcp.model ? ` · ${selectedAcp.model.label}` : ""}`
						: currentModel
							? `${currentModel.name}`
							: t("executables.ai.modelAuto")}
				</Button>
			</div>
			{jobs.length > 0 ? (
				<ul className="flex min-w-0 flex-col gap-8">
					{jobs.map((job) => (
						<li
							key={job.id}
							className={cn(
								"flex min-w-0 flex-col gap-6 rounded-md border border-border-default bg-control-bg px-12 py-8",
							)}
						>
							<div className="flex min-w-0 flex-wrap items-center gap-8">
								<span className="min-w-0 flex-1 truncate tr-text-ui text-text-default">
									{job.prompt}
								</span>
								<span className="truncate tr-text-metadata text-text-muted">
									{job.status === "running"
										? t("executables.ai.status.running")
										: job.status === "queued"
											? t("executables.ai.status.queued")
											: job.status === "completed"
												? t("executables.ai.status.completed", {
														created: job.createdRules,
														updated: job.updatedRules,
													})
												: job.status === "cancelled"
													? t("executables.ai.status.cancelled")
													: (job.error ?? t("executables.ai.status.failed"))}
								</span>
								{job.id === activeJob?.id ? (
									<IconButton
										variant="ghost"
										size="s"
										icon={RiStopLine}
										label={t("executables.ai.cancel")}
										tooltip={t("executables.ai.cancel")}
										onClick={() => void cancelExecutableAnalysis(workspaceId, job.id)}
									/>
								) : null}
							</div>
							{job.summary ? (
								<p className="tr-text-metadata text-text-muted">{job.summary}</p>
							) : null}
							{job.steps && job.steps.length > 0 ? (
								<details className="tr-text-metadata text-text-subtle">
									<summary>{t("executables.ai.steps")}</summary>
									<ul className="mt-4 flex flex-col gap-2">
										{job.steps.map((step, index) => (
											<li key={`${job.id}-${index}`} className="truncate">
												{step}
											</li>
										))}
									</ul>
								</details>
							) : null}
						</li>
					))}
				</ul>
			) : null}
			<Dialog open={modelDialog} onOpenChange={setModelDialog}>
				<DialogContent className="max-w-[36rem]">
					<DialogHeader>
						<DialogTitle>{t("executables.ai.model")}</DialogTitle>
					</DialogHeader>
					<AiModelConfigControl
						models={pickerModels}
						currentModel={currentModel}
						level={thinking}
						refreshing={refreshing}
						onRefresh={refresh}
						preferences={preferences}
						selectedAcp={selectedAcp}
						defaultOption={{
							resolved: null,
							active: !modelRef && !acp,
							label: t("executables.ai.modelAuto"),
							onSelect: () => {
								setModelRef("");
								setAcp(null);
							},
						}}
						onSelectNormal={({ model, level }) => {
							setAcp(null);
							setModelRef(`${model.provider}/${model.id}`);
							if (level) setThinking(level);
						}}
						onSelectNormalLevel={setThinking}
						onSelectAcp={setAcp}
						workspaceId={workspaceId}
						container={null}
					/>
				</DialogContent>
			</Dialog>
		</div>
	);
}

function outputStreamClass(stream: "stdout" | "stderr" | "system"): string {
	if (stream === "stderr") return "text-feedback-error";
	if (stream === "system") return "text-text-subtle";
	return "text-text-default";
}

function RunsSection({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const state = useExecutablesStore((store) => workspaceExecutablesState(store, workspaceId));
	const selected =
		state.runs.find((run) => run.id === state.selectedRunId) ??
		state.runs[state.runs.length - 1] ??
		null;
	const output = selected ? (state.outputByRun[selected.id] ?? []) : [];
	const outputText = useMemo(() => output.map((entry) => entry.text).join(""), [output]);
	const active = isRunActive(selected);
	const now = useRunClock(active);
	const outputRef = useRef<HTMLPreElement>(null);
	useEffect(() => {
		const element = outputRef.current;
		if (element) element.scrollTop = element.scrollHeight;
	}, [selected?.id, outputText]);
	if (state.runs.length === 0) {
		return (
			<div className="flex items-center gap-8 rounded-md border border-dashed border-border-default bg-control-bg px-12 py-16 text-text-muted">
				<RiTerminalBoxLine className="size-14 shrink-0 text-text-subtle" aria-hidden />
				<span className="tr-text-metadata">{t("executables.runs.empty")}</span>
			</div>
		);
	}
	return (
		<div className="grid min-w-0 grid-cols-1 gap-12 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
			<ul className="flex min-w-0 flex-col gap-8">
				{state.runs.map((run) => {
					const selectedRun = run.id === selected?.id;
					const running = isRunActive(run);
					return (
						<li key={run.id}>
							<button
								type="button"
								data-testid={`executable-run-item-${run.id}`}
								data-active={selectedRun || undefined}
								className={cn(
									"flex w-full min-w-0 flex-col gap-6 rounded-md border px-12 py-8 text-left transition-colors",
									selectedRun
										? "border-primary bg-primary-subtle"
										: "border-border-default bg-control-bg hover:bg-control-bg-hovered",
								)}
								onClick={() => useExecutablesStore.getState().selectRun(workspaceId, run.id)}
							>
								<span className="flex min-w-0 items-center gap-8">
									<RunStatusIcon status={run.status} className="size-14" />
									<span className="min-w-0 flex-1 truncate tr-text-ui text-text-default">
										{fileName(run.file)}
									</span>
								</span>
								<span className="flex min-w-0 items-center gap-8 tr-text-metadata text-text-muted">
									<PlacementIcon placement={run.placement} className="size-12" />
									<span className="min-w-0 flex-1 truncate">{run.ruleName}</span>
									<span className="shrink-0 tabular-nums text-text-subtle">
										{running
											? formatElapsed(t, runDurationMs(run, now))
											: run.exitCode !== undefined
												? t("executables.runs.exitCode", { code: run.exitCode })
												: t(RUN_STATUS_KEYS[run.status])}
									</span>
								</span>
							</button>
						</li>
					);
				})}
			</ul>
			{selected ? (
				<div className="flex min-w-0 flex-col gap-8">
					<div className="flex min-w-0 flex-col gap-8 rounded-md border border-border-default bg-container-elevated-bg p-12">
						<div className="flex min-w-0 flex-wrap items-center gap-8">
							<RunStatusIcon status={selected.status} className="size-14" />
							<span className="min-w-0 truncate tr-text-ui text-text-default">
								{fileName(selected.file)}
							</span>
							<span className="flex shrink-0 items-center gap-4 rounded-sm border border-border-default bg-control-bg px-6 py-2 tr-text-metadata text-text-muted">
								<PlacementIcon placement={selected.placement} className="size-12" />
								{selected.placement === "sandbox"
									? t("executables.runs.placement.sandbox")
									: t("executables.runs.placement.host")}
							</span>
							<span
								data-testid="executable-run-status"
								className={cn(
									"rounded-sm px-6 py-2 tr-text-metadata",
									selected.status === "running" || selected.status === "starting"
										? "bg-feedback-info-subtle text-feedback-info"
										: selected.status === "exited"
											? "bg-feedback-success-subtle text-feedback-success"
											: selected.status === "error"
												? "bg-feedback-error-subtle text-feedback-error"
												: "bg-control-bg-hovered text-text-muted",
								)}
							>
								{t(RUN_STATUS_KEYS[selected.status])}
							</span>
							<span className="ml-auto flex shrink-0 items-center gap-6">
								<span className="tabular-nums tr-text-metadata text-text-muted">
									{formatElapsed(t, runDurationMs(selected, now))}
								</span>
								{selected.exitCode !== undefined ? (
									<span className="tr-text-metadata text-text-muted">
										{t("executables.runs.exitCode", { code: selected.exitCode })}
									</span>
								) : null}
								<Button
									variant="outline"
									size="s"
									iconLeft={RiTerminalBoxLine}
									data-testid="executable-run-open-terminal"
									onClick={() => openExecutableRunTerminal(workspaceId, selected)}
								>
									{t("executables.runs.openTerminal")}
								</Button>
								{active ? (
									<Button
										variant="outline"
										size="s"
										iconLeft={RiStopLine}
										data-testid="executable-run-stop"
										onClick={() => void stopExecutableRun(workspaceId, selected.id)}
									>
										{t("executables.runs.stop")}
									</Button>
								) : null}
							</span>
						</div>
						<div className="flex min-w-0 items-center gap-8 rounded-sm border border-border-default bg-control-bg px-8 py-6">
							<RiTerminalBoxLine className="size-12 shrink-0 text-text-subtle" aria-hidden />
							<code
								className="min-w-0 flex-1 truncate tr-code-text-small text-text-default"
								title={selected.command}
							>
								{selected.command}
							</code>
						</div>
						<span className="truncate tr-text-metadata text-text-subtle" title={selected.ruleName}>
							{selected.ruleName} · {selected.file}
						</span>
					</div>
					<div className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border-default bg-container-terminal-bg">
						<div className="flex shrink-0 items-center gap-8 border-b border-border-default bg-container-elevated-bg px-12 py-6">
							<span className="tr-text-eyebrow text-text-subtle">
								{t("executables.runs.output")}
							</span>
							{active ? (
								<span className="ml-auto flex items-center gap-6 tr-text-metadata text-feedback-info">
									<RiLoader4Line
										className="size-12 shrink-0 animate-spin motion-reduce:animate-none"
										aria-hidden
									/>
									{t(RUN_STATUS_KEYS[selected.status])}
								</span>
							) : null}
						</div>
						<pre
							ref={outputRef}
							data-testid="executable-run-output"
							className="max-h-96 min-h-40 overflow-auto p-12 tr-code-text-small whitespace-pre-wrap break-words text-text-default"
						>
							{output.length === 0 ? (
								<span className="text-text-muted">{t("executables.runs.waitingOutput")}</span>
							) : (
								output.map((entry, index) => (
									<span key={`${entry.id}-${index}`} className={outputStreamClass(entry.stream)}>
										{entry.text}
									</span>
								))
							)}
						</pre>
					</div>
				</div>
			) : null}
		</div>
	);
}

export function ExecutablesSettings() {
	const t = useT();
	const protocolVersion = useAppStore((s) => s.protocolVersion);
	const supported = supportsFileExecutables(protocolVersion);
	const workspaceId = useActiveExecutablesWorkspace();
	const state = useExecutablesStore((store) =>
		workspaceId ? workspaceExecutablesState(store, workspaceId) : undefined,
	);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [draft, setDraft] = useState<RuleDraft>(EMPTY_DRAFT);
	useExecutablesSubscription(workspaceId);

	if (!supported) {
		return (
			<SettingsPage title={t("executables.title")} description={t("executables.description")}>
				<SettingsNotice variant="info" rowId="executables-host-too-old">
					{t("executables.hostTooOld")}
				</SettingsNotice>
			</SettingsPage>
		);
	}
	if (!workspaceId) {
		return (
			<SettingsPage title={t("executables.title")} description={t("executables.description")}>
				<SettingsNotice variant="neutral">{t("executables.loading")}</SettingsNotice>
			</SettingsPage>
		);
	}

	const openCreate = (detection?: FileExecutableDetection) => {
		const extensions = detection ? detectionExtensions(detection) : [];
		const multi = extensions.length > 1;
		const regex = multi
			? `\\.(?:${extensions
					.map((ext) => ext.replace(/^\./, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
					.join("|")})$`
			: "";
		setDraft({
			...EMPTY_DRAFT,
			name: detection ? `${extensions.join("/")} script` : "",
			extension: multi ? "" : (detection?.extension ?? ""),
			regex,
			command: detection?.suggestedCommand ?? "",
		});
		setDialogOpen(true);
	};
	const openEdit = (rule: FileExecutableRule) => {
		setDraft({
			ruleId: rule.id,
			name: rule.name,
			description: rule.description ?? "",
			extension: rule.extension ?? "",
			regex: rule.regex ?? "",
			command: rule.command,
			placement: rule.placement ?? "default",
			enabled: rule.enabled,
		});
		setDialogOpen(true);
	};

	const environment = state?.environment;
	return (
		<SettingsPage
			testId="settings-executables"
			title={t("executables.title")}
			description={t("executables.description")}
		>
			<SettingsRow
				settingId="executables-rules"
				layout="stacked"
				label={t("executables.title")}
				description={
					environment?.sandboxActive
						? t("executables.environment.sandbox")
						: t("executables.environment.host")
				}
			/>

			<section className="flex min-w-0 flex-col gap-12">
				<h3 className="tr-title-compact text-text-default">{t("executables.detect.title")}</h3>
				<DetectionList workspaceId={workspaceId} onAddRule={openCreate} />
			</section>

			<section className="flex min-w-0 flex-col gap-12">
				<div className="flex min-w-0 flex-wrap items-center gap-8">
					<div className="flex min-w-0 flex-1 flex-col gap-2">
						<h3 className="tr-title-compact text-text-default">{t("executables.rules.title")}</h3>
						<p className="tr-text-metadata text-text-muted">{t("executables.rules.description")}</p>
					</div>
					<Button variant="outline" size="m" iconLeft={RiAddLine} onClick={() => openCreate()}>
						{t("executables.rules.add")}
					</Button>
				</div>
				{(state?.rules.length ?? 0) === 0 ? (
					<p className="tr-text-metadata text-text-muted">{t("executables.rules.empty")}</p>
				) : (
					<ul className="flex min-w-0 flex-col gap-8">
						{(state?.rules ?? []).map((rule) => (
							<li
								key={rule.id}
								className="flex min-w-0 flex-wrap items-center gap-8 rounded-md border border-border-default bg-control-bg px-12 py-8"
							>
								<div className="flex min-w-0 flex-1 flex-col gap-2">
									<span className="flex min-w-0 flex-wrap items-center gap-8">
										<span className="tr-text-ui text-text-default">{rule.name}</span>
										<span className="rounded-sm bg-container-content-bg px-6 py-2 tr-text-metadata text-text-muted">
											{matcherLabel(rule)}
										</span>
										<span className="tr-text-metadata text-text-subtle">
											{rule.placement === "host"
												? t("executables.rules.placement.host")
												: rule.placement === "sandbox"
													? t("executables.rules.placement.sandbox")
													: t("executables.rules.placement.default")}
										</span>
										{!rule.enabled ? (
											<span className="tr-text-metadata text-feedback-warning">
												{t("executables.rules.disabled")}
											</span>
										) : null}
									</span>
									<code
										className="truncate tr-code-text-small text-text-muted"
										title={rule.command}
									>
										{rule.command}
									</code>
								</div>
								<IconButton
									variant="ghost"
									size="s"
									icon={RiEditLine}
									label={t("executables.rules.edit")}
									tooltip={t("executables.rules.edit")}
									onClick={() => openEdit(rule)}
								/>
								<IconButton
									variant="ghost"
									size="s"
									icon={RiDeleteBinLine}
									label={t("executables.rules.delete")}
									tooltip={t("executables.rules.delete")}
									onClick={() => void deleteExecutableRule(workspaceId, rule.id)}
								/>
							</li>
						))}
					</ul>
				)}
			</section>

			<section className="flex min-w-0 flex-col gap-12">
				<h3 className="tr-title-compact text-text-default">{t("executables.ai.title")}</h3>
				<AnalysisSection workspaceId={workspaceId} />
			</section>

			<section className="flex min-w-0 flex-col gap-12">
				<div className="flex min-w-0 flex-wrap items-center gap-8">
					<h3 className="min-w-0 flex-1 tr-title-compact text-text-default">
						{t("executables.runs.title")}
					</h3>
					{(state?.runs.length ?? 0) > 0 ? (
						<Button
							variant="ghost"
							size="s"
							iconLeft={RiStopLine}
							onClick={() => void stopExecutableRun(workspaceId, undefined, true)}
						>
							{t("executables.runs.stopAll")}
						</Button>
					) : null}
				</div>
				<RunsSection workspaceId={workspaceId} />
			</section>

			<section className="flex min-w-0 flex-col gap-12">
				<h3 className="tr-title-compact text-text-default">{t("executables.rules.builtin")}</h3>
				<p className="tr-text-metadata text-text-muted">{t("executables.rules.builtinHint")}</p>
				<ul className="flex min-w-0 flex-col gap-6">
					{(state?.builtinRules ?? []).map((rule) => (
						<li
							key={rule.id}
							className="flex min-w-0 flex-wrap items-center gap-8 rounded-sm border border-border-default px-12 py-6"
						>
							<span className="min-w-120 shrink-0 whitespace-nowrap tr-code-text-small text-text-default">
								{matcherLabel(rule)}
							</span>
							<span className="min-w-0 flex-1 truncate tr-text-metadata text-text-muted">
								{rule.name} · {rule.command}
							</span>
							<RiTerminalBoxLine className="size-12 shrink-0 text-text-subtle" aria-hidden />
						</li>
					))}
				</ul>
			</section>

			<RuleEditorDialog
				workspaceId={workspaceId}
				open={dialogOpen}
				draft={draft}
				onClose={() => setDialogOpen(false)}
			/>
		</SettingsPage>
	);
}
