import {
	RiAddLine,
	RiAttachment2,
	RiCheckLine,
	RiCloseCircleLine,
	RiCloseLine,
	RiDeleteBinLine,
	RiDownload2Line,
	RiEdit2Line,
	RiFileCopyLine,
	RiFileTextLine,
	RiHistoryLine,
	RiImageLine,
	RiLoader4Line,
	RiPlayLine,
	RiPlayList2Line,
	RiRefreshLine,
	RiSparkling2Line,
	RiStopLine,
} from "@remixicon/react";
import {
	RUNS_PROTOCOL_VERSION,
	type RunAttachment,
	type RunDefinition,
	type RunDraft,
	type RunEnvironment,
	type RunExecutionRecord,
	type RunGenerationEvent,
	type RunOutputEvent,
	type RunParamsSchema,
	type RunReportConfig,
	type RunReportDepth,
	type RunReportFormat,
	type RunReportMode,
	type RunScope,
	type RunStateEvent,
	type ThinkingLevel,
	WS_CHANNELS,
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
import { ToggleSegment } from "@thinkrail/ui/toggle-segment";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SelectedAcpModel } from "@/acp";
import { Markdown } from "@/chat/Markdown";
import { useModelPreferences } from "@/chat/useModelPreferences";
import { toast, useAppStore } from "../store";
import { errorText, getTransport } from "../transport";
import {
	AiModelConfigControl,
	toAcpModelSelection,
	toSelectedAcpModel,
} from "./AiModelConfigControl";
import { openFileInTab } from "./openTabs";
import { initialParamValues, RunParamsForm, type RunParamValues } from "./RunParamsForm";
import { resourceBytesUrl } from "./resourcePane";
import {
	isExternalRunReportLink,
	resolveRunReportImageSrc,
	resolveRunReportWorkspacePath,
	runReportUrlTransform,
} from "./runReportMedia";

const INPUT_CLASS =
	"h-32 w-full min-w-0 rounded-md border-0 bg-control-bg px-12 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring";

const CODE_AREA_CLASS =
	"min-h-192 w-full min-w-0 resize-y rounded-md border-0 bg-container-terminal-bg px-12 py-8 text-text-default tr-code-text-small placeholder:text-text-subtle focus-visible:focus-ring";

const DEFAULT_SCRIPT = '#!/usr/bin/env bash\nset -euo pipefail\n\necho "Hello from Ejecuciones"\n';
const DEFAULT_ENV = "# KEY=VALUE variables inherited by script.sh and sub-scripts\n";
const DEFAULT_REPORT_CONFIG: RunReportConfig = {
	enabled: false,
	depth: "quick",
	mode: "static",
	format: "inline",
};

function isWideReport(markdown: string): boolean {
	return (
		markdown.length > 1200 ||
		markdown.includes("```mermaid") ||
		/!\[[^\]]*\]\([^)]+\)/.test(markdown) ||
		markdown.split("\n").length > 35 ||
		/\|\s*---/.test(markdown)
	);
}

function downloadMarkdown(filename: string, content: string): void {
	const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}
const MAX_RUN_ATTACHMENTS = 8;
const MAX_RUN_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
		reader.onload = () => {
			const result = typeof reader.result === "string" ? reader.result : "";
			const comma = result.indexOf(",");
			resolve(comma >= 0 ? result.slice(comma + 1) : result);
		};
		reader.readAsDataURL(file);
	});
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseParamsJson(raw: string): { schema: RunParamsSchema | null; error: boolean } {
	const trimmed = raw.trim();
	if (!trimmed) return { schema: null, error: false };
	try {
		const parsed = JSON.parse(trimmed) as unknown;
		if (parsed && typeof parsed === "object" && Array.isArray((parsed as RunParamsSchema).fields)) {
			return { schema: parsed as RunParamsSchema, error: false };
		}
		return { schema: null, error: true };
	} catch {
		return { schema: null, error: true };
	}
}

function formatDuration(ms?: number): string {
	if (ms === undefined) return "";
	if (ms < 1000) return `${ms}ms`;
	return `${(ms / 1000).toFixed(1)}s`;
}

function EnvBadge({ environment }: { environment: RunEnvironment }) {
	const t = useT();
	const isHost = environment === "host";
	return (
		<span
			className={cn(
				"inline-flex shrink-0 items-center gap-4 rounded-full px-8 py-2 tr-text-metadata",
				isHost
					? "bg-feedback-error-subtle text-feedback-error"
					: "bg-feedback-success-subtle text-feedback-success",
			)}
		>
			<span
				aria-hidden
				className={cn("size-6 rounded-full", isHost ? "bg-feedback-error" : "bg-feedback-success")}
			/>
			{isHost ? t("runs.envHost") : t("runs.envSandbox")}
		</span>
	);
}

export function RunsPane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const workspace = useAppStore((state) =>
		Object.values(state.workspaces)
			.flat()
			.find((w) => w.id === workspaceId),
	);
	const projectId = workspace?.projectId ?? "global";
	const supported = protocolVersion !== null && protocolVersion >= RUNS_PROTOCOL_VERSION;
	const models = useAppStore((state) => state.models);
	const acpClients = useAppStore((state) => state.acpClients);
	const modelPrefs = useModelPreferences(models);

	const [runs, setRuns] = useState<RunDefinition[]>([]);
	const [tags, setTags] = useState<string[]>([]);
	const [scopeFilter, setScopeFilter] = useState<"all" | RunScope>("all");
	const [tagFilter, setTagFilter] = useState<string>("all");

	// Manual editor modal
	const [editorOpen, setEditorOpen] = useState(false);
	const [editorTab, setEditorTab] = useState<"script" | "env" | "params" | "preview">("script");
	const [editId, setEditId] = useState<string | undefined>(undefined);
	const [editTitle, setEditTitle] = useState("");
	const [editDescription, setEditDescription] = useState("");
	const [editScope, setEditScope] = useState<RunScope>("project");
	const [editEnvMode, setEditEnvMode] = useState<RunEnvironment>("sandbox");
	const [editTag, setEditTag] = useState("automation");
	const [editScript, setEditScript] = useState(DEFAULT_SCRIPT);
	const [editEnvText, setEditEnvText] = useState(DEFAULT_ENV);
	const [editParamsText, setEditParamsText] = useState("");
	const [editReport, setEditReport] = useState<RunReportConfig>(DEFAULT_REPORT_CONFIG);
	const [saving, setSaving] = useState(false);

	// AI create / refine modal
	const [aiOpen, setAiOpen] = useState(false);
	const [aiTitle, setAiTitle] = useState("");
	const [aiInstruction, setAiInstruction] = useState("");
	const [aiScope, setAiScope] = useState<RunScope>("project");
	const [aiEnvironment, setAiEnvironment] = useState<RunEnvironment>("sandbox");
	const [aiTag, setAiTag] = useState("automation");
	const [aiAcp, setAiAcp] = useState<SelectedAcpModel | null>(null);
	const [aiModel, setAiModel] = useState<string>("");
	const [aiLevel, setAiLevel] = useState<ThinkingLevel>("medium");
	const [aiDraft, setAiDraft] = useState<RunDraft | null>(null);
	const [aiFeedback, setAiFeedback] = useState("");
	const [lastAiFeedback, setLastAiFeedback] = useState<string | undefined>(undefined);
	const [aiAttachments, setAiAttachments] = useState<RunAttachment[]>([]);
	const aiFileInputRef = useRef<HTMLInputElement>(null);
	const [aiElapsedSec, setAiElapsedSec] = useState(0);
	const [aiTab, setAiTab] = useState<"summary" | "script" | "env" | "params" | "preview">(
		"summary",
	);

	useEffect(() => {
		if (aiDraft?.status !== "generating") {
			setAiElapsedSec(0);
			return;
		}
		const startedAt = aiDraft.updatedAt || Date.now();
		setAiElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
		const timer = window.setInterval(() => {
			setAiElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
		}, 1000);
		return () => window.clearInterval(timer);
	}, [aiDraft?.status, aiDraft?.updatedAt]);

	const addAiFiles = async (fileList: FileList | File[]) => {
		const files = Array.from(fileList);
		if (files.length === 0) return;
		const remaining = MAX_RUN_ATTACHMENTS - aiAttachments.length;
		if (remaining <= 0) {
			toast.error(t("runs.aiAttachLimit"));
			return;
		}
		const next: RunAttachment[] = [];
		for (const file of files.slice(0, remaining)) {
			if (file.size > MAX_RUN_ATTACHMENT_BYTES) {
				toast.error(t("runs.aiAttachTooLarge"));
				continue;
			}
			try {
				const data = await readFileAsBase64(file);
				next.push({
					id: crypto.randomUUID(),
					name: file.name || "attachment",
					mimeType: file.type || "application/octet-stream",
					size: file.size,
					data,
				});
			} catch (error) {
				toast.error(errorText(error));
			}
		}
		if (next.length > 0) {
			setAiAttachments((prev) => [...prev, ...next]);
		}
	};

	// Execute modal
	const [execRun, setExecRun] = useState<RunDefinition | null>(null);
	const [execValues, setExecValues] = useState<RunParamValues>({});
	const [execSubScript, setExecSubScript] = useState<string>("");
	const [activeExecution, setActiveExecution] = useState<RunExecutionRecord | null>(null);
	const activeExecutionIdRef = useRef<string | null>(null);
	const [execOutput, setExecOutput] = useState("");
	const outputEndRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		activeExecutionIdRef.current = activeExecution?.executionId ?? null;
	}, [activeExecution]);

	// History modal
	const [historyRun, setHistoryRun] = useState<RunDefinition | null>(null);
	const [historyRecords, setHistoryRecords] = useState<RunExecutionRecord[]>([]);
	const [reportModal, setReportModal] = useState<{
		title: string;
		record: RunExecutionRecord;
	} | null>(null);

	const refresh = useCallback(async () => {
		if (!supported) return;
		try {
			const res = await getTransport().request("runs.list", { projectId });
			setRuns(res.runs);
			setTags(res.tags);
		} catch (error) {
			toast.error(errorText(error));
		}
	}, [projectId, supported]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(() => {
		if (!supported) return;
		const transport = getTransport();
		const unsubOutput = transport.subscribe(WS_CHANNELS.runsOutput, (data) => {
			const event = data as RunOutputEvent;
			if (activeExecutionIdRef.current === event.executionId) {
				setExecOutput((prev) => `${prev}${event.chunk}`);
			}
		});
		const unsubState = transport.subscribe(WS_CHANNELS.runsState, (data) => {
			const event = data as RunStateEvent;
			if (activeExecutionIdRef.current === event.execution.executionId) {
				setActiveExecution(event.execution);
				if (event.execution.state !== "running") {
					setExecOutput(event.execution.output);
				}
			}
			if (event.execution.state !== "running") {
				void refresh();
			}
		});
		const unsubDraft = transport.subscribe(WS_CHANNELS.runsGeneration, (data) => {
			const event = data as RunGenerationEvent;
			setAiDraft((current) =>
				!current || current.draftId === event.draft.draftId ? event.draft : current,
			);
		});
		return () => {
			unsubOutput();
			unsubState();
			unsubDraft();
		};
	}, [refresh, supported]);

	useEffect(() => {
		if (execOutput) {
			outputEndRef.current?.scrollIntoView({ behavior: "smooth" });
		}
	}, [execOutput]);

	const filteredRuns = useMemo(
		() =>
			runs.filter(
				(run) =>
					(scopeFilter === "all" || run.scope === scopeFilter) &&
					(tagFilter === "all" || run.tag === tagFilter),
			),
		[runs, scopeFilter, tagFilter],
	);

	const parsedEditParams = useMemo(() => parseParamsJson(editParamsText), [editParamsText]);
	const [previewValues, setPreviewValues] = useState<RunParamValues>({});

	const openManualCreate = () => {
		setEditId(undefined);
		setEditTitle("");
		setEditDescription("");
		setEditScope("project");
		setEditEnvMode("sandbox");
		setEditTag("automation");
		setEditScript(DEFAULT_SCRIPT);
		setEditEnvText(DEFAULT_ENV);
		setEditParamsText("");
		setEditReport(DEFAULT_REPORT_CONFIG);
		setEditorTab("script");
		setEditorOpen(true);
	};

	const openEdit = (run: RunDefinition) => {
		setEditId(run.id);
		setEditTitle(run.title);
		setEditDescription(run.description);
		setEditScope(run.scope);
		setEditEnvMode(run.environment);
		setEditTag(run.tag);
		setEditScript(run.script);
		setEditEnvText(run.envText);
		setEditParamsText(run.paramsSchema ? JSON.stringify(run.paramsSchema, null, 2) : "");
		setEditReport(run.reportConfig ?? DEFAULT_REPORT_CONFIG);
		setEditorTab("script");
		setEditorOpen(true);
	};

	const saveManual = async () => {
		if (!editTitle.trim() || !editScript.trim() || parsedEditParams.error) return;
		setSaving(true);
		try {
			await getTransport().request("runs.save", {
				...(editId ? { id: editId } : {}),
				title: editTitle.trim(),
				description: editDescription.trim(),
				scope: editScope,
				...(editScope === "project" ? { projectId } : {}),
				environment: editEnvMode,
				tag: editTag.trim() || "automation",
				script: editScript,
				envText: editEnvText,
				paramsSchema: parsedEditParams.schema,
				reportConfig: editReport.enabled ? editReport : null,
			});
			setEditorOpen(false);
			toast.success(t("runs.saved"));
			await refresh();
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setSaving(false);
		}
	};

	const deleteRun = async (run: RunDefinition) => {
		try {
			await getTransport().request("runs.delete", {
				id: run.id,
				scope: run.scope,
				...(run.projectId ? { projectId: run.projectId } : {}),
			});
			toast.success(t("runs.deleted"));
			await refresh();
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	const openExecute = (run: RunDefinition) => {
		setExecRun(run);
		setExecValues(initialParamValues(run.paramsSchema));
		setExecSubScript(run.subScripts[0]?.id ?? "");
		setActiveExecution(null);
		setExecOutput("");
	};

	const runNow = async () => {
		if (!execRun) return;
		setExecOutput("");
		try {
			const record = await getTransport().request("runs.execute", {
				id: execRun.id,
				scope: execRun.scope,
				...(execRun.projectId ? { projectId: execRun.projectId } : {}),
				workspaceId,
				...(execSubScript ? { subScriptId: execSubScript } : {}),
				params: execValues,
			});
			activeExecutionIdRef.current = record.executionId;
			setActiveExecution(record);
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	const stopActive = async () => {
		if (!activeExecution) return;
		try {
			await getTransport().request("runs.stop", { executionId: activeExecution.executionId });
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	const openHistory = async (run: RunDefinition) => {
		setHistoryRun(run);
		try {
			const list = await getTransport().request("runs.history", {
				id: run.id,
				scope: run.scope,
				...(run.projectId ? { projectId: run.projectId } : {}),
			});
			setHistoryRecords(list);
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	const triggerAiGenerate = async (feedback?: string, isRetry = false) => {
		if (!aiTitle.trim() && !aiDraft) return;
		if (!feedback && !aiInstruction.trim() && !isRetry) return;
		const effectiveFeedback = isRetry ? lastAiFeedback : feedback;
		setLastAiFeedback(effectiveFeedback);
		try {
			const acpSelection = toAcpModelSelection(aiAcp);
			const res = await getTransport().request("runs.generate", {
				projectId,
				workspaceId,
				title: aiTitle.trim() || aiDraft?.title || "Run",
				instruction: aiInstruction.trim(),
				environment: aiEnvironment,
				scope: aiScope,
				tag: aiTag.trim() || "automation",
				...(acpSelection
					? { acpSelection }
					: aiModel
						? { model: aiModel, thinking: aiLevel }
						: { thinking: aiLevel }),
				...(aiAttachments.length > 0 ? { attachments: aiAttachments } : {}),
				...(aiDraft ? { draftId: aiDraft.draftId } : {}),
				...(effectiveFeedback ? { feedback: effectiveFeedback } : {}),
			});
			setAiDraft((current) => {
				if (current?.draftId === res.draftId) {
					const { error: _error, rawResponse: _rawResponse, ...rest } = current;
					return { ...rest, status: "generating", activity: t("runs.aiGenerating"), steps: [] };
				}
				return {
					draftId: res.draftId,
					status: "generating",
					title: aiTitle.trim(),
					summary: "",
					scope: aiScope,
					...(aiScope === "project" ? { projectId } : {}),
					environment: aiEnvironment,
					tag: aiTag.trim() || "automation",
					script: "",
					envText: "",
					paramsSchema: null,
					subScripts: [],
					activity: t("runs.aiGenerating"),
					steps: [],
					revision: 1,
					updatedAt: Date.now(),
				};
			});
			if (feedback) setAiFeedback("");
		} catch (error) {
			const message = errorText(error);
			toast.error(message);
			setAiDraft((current) => ({
				draftId: current?.draftId ?? crypto.randomUUID(),
				status: "failed",
				title: current?.title ?? (aiTitle.trim() || "Run"),
				summary: current?.summary ?? "",
				scope: current?.scope ?? aiScope,
				...((current?.scope ?? aiScope) === "project" ? { projectId } : {}),
				environment: current?.environment ?? aiEnvironment,
				tag: current?.tag ?? (aiTag.trim() || "automation"),
				script: current?.script ?? "",
				envText: current?.envText ?? "",
				paramsSchema: current?.paramsSchema ?? null,
				subScripts: current?.subScripts ?? [],
				error: message,
				revision: (current?.revision ?? 0) + 1,
				updatedAt: Date.now(),
			}));
		}
	};

	const saveAiDraft = async () => {
		if (!aiDraft?.script.trim()) return;
		setSaving(true);
		try {
			await getTransport().request("runs.save", {
				title: aiDraft.title,
				description: aiDraft.summary,
				scope: aiDraft.scope,
				...(aiDraft.scope === "project" ? { projectId } : {}),
				environment: aiDraft.environment,
				tag: aiDraft.tag,
				script: aiDraft.script,
				envText: aiDraft.envText,
				paramsSchema: aiDraft.paramsSchema,
				subScripts: aiDraft.subScripts,
				...(aiDraft.reportConfig !== undefined ? { reportConfig: aiDraft.reportConfig } : {}),
			});
			await getTransport().request("runs.draft.discard", { draftId: aiDraft.draftId });
			setAiDraft(null);
			setAiAttachments([]);
			setLastAiFeedback(undefined);
			setAiOpen(false);
			toast.success(t("runs.saved"));
			await refresh();
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setSaving(false);
		}
	};

	const selectedModelObj = models.find((m) => `${m.provider}/${m.id}` === aiModel) ?? null;
	const selectedReportModelObj =
		models.find((m) => `${m.provider}/${m.id}` === editReport.model) ?? null;
	const editReportAcp = useMemo(
		() => toSelectedAcpModel(editReport.acpSelection, acpClients),
		[editReport.acpSelection, acpClients],
	);

	if (!supported) {
		return (
			<div className="flex h-full items-center justify-center p-16 text-text-muted tr-text-ui">
				{t("runs.hostTooOld")}
			</div>
		);
	}

	return (
		<div
			data-testid="runs-pane"
			className="flex h-full min-h-0 min-w-0 flex-col bg-container-content-bg"
		>
			<div className="flex shrink-0 flex-col gap-6 border-border-muted border-b bg-container-content-bg px-12 py-8">
				<div className="flex min-w-0 flex-wrap items-center justify-between gap-6">
					<div className="flex items-center gap-2">
						<ToggleSegment
							testid="runs-scope-all"
							label={t("runs.scopeAll")}
							active={scopeFilter === "all"}
							onClick={() => setScopeFilter("all")}
						/>
						<ToggleSegment
							testid="runs-scope-project"
							label={t("runs.scopeProject")}
							active={scopeFilter === "project"}
							onClick={() => setScopeFilter("project")}
						/>
						<ToggleSegment
							testid="runs-scope-global"
							label={t("runs.scopeGlobal")}
							active={scopeFilter === "global"}
							onClick={() => setScopeFilter("global")}
						/>
					</div>
					<div className="flex shrink-0 items-center gap-4">
						<Button
							type="button"
							variant="ghost"
							size="s"
							iconLeft={RiAddLine}
							onClick={openManualCreate}
							data-testid="runs-new-manual"
						>
							{t("runs.newManual")}
						</Button>
						<Button
							type="button"
							variant="primary"
							size="s"
							iconLeft={RiSparkling2Line}
							onClick={() => {
								setAiOpen(true);
								if (!aiDraft) {
									setAiTitle("");
									setAiInstruction("");
									setAiScope("project");
									setAiEnvironment("sandbox");
									setAiTag("automation");
									setAiAttachments([]);
									setLastAiFeedback(undefined);
								}
							}}
							data-testid="runs-new-ai"
						>
							{t("runs.newWithAi")}
						</Button>
					</div>
				</div>
				{tags.length > 0 ? (
					<div className="flex min-w-0 flex-wrap items-center gap-4">
						{tags.map((tag) => {
							const active = tagFilter === tag;
							return (
								<button
									key={tag}
									type="button"
									aria-pressed={active}
									onClick={() => setTagFilter(active ? "all" : tag)}
									className={cn(
										"rounded-full border-0 px-8 py-2 tr-code-text-small transition-colors",
										active
											? "bg-control-bg-selected text-text-default"
											: "bg-transparent text-text-subtle hover:bg-control-bg hover:text-text-default",
									)}
								>
									{`#${tag}`}
								</button>
							);
						})}
					</div>
				) : null}
			</div>

			{aiDraft && !aiOpen ? (
				<button
					type="button"
					onClick={() => setAiOpen(true)}
					className="flex shrink-0 items-center justify-between gap-8 border-border-muted border-b bg-container-elevated-bg px-12 py-6 text-left tr-text-metadata text-text-default hover:bg-control-bg-hovered"
				>
					<span className="inline-flex items-center gap-6">
						{aiDraft.status === "generating" ? (
							<RiLoader4Line className="size-14 animate-spin text-feedback-info" />
						) : aiDraft.status === "ready" ? (
							<RiCheckLine className="size-14 text-feedback-success" />
						) : (
							<RiCloseCircleLine className="size-14 text-feedback-error" />
						)}
						{aiDraft.title}
					</span>
					<span className="text-text-subtle">{aiDraft.status}</span>
				</button>
			) : null}

			<div className="min-h-0 flex-1 overflow-auto p-12">
				{filteredRuns.length === 0 ? (
					<div className="flex h-full flex-col items-center justify-center gap-8 p-16 text-center">
						<div className="flex size-40 items-center justify-center rounded-full bg-container-elevated-bg text-text-muted">
							<RiPlayList2Line className="size-20" aria-hidden />
						</div>
						<p className="max-w-md text-text-muted tr-text-ui">{t("runs.empty")}</p>
					</div>
				) : (
					<ul className="flex flex-col gap-8">
						{filteredRuns.map((run) => {
							const isHost = run.environment === "host";
							const metaParts = [
								run.scope === "global" ? t("runs.scopeGlobal") : t("runs.scopeProject"),
								`#${run.tag}`,
								...(run.paramsSchema?.fields.length ? [t("runs.hasForm")] : []),
							];
							return (
								<li
									key={`${run.scope}:${run.id}`}
									data-testid="run-card"
									className="group flex flex-col gap-8 rounded-md bg-container-elevated-bg p-12 transition-colors hover:bg-control-bg"
								>
									<div className="flex min-w-0 items-center gap-8">
										<span
											aria-hidden
											title={isHost ? t("runs.envHost") : t("runs.envSandbox")}
											className={cn(
												"size-6 shrink-0 rounded-full",
												isHost ? "bg-feedback-error" : "bg-feedback-success",
											)}
										/>
										<span className="min-w-0 flex-1 truncate tr-title-compact text-text-default">
											{run.title}
										</span>
										<div className="flex shrink-0 items-center gap-2">
											<IconButton
												size="s"
												variant="ghost"
												icon={RiHistoryLine}
												label={t("runs.history")}
												tooltip={t("runs.history")}
												onClick={() => void openHistory(run)}
											/>
											<IconButton
												size="s"
												variant="ghost"
												icon={RiEdit2Line}
												label={t("runs.edit")}
												tooltip={t("runs.edit")}
												onClick={() => openEdit(run)}
											/>
											<IconButton
												size="s"
												variant="ghost"
												icon={RiDeleteBinLine}
												label={t("runs.delete")}
												tooltip={t("runs.delete")}
												onClick={() => void deleteRun(run)}
											/>
										</div>
									</div>
									{run.description ? (
										<p className="w-full break-words text-text-muted tr-text-metadata">
											{run.description}
										</p>
									) : null}
									<div className="flex min-w-0 flex-wrap items-center justify-between gap-8 pt-2">
										<div className="flex min-w-0 flex-wrap items-center gap-6 tr-text-metadata">
											<span
												className={cn(
													"shrink-0",
													isHost ? "text-feedback-error" : "text-feedback-success",
												)}
											>
												{isHost ? t("runs.envHost") : t("runs.envSandbox")}
											</span>
											<span className="truncate text-text-subtle">{metaParts.join(" · ")}</span>
											{run.lastRun ? (
												<span
													className={cn(
														"shrink-0 tabular-nums",
														run.lastRun.state === "succeeded"
															? "text-feedback-success"
															: run.lastRun.state === "failed"
																? "text-feedback-error"
																: "text-feedback-info",
													)}
												>
													{`${run.lastRun.state}${run.lastRun.durationMs !== undefined ? ` · ${formatDuration(run.lastRun.durationMs)}` : ""}`}
												</span>
											) : null}
										</div>
										<Button
											type="button"
											variant="primary"
											size="s"
											iconLeft={RiPlayLine}
											onClick={() => openExecute(run)}
											data-testid={`run-execute-${run.id}`}
										>
											{t("runs.execute")}
										</Button>
									</div>
								</li>
							);
						})}
					</ul>
				)}
			</div>

			{/* Manual Editor Dialog */}
			<Dialog open={editorOpen} onOpenChange={setEditorOpen}>
				<DialogContent className="max-h-[90dvh] max-w-[44rem] overflow-y-auto">
					<DialogHeader>
						<DialogTitle>{editId ? t("runs.edit") : t("runs.newManual")}</DialogTitle>
					</DialogHeader>
					<div className="flex min-w-0 flex-col gap-12">
						<div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
							<label className="flex flex-col gap-4">
								<span className="text-text-muted tr-text-metadata">{t("runs.fieldTitle")}</span>
								<input
									value={editTitle}
									onChange={(e) => setEditTitle(e.currentTarget.value)}
									className={INPUT_CLASS}
								/>
							</label>
							<label className="flex flex-col gap-4">
								<span className="text-text-muted tr-text-metadata">{t("runs.tagLabel")}</span>
								<input
									value={editTag}
									list="runs-tags-datalist"
									placeholder={t("runs.tagPlaceholder")}
									onChange={(e) => setEditTag(e.currentTarget.value)}
									className={INPUT_CLASS}
								/>
								<datalist id="runs-tags-datalist">
									{tags.map((tag) => (
										<option key={tag} value={tag} />
									))}
								</datalist>
							</label>
						</div>
						<label className="flex flex-col gap-4">
							<span className="text-text-muted tr-text-metadata">{t("runs.fieldDescription")}</span>
							<input
								value={editDescription}
								onChange={(e) => setEditDescription(e.currentTarget.value)}
								className={INPUT_CLASS}
							/>
						</label>
						<div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
							<label className="flex flex-col gap-4">
								<span className="text-text-muted tr-text-metadata">
									{t("runs.fieldEnvironment")}
								</span>
								<select
									value={editEnvMode}
									onChange={(e) => setEditEnvMode(e.currentTarget.value as RunEnvironment)}
									className={cn(INPUT_CLASS, "cursor-pointer")}
								>
									<option value="sandbox">{t("runs.envSandbox")}</option>
									<option value="host">{t("runs.envHost")}</option>
								</select>
							</label>
							<label className="flex flex-col gap-4">
								<span className="text-text-muted tr-text-metadata">{t("runs.fieldScope")}</span>
								<select
									value={editScope}
									onChange={(e) => setEditScope(e.currentTarget.value as RunScope)}
									className={cn(INPUT_CLASS, "cursor-pointer")}
								>
									<option value="project">{t("runs.scopeProject")}</option>
									<option value="global">{t("runs.scopeGlobal")}</option>
								</select>
							</label>
						</div>

						<div className="flex flex-wrap gap-4 border-border-muted border-b pb-6">
							<ToggleSegment
								testid="runs-edit-tab-script"
								label={t("runs.tabScript")}
								active={editorTab === "script"}
								onClick={() => setEditorTab("script")}
							/>
							<ToggleSegment
								testid="runs-edit-tab-env"
								label={t("runs.tabEnv")}
								active={editorTab === "env"}
								onClick={() => setEditorTab("env")}
							/>
							<ToggleSegment
								testid="runs-edit-tab-params"
								label={t("runs.tabParams")}
								active={editorTab === "params"}
								onClick={() => setEditorTab("params")}
							/>
							<ToggleSegment
								testid="runs-edit-tab-preview"
								label={t("runs.tabPreview")}
								active={editorTab === "preview"}
								onClick={() => {
									setPreviewValues(initialParamValues(parsedEditParams.schema));
									setEditorTab("preview");
								}}
							/>
						</div>

						{editorTab === "script" ? (
							<textarea
								value={editScript}
								onChange={(e) => setEditScript(e.currentTarget.value)}
								rows={10}
								className={CODE_AREA_CLASS}
							/>
						) : editorTab === "env" ? (
							<div className="flex flex-col gap-6">
								<p className="text-text-subtle tr-text-metadata">{t("runs.envManualNote")}</p>
								<textarea
									value={editEnvText}
									onChange={(e) => setEditEnvText(e.currentTarget.value)}
									rows={8}
									className={CODE_AREA_CLASS}
								/>
							</div>
						) : editorTab === "params" ? (
							<div className="flex flex-col gap-6">
								<textarea
									value={editParamsText}
									onChange={(e) => setEditParamsText(e.currentTarget.value)}
									rows={10}
									placeholder='{"title":"Params","fields":[{"key":"ENV","title":"Environment","type":"select","defaultValue":null,"options":[{"label":"Staging","value":"staging"}]}]}'
									className={CODE_AREA_CLASS}
								/>
								{parsedEditParams.error ? (
									<p className="text-feedback-error tr-text-metadata">
										{t("runs.paramsInvalidJson")}
									</p>
								) : null}
							</div>
						) : parsedEditParams.schema ? (
							<RunParamsForm
								schema={parsedEditParams.schema}
								values={previewValues}
								onChange={setPreviewValues}
							/>
						) : (
							<p className="text-text-muted tr-text-metadata">{t("runs.paramsInvalidJson")}</p>
						)}

						<div className="flex flex-col gap-8 rounded-md bg-control-bg p-12">
							<label className="inline-flex cursor-pointer items-center gap-8 text-text-default tr-text-ui">
								<input
									type="checkbox"
									checked={editReport.enabled}
									onChange={(e) => {
										const enabled = e.currentTarget.checked;
										setEditReport((prev) => ({ ...prev, enabled }));
									}}
									className="size-16 rounded-xs accent-primary"
								/>
								<span>{t("runs.reportEnable")}</span>
							</label>
							{editReport.enabled ? (
								<div className="flex flex-col gap-8">
									<div className="grid grid-cols-1 gap-8 sm:grid-cols-3">
										<label className="flex flex-col gap-4">
											<span className="text-text-muted tr-text-metadata">
												{t("runs.reportDepth")}
											</span>
											<select
												value={editReport.depth}
												onChange={(e) => {
													const depth = e.currentTarget.value as RunReportDepth;
													setEditReport((prev) => ({ ...prev, depth }));
												}}
												className={cn(INPUT_CLASS, "cursor-pointer bg-container-elevated-bg")}
											>
												<option value="quick">{t("runs.reportQuick")}</option>
												<option value="advanced">{t("runs.reportAdvanced")}</option>
											</select>
										</label>
										<label className="flex flex-col gap-4">
											<span className="text-text-muted tr-text-metadata">
												{t("runs.reportMode")}
											</span>
											<select
												value={editReport.mode}
												onChange={(e) => {
													const mode = e.currentTarget.value as RunReportMode;
													setEditReport((prev) => ({ ...prev, mode }));
												}}
												className={cn(INPUT_CLASS, "cursor-pointer bg-container-elevated-bg")}
											>
												<option value="static">{t("runs.reportModeStatic")}</option>
												<option value="ai">{t("runs.reportModeAi")}</option>
											</select>
										</label>
										<label className="flex flex-col gap-4">
											<span className="text-text-muted tr-text-metadata">
												{t("runs.reportFormat")}
											</span>
											<select
												value={editReport.format}
												onChange={(e) => {
													const format = e.currentTarget.value as RunReportFormat;
													setEditReport((prev) => ({ ...prev, format }));
												}}
												className={cn(INPUT_CLASS, "cursor-pointer bg-container-elevated-bg")}
											>
												<option value="inline">{t("runs.reportFormatInline")}</option>
												<option value="file">{t("runs.reportFormatFile")}</option>
											</select>
										</label>
									</div>
									{editReport.mode === "static" ? (
										<label className="flex flex-col gap-4">
											<span className="text-text-muted tr-text-metadata">
												{t("runs.reportSourceFile")}
											</span>
											<input
												value={editReport.sourceFile ?? ""}
												placeholder="reports/summary.md"
												onChange={(e) => {
													const sourceFile = e.currentTarget.value;
													setEditReport((prev) => ({ ...prev, sourceFile }));
												}}
												className={cn(INPUT_CLASS, "bg-container-elevated-bg")}
											/>
										</label>
									) : (
										<div className="flex flex-col gap-8">
											<label className="flex flex-col gap-4">
												<span className="text-text-muted tr-text-metadata">
													{t("runs.reportAiPrompt")}
												</span>
												<textarea
													value={editReport.aiPrompt ?? ""}
													placeholder={t("runs.reportAiPromptPlaceholder")}
													rows={2}
													onChange={(e) => {
														const aiPrompt = e.currentTarget.value;
														setEditReport((prev) => ({ ...prev, aiPrompt }));
													}}
													className="w-full min-w-0 resize-y rounded-md border-0 bg-container-elevated-bg px-12 py-8 text-text-default tr-text-ui placeholder:text-text-subtle focus-visible:focus-ring"
												/>
											</label>
											<div className="flex flex-col gap-4">
												<span className="text-text-muted tr-text-metadata">
													{t("runs.fieldModel")}
												</span>
												<AiModelConfigControl
													models={models}
													currentModel={selectedReportModelObj}
													level={(editReport.thinking as ThinkingLevel | undefined) ?? "medium"}
													refreshing={false}
													onRefresh={() => {}}
													preferences={modelPrefs}
													selectedAcp={editReportAcp}
													onSelectNormal={(sel) => {
														const model = `${sel.model.provider}/${sel.model.id}`;
														setEditReport((prev) => {
															const { acpSelection: _acp, ...rest } = prev;
															return {
																...rest,
																model,
																...(sel.level ? { thinking: sel.level } : {}),
															};
														});
													}}
													onSelectNormalLevel={(thinking) =>
														setEditReport((prev) => ({ ...prev, thinking }))
													}
													onSelectAcp={(sel) => {
														const nextAcp = toAcpModelSelection(sel);
														setEditReport((prev) => {
															const { model: _model, acpSelection: _acp, ...rest } = prev;
															return {
																...rest,
																...(nextAcp ? { acpSelection: nextAcp } : {}),
															};
														});
													}}
													projectId={projectId}
													workspaceId={workspaceId}
													testId="runs-report-model-selector"
													acpTriggerTestId="runs-report-acp-picker-trigger"
													acpClearTestId="runs-report-acp-clear"
												/>
											</div>
										</div>
									)}
								</div>
							) : null}
						</div>
					</div>
					<DialogFooter>
						<Button variant="ghost" onClick={() => setEditorOpen(false)}>
							{t("runs.cancel")}
						</Button>
						<Button
							variant="primary"
							loading={saving}
							disabled={saving || !editTitle.trim() || !editScript.trim() || parsedEditParams.error}
							onClick={() => void saveManual()}
						>
							{t("runs.save")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* AI Create & Refine Dialog */}
			<Dialog open={aiOpen} onOpenChange={setAiOpen}>
				<DialogContent
					className="max-h-[90dvh] max-w-[46rem] overflow-y-auto"
					onDragOver={(e) => {
						if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
					}}
					onDrop={(e) => {
						if (e.dataTransfer?.files?.length) {
							e.preventDefault();
							void addAiFiles(e.dataTransfer.files);
						}
					}}
				>
					<input
						ref={aiFileInputRef}
						type="file"
						multiple
						className="hidden"
						onChange={(e) => {
							if (e.currentTarget.files?.length) {
								void addAiFiles(e.currentTarget.files);
							}
							e.currentTarget.value = "";
						}}
					/>
					<DialogHeader>
						<DialogTitle>{t("runs.newWithAi")}</DialogTitle>
					</DialogHeader>
					<div className="flex min-w-0 flex-col gap-12">
						{!aiDraft ? (
							<>
								<div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
									<label className="flex flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">{t("runs.fieldTitle")}</span>
										<input
											value={aiTitle}
											onChange={(e) => setAiTitle(e.currentTarget.value)}
											className={INPUT_CLASS}
										/>
									</label>
									<label className="flex flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">{t("runs.tagLabel")}</span>
										<input
											value={aiTag}
											list="runs-tags-datalist"
											placeholder={t("runs.tagPlaceholder")}
											onChange={(e) => setAiTag(e.currentTarget.value)}
											className={INPUT_CLASS}
										/>
									</label>
								</div>
								<label className="flex flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">
										{t("runs.fieldInstruction")}
									</span>
									<textarea
										value={aiInstruction}
										onChange={(e) => setAiInstruction(e.currentTarget.value)}
										onPaste={(e) => {
											if (e.clipboardData?.files?.length) {
												void addAiFiles(e.clipboardData.files);
											}
										}}
										placeholder={t("runs.fieldInstructionPlaceholder")}
										rows={4}
										className="w-full min-w-0 resize-y rounded-md border-0 bg-control-bg px-12 py-8 text-text-default tr-text-ui placeholder:text-text-subtle transition-colors hover:bg-control-bg-hovered focus-visible:bg-control-bg-hovered focus-visible:focus-ring"
									/>
								</label>
								<div className="flex flex-col gap-6">
									<div className="flex flex-wrap items-center gap-6">
										<Button
											type="button"
											variant="ghost"
											size="s"
											iconLeft={RiAttachment2}
											onClick={() => aiFileInputRef.current?.click()}
											data-testid="runs-ai-attach"
										>
											{t("runs.aiAttach")}
										</Button>
										<span className="text-text-subtle tr-text-metadata">
											{t("runs.aiAttachHint")}
										</span>
									</div>
									{aiAttachments.length > 0 ? (
										<ul className="flex flex-wrap gap-6">
											{aiAttachments.map((att) => (
												<li
													key={att.id}
													className="inline-flex max-w-full items-center gap-6 rounded-md bg-control-bg px-8 py-4 tr-text-metadata text-text-default"
												>
													{att.mimeType.startsWith("image/") ? (
														<RiImageLine className="size-14 shrink-0 text-text-muted" aria-hidden />
													) : (
														<RiFileTextLine
															className="size-14 shrink-0 text-text-muted"
															aria-hidden
														/>
													)}
													<span className="truncate">{att.name}</span>
													<span className="shrink-0 text-text-subtle">{formatBytes(att.size)}</span>
													<button
														type="button"
														aria-label={t("runs.aiRemoveAttachment")}
														onClick={() =>
															setAiAttachments((prev) => prev.filter((item) => item.id !== att.id))
														}
														className="rounded-sm border-0 bg-transparent p-2 text-text-subtle hover:text-text-default"
													>
														<RiCloseLine className="size-12" aria-hidden />
													</button>
												</li>
											))}
										</ul>
									) : null}
								</div>
								<div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
									<label className="flex flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">
											{t("runs.fieldEnvironment")}
										</span>
										<select
											value={aiEnvironment}
											onChange={(e) => setAiEnvironment(e.currentTarget.value as RunEnvironment)}
											className={cn(INPUT_CLASS, "cursor-pointer")}
										>
											<option value="sandbox">{t("runs.envSandbox")}</option>
											<option value="host">{t("runs.envHost")}</option>
										</select>
									</label>
									<label className="flex flex-col gap-4">
										<span className="text-text-muted tr-text-metadata">{t("runs.fieldScope")}</span>
										<select
											value={aiScope}
											onChange={(e) => setAiScope(e.currentTarget.value as RunScope)}
											className={cn(INPUT_CLASS, "cursor-pointer")}
										>
											<option value="project">{t("runs.scopeProject")}</option>
											<option value="global">{t("runs.scopeGlobal")}</option>
										</select>
									</label>
								</div>
								<div className="flex flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">{t("runs.fieldModel")}</span>
									<AiModelConfigControl
										models={models}
										currentModel={selectedModelObj}
										level={aiLevel}
										refreshing={false}
										onRefresh={() => {}}
										preferences={modelPrefs}
										selectedAcp={aiAcp}
										onSelectNormal={(sel) => {
											setAiAcp(null);
											setAiModel(`${sel.model.provider}/${sel.model.id}`);
											if (sel.level) setAiLevel(sel.level);
										}}
										onSelectNormalLevel={setAiLevel}
										onSelectAcp={setAiAcp}
										projectId={projectId}
										workspaceId={workspaceId}
									/>
								</div>
							</>
						) : (
							<div className="flex flex-col gap-12">
								<div className="flex flex-wrap items-center gap-6">
									<span className="tr-title-compact text-text-default">{aiDraft.title}</span>
									<EnvBadge environment={aiDraft.environment} />
									<span className="rounded-full bg-control-bg px-8 py-2 tr-code-text-small text-text-muted">
										{aiDraft.tag}
									</span>
									{aiDraft.status === "generating" ? (
										<span className="inline-flex items-center gap-4 tabular-nums text-feedback-info tr-text-metadata">
											<RiLoader4Line className="size-12 animate-spin" />
											{`${aiDraft.activity || t("runs.aiGenerating")} (${aiElapsedSec}s)`}
										</span>
									) : null}
								</div>
								{aiDraft.status === "generating" ||
								(aiDraft.steps && aiDraft.steps.length > 0 && aiDraft.status === "failed") ? (
									<div className="flex flex-col gap-4 rounded-md bg-control-bg p-8">
										<span className="tr-text-eyebrow text-text-muted">
											{t("runs.aiActivityTitle")}
										</span>
										{aiDraft.steps && aiDraft.steps.length > 0 ? (
											<ul className="max-h-96 overflow-auto tr-code-text-small text-text-muted">
												{aiDraft.steps.map((step, index) => (
													<li key={`${index}-${step}`} className="truncate">
														{step}
													</li>
												))}
											</ul>
										) : (
											<p className="tr-text-metadata text-text-subtle">{t("runs.aiGenerating")}</p>
										)}
									</div>
								) : null}
								{aiDraft.error ? (
									<div className="flex flex-col gap-6 rounded-md bg-feedback-error-subtle p-12">
										<div className="flex items-center justify-between gap-6">
											<span className="tr-title-compact text-feedback-error">
												{t("runs.aiFailed")}
											</span>
											<IconButton
												size="s"
												variant="ghost"
												icon={RiFileCopyLine}
												label={t("common.copy")}
												tooltip={t("common.copy")}
												onClick={() =>
													void navigator.clipboard.writeText(
														aiDraft.rawResponse
															? `${aiDraft.error}\n\n---\n${aiDraft.rawResponse}`
															: (aiDraft.error ?? ""),
													)
												}
											/>
										</div>
										<pre className="max-h-144 overflow-auto whitespace-pre-wrap break-words tr-code-text-small text-feedback-error">
											{aiDraft.error}
										</pre>
										{aiDraft.rawResponse ? (
											<details>
												<summary className="cursor-pointer tr-text-metadata text-text-muted">
													{t("runs.aiRawResponse")}
												</summary>
												<pre className="mt-6 max-h-192 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-container-terminal-bg p-8 tr-code-text-small text-text-default">
													{aiDraft.rawResponse}
												</pre>
											</details>
										) : null}
									</div>
								) : null}
								<div className="flex flex-wrap gap-4 border-border-muted border-b pb-6">
									<ToggleSegment
										testid="runs-ai-tab-summary"
										label={t("runs.aiSummary")}
										active={aiTab === "summary"}
										onClick={() => setAiTab("summary")}
									/>
									<ToggleSegment
										testid="runs-ai-tab-script"
										label={t("runs.tabScript")}
										active={aiTab === "script"}
										onClick={() => setAiTab("script")}
									/>
									<ToggleSegment
										testid="runs-ai-tab-env"
										label={t("runs.tabEnv")}
										active={aiTab === "env"}
										onClick={() => setAiTab("env")}
									/>
									<ToggleSegment
										testid="runs-ai-tab-params"
										label={t("runs.tabParams")}
										active={aiTab === "params"}
										onClick={() => setAiTab("params")}
									/>
									<ToggleSegment
										testid="runs-ai-tab-preview"
										label={t("runs.tabPreview")}
										active={aiTab === "preview"}
										onClick={() => {
											setPreviewValues(initialParamValues(aiDraft.paramsSchema));
											setAiTab("preview");
										}}
									/>
								</div>
								{aiTab === "summary" ? (
									<p className="rounded-md bg-container-elevated-bg p-12 text-text-default tr-text-ui">
										{aiDraft.summary || t("runs.aiGenerating")}
									</p>
								) : aiTab === "script" ? (
									<pre className="max-h-240 overflow-auto rounded-md bg-container-terminal-bg p-12 tr-code-text-small text-text-default">
										{aiDraft.script}
									</pre>
								) : aiTab === "env" ? (
									<pre className="max-h-240 overflow-auto rounded-md bg-container-terminal-bg p-12 tr-code-text-small text-text-default">
										{aiDraft.envText}
									</pre>
								) : aiTab === "params" ? (
									<pre className="max-h-240 overflow-auto rounded-md bg-container-terminal-bg p-12 tr-code-text-small text-text-default">
										{aiDraft.paramsSchema ? JSON.stringify(aiDraft.paramsSchema, null, 2) : "null"}
									</pre>
								) : aiDraft.paramsSchema ? (
									<RunParamsForm
										schema={aiDraft.paramsSchema}
										values={previewValues}
										onChange={setPreviewValues}
									/>
								) : null}

								<div className="flex flex-col gap-6">
									{aiAttachments.length > 0 ? (
										<ul className="flex flex-wrap gap-6">
											{aiAttachments.map((att) => (
												<li
													key={att.id}
													className="inline-flex max-w-full items-center gap-6 rounded-md bg-control-bg px-8 py-4 tr-text-metadata text-text-default"
												>
													{att.mimeType.startsWith("image/") ? (
														<RiImageLine className="size-14 shrink-0 text-text-muted" aria-hidden />
													) : (
														<RiFileTextLine
															className="size-14 shrink-0 text-text-muted"
															aria-hidden
														/>
													)}
													<span className="truncate">{att.name}</span>
													<button
														type="button"
														aria-label={t("runs.aiRemoveAttachment")}
														onClick={() =>
															setAiAttachments((prev) => prev.filter((item) => item.id !== att.id))
														}
														className="rounded-sm border-0 bg-transparent p-2 text-text-subtle hover:text-text-default"
													>
														<RiCloseLine className="size-12" aria-hidden />
													</button>
												</li>
											))}
										</ul>
									) : null}
									<div className="flex items-center gap-6">
										<IconButton
											size="s"
											variant="ghost"
											icon={RiAttachment2}
											label={t("runs.aiAttach")}
											tooltip={t("runs.aiAttach")}
											disabled={aiDraft.status === "generating"}
											onClick={() => aiFileInputRef.current?.click()}
										/>
										<input
											value={aiFeedback}
											onChange={(e) => setAiFeedback(e.currentTarget.value)}
											onPaste={(e) => {
												if (e.clipboardData?.files?.length) {
													void addAiFiles(e.clipboardData.files);
												}
											}}
											placeholder={t("runs.aiRefinePlaceholder")}
											disabled={aiDraft.status === "generating"}
											className={INPUT_CLASS}
										/>
										<Button
											variant="ghost"
											iconLeft={RiSparkling2Line}
											disabled={aiDraft.status === "generating" || !aiFeedback.trim()}
											onClick={() => void triggerAiGenerate(aiFeedback.trim())}
										>
											{t("runs.aiRefine")}
										</Button>
									</div>
								</div>
							</div>
						)}
					</div>
					<DialogFooter>
						{aiDraft ? (
							<>
								<Button
									variant="ghost"
									onClick={() => {
										void getTransport()
											.request("runs.draft.discard", { draftId: aiDraft.draftId })
											.catch(() => {});
										setAiDraft(null);
									}}
								>
									{aiDraft.status === "failed" ? t("runs.aiEditPrompt") : t("runs.cancel")}
								</Button>
								{aiDraft.status === "failed" ? (
									<Button
										variant="primary"
										iconLeft={RiRefreshLine}
										onClick={() => void triggerAiGenerate(undefined, true)}
										data-testid="runs-ai-retry"
									>
										{t("runs.aiRetry")}
									</Button>
								) : null}
							</>
						) : (
							<Button variant="ghost" onClick={() => setAiOpen(false)}>
								{t("runs.cancel")}
							</Button>
						)}
						{!aiDraft ? (
							<Button
								variant="primary"
								iconLeft={RiSparkling2Line}
								disabled={!aiTitle.trim() || !aiInstruction.trim()}
								onClick={() => void triggerAiGenerate()}
							>
								{t("runs.aiGenerate")}
							</Button>
						) : aiDraft.status !== "failed" ? (
							<Button
								variant="primary"
								loading={saving}
								disabled={saving || aiDraft.status !== "ready" || !aiDraft.script.trim()}
								onClick={() => void saveAiDraft()}
							>
								{t("runs.save")}
							</Button>
						) : null}
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Execute Dialog */}
			<Dialog open={Boolean(execRun)} onOpenChange={(open) => !open && setExecRun(null)}>
				<DialogContent className="max-h-[90dvh] max-w-[44rem] overflow-y-auto">
					<DialogHeader>
						<DialogTitle className="flex items-center gap-8">
							<span>{execRun?.title}</span>
							{execRun ? <EnvBadge environment={execRun.environment} /> : null}
						</DialogTitle>
					</DialogHeader>
					{execRun ? (
						<div className="flex min-w-0 flex-col gap-12">
							{execRun.environment === "host" ? (
								<p className="rounded-md bg-feedback-error-subtle px-12 py-8 text-feedback-error tr-text-metadata">
									{t("runs.envHostWarning")}
								</p>
							) : null}
							{execRun.subScripts.length > 0 ? (
								<label className="flex flex-col gap-4">
									<span className="text-text-muted tr-text-metadata">
										{t("runs.subScriptLabel")}
									</span>
									<select
										value={execSubScript}
										onChange={(e) => setExecSubScript(e.currentTarget.value)}
										className={cn(INPUT_CLASS, "cursor-pointer")}
									>
										<option value="">{execRun.title}</option>
										{execRun.subScripts.map((sub) => (
											<option key={sub.id} value={sub.id}>
												{sub.title}
											</option>
										))}
									</select>
								</label>
							) : null}
							{execRun.paramsSchema ? (
								<RunParamsForm
									schema={execRun.paramsSchema}
									values={execValues}
									disabled={activeExecution?.state === "running"}
									onChange={setExecValues}
								/>
							) : null}
							{activeExecution || execOutput ? (
								<div className="flex flex-col gap-6">
									<div className="flex items-center justify-between gap-8">
										<span className="tr-text-eyebrow text-text-muted">{t("runs.outputTitle")}</span>
										<div className="flex items-center gap-4">
											{activeExecution ? (
												<span className="tabular-nums text-text-subtle tr-text-metadata">
													{`${activeExecution.state}${activeExecution.exitCode !== undefined && activeExecution.exitCode !== null ? ` · exit ${activeExecution.exitCode}` : ""}${activeExecution.durationMs !== undefined ? ` · ${formatDuration(activeExecution.durationMs)}` : ""}`}
												</span>
											) : null}
											<IconButton
												size="s"
												variant="ghost"
												icon={RiFileCopyLine}
												label={t("common.copy")}
												tooltip={t("common.copy")}
												onClick={() => void navigator.clipboard.writeText(execOutput)}
											/>
										</div>
									</div>
									<pre className="max-h-240 min-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md bg-container-terminal-bg p-12 tr-code-text-small text-text-default">
										{execOutput || "…"}
										<div ref={outputEndRef} />
									</pre>
									{activeExecution?.reportStatus === "generating" ? (
										<span className="inline-flex items-center gap-4 tr-text-metadata text-feedback-info">
											<RiLoader4Line className="size-12 animate-spin" />
											{t("runs.reportGenerating")}
										</span>
									) : activeExecution?.reportStatus === "failed" ? (
										<p className="rounded-sm bg-feedback-error-subtle px-8 py-6 tr-text-metadata text-feedback-error">
											{`${t("runs.reportFailed")}: ${activeExecution.reportError ?? ""}`}
										</p>
									) : activeExecution?.reportMarkdown ? (
										<Button
											type="button"
											variant="ghost"
											size="s"
											iconLeft={RiFileTextLine}
											className="self-start"
											onClick={() =>
												setReportModal({ title: execRun.title, record: activeExecution })
											}
										>
											{t("runs.reportView")}
										</Button>
									) : null}
								</div>
							) : null}
						</div>
					) : null}
					<DialogFooter>
						{activeExecution?.state === "running" ? (
							<Button variant="ghost" iconLeft={RiStopLine} onClick={() => void stopActive()}>
								{t("runs.stop")}
							</Button>
						) : (
							<Button variant="ghost" onClick={() => setExecRun(null)}>
								{t("runs.cancel")}
							</Button>
						)}
						<Button
							variant="primary"
							iconLeft={RiPlayLine}
							disabled={activeExecution?.state === "running"}
							onClick={() => void runNow()}
						>
							{t("runs.execute")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* History Dialog */}
			<Dialog open={Boolean(historyRun)} onOpenChange={(open) => !open && setHistoryRun(null)}>
				<DialogContent className="max-h-[90dvh] max-w-[44rem] overflow-y-auto">
					<DialogHeader>
						<DialogTitle>{`${t("runs.history")} · ${historyRun?.title ?? ""}`}</DialogTitle>
					</DialogHeader>
					<div className="flex flex-col gap-8">
						{historyRecords.length === 0 ? (
							<p className="text-text-muted tr-text-ui">{t("runs.noHistory")}</p>
						) : (
							historyRecords.map((rec) => (
								<div
									key={rec.executionId}
									className="flex flex-col gap-6 rounded-md bg-container-elevated-bg p-12"
								>
									<div className="flex flex-wrap items-center justify-between gap-6 tr-text-metadata">
										<span
											className={cn(
												rec.state === "succeeded"
													? "text-feedback-success"
													: rec.state === "failed"
														? "text-feedback-error"
														: "text-text-muted",
											)}
										>
											{`${rec.state}${rec.exitCode !== undefined && rec.exitCode !== null ? ` · exit ${rec.exitCode}` : ""}${rec.durationMs !== undefined ? ` · ${formatDuration(rec.durationMs)}` : ""}`}
										</span>
										<span className="text-text-subtle">
											{new Date(rec.startedAt).toLocaleString()}
										</span>
									</div>
									{Object.keys(rec.paramsSummary).length > 0 ? (
										<pre className="overflow-auto rounded-sm bg-control-bg px-8 py-4 tr-code-text-small text-text-muted">
											{JSON.stringify(rec.paramsSummary)}
										</pre>
									) : null}
									{rec.output ? (
										<pre className="max-h-192 overflow-auto whitespace-pre-wrap break-all rounded-sm bg-container-terminal-bg p-8 tr-code-text-small text-text-default">
											{rec.output}
										</pre>
									) : null}
									{rec.reportStatus === "generating" ? (
										<span className="inline-flex items-center gap-4 tr-text-metadata text-feedback-info">
											<RiLoader4Line className="size-12 animate-spin" />
											{t("runs.reportGenerating")}
										</span>
									) : rec.reportStatus === "failed" ? (
										<span className="tr-text-metadata text-feedback-error">
											{`${t("runs.reportFailed")}: ${rec.reportError ?? ""}`}
										</span>
									) : rec.reportMarkdown ? (
										<Button
											type="button"
											variant="ghost"
											size="s"
											iconLeft={RiFileTextLine}
											className="self-start"
											onClick={() =>
												setReportModal({
													title: historyRun?.title ?? t("runs.reportSection"),
													record: rec,
												})
											}
										>
											{t("runs.reportView")}
										</Button>
									) : null}
								</div>
							))
						)}
					</div>
				</DialogContent>
			</Dialog>

			{/* Adaptive Markdown + Mermaid Report Modal */}
			<Dialog open={Boolean(reportModal)} onOpenChange={(open) => !open && setReportModal(null)}>
				<DialogContent
					className={cn(
						"max-h-[90dvh] w-[calc(100vw-2rem)] overflow-y-auto",
						reportModal?.record.reportMarkdown && isWideReport(reportModal.record.reportMarkdown)
							? "max-w-[68rem]"
							: "max-w-[44rem]",
					)}
				>
					<DialogHeader>
						<DialogTitle className="flex flex-wrap items-center justify-between gap-8 pr-24">
							<span className="truncate">{`${t("runs.reportSection")} · ${reportModal?.title ?? ""}`}</span>
							{reportModal?.record.reportMarkdown ? (
								<div className="flex shrink-0 items-center gap-4">
									<IconButton
										size="s"
										variant="ghost"
										icon={RiFileCopyLine}
										label={t("common.copy")}
										tooltip={t("common.copy")}
										onClick={() =>
											void navigator.clipboard.writeText(reportModal.record.reportMarkdown ?? "")
										}
									/>
									<IconButton
										size="s"
										variant="ghost"
										icon={RiDownload2Line}
										label={t("runs.reportDownload")}
										tooltip={t("runs.reportDownload")}
										onClick={() =>
											downloadMarkdown(
												`${reportModal.record.runId}-${reportModal.record.executionId.slice(0, 8)}.md`,
												reportModal.record.reportMarkdown ?? "",
											)
										}
									/>
								</div>
							) : null}
						</DialogTitle>
					</DialogHeader>
					{reportModal?.record.reportPath ? (
						<p className="truncate tr-code-text-small text-text-subtle">
							{reportModal.record.reportPath}
						</p>
					) : null}
					{reportModal?.record.reportMarkdown ? (
						<div className="rounded-md bg-container-content-bg p-16">
							<Markdown
								text={reportModal.record.reportMarkdown}
								urlTransform={runReportUrlTransform}
								components={{
									img: ({ src, alt, title }) => {
										const resolvedSrc = resolveRunReportImageSrc(src, {
											workspaceId,
											...(workspace?.worktreePath ? { worktreePath: workspace.worktreePath } : {}),
											resolveWorkspaceUrl: resourceBytesUrl,
										});
										if (!resolvedSrc) return null;
										const workspaceRelPath = resolveRunReportWorkspacePath(
											src,
											workspace?.worktreePath,
										);
										return (
											<a
												href={resolvedSrc}
												target="_blank"
												rel="noopener noreferrer"
												onClick={(event) => {
													if (workspaceRelPath) {
														event.preventDefault();
														void openFileInTab(workspaceId, workspaceRelPath, "keep");
													}
												}}
												className="my-8 block w-fit max-w-full overflow-hidden rounded-md border border-border-muted bg-container-elevated-bg"
											>
												<img
													src={resolvedSrc}
													alt={alt ?? ""}
													title={title}
													loading="lazy"
													className="block max-h-[28rem] max-w-full object-contain"
												/>
											</a>
										);
									},
									a: ({ href, children }) => {
										if (isExternalRunReportLink(href)) {
											return (
												<a href={href} target="_blank" rel="noopener noreferrer">
													{children}
												</a>
											);
										}
										const workspaceRelPath = resolveRunReportWorkspacePath(
											href,
											workspace?.worktreePath,
										);
										if (workspaceRelPath) {
											return (
												<button
													type="button"
													onClick={() => void openFileInTab(workspaceId, workspaceRelPath, "keep")}
													className="cursor-pointer border-0 bg-transparent p-0 text-left text-primary underline focus-visible:focus-ring"
												>
													{children}
												</button>
											);
										}
										return <span>{children}</span>;
									},
								}}
							/>
						</div>
					) : null}
				</DialogContent>
			</Dialog>
		</div>
	);
}
