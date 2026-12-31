import {
	RiCodeSSlashLine,
	RiDeleteBinLine,
	RiDownloadLine,
	RiEyeLine,
	RiFilePdf2Line,
	RiFolderLine,
	RiGitBranchLine,
	RiImageAddLine,
	RiLayoutColumnLine,
	RiSaveLine,
	RiSlideshowLine,
} from "@remixicon/react";
import type { ReportDocument, StudioMediaAsset } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { Markdown } from "@/chat/Markdown";
import { toast } from "@/store";
import { errorText, getTransport } from "@/transport";
import { ReadAloudButton } from "@/tts";
import { ConfirmDialog } from "../ConfirmDialog";
import { stripUnsafeHtml, triggerFileDownload } from "../markdownReportExport";
import { MediaPickerModal } from "./MediaPickerModal";
import { convertReportMarkdownToSlides } from "./reportToSlides";
import {
	downloadBase64File,
	formatStudioDate,
	parseTagsInput,
	STUDIO_INPUT_CLASS,
	STUDIO_TEXTAREA_CLASS,
} from "./shared";

type ViewMode = "preview" | "split" | "edit";

export function ReportTabPane({
	workspaceId,
	projectId,
	reportId,
	onDeleted,
}: {
	workspaceId: string;
	projectId: string;
	reportId: string;
	onDeleted?: () => void;
}) {
	const t = useT();
	const [report, setReport] = useState<ReportDocument | null>(null);
	const [title, setTitle] = useState("");
	const [tagsInput, setTagsInput] = useState("");
	const [content, setContent] = useState("");
	const [dirty, setDirty] = useState(false);
	const [saving, setSaving] = useState(false);
	const [exportingPdf, setExportingPdf] = useState(false);
	const [convertingDeck, setConvertingDeck] = useState(false);
	const [viewMode, setViewMode] = useState<ViewMode>("preview");
	const [mediaOpen, setMediaOpen] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const previewRef = useRef<HTMLDivElement>(null);

	const load = useCallback(() => {
		const run = async () => {
			const doc = await getTransport().request("studio.report.get", {
				id: reportId,
				projectId,
				workspaceId,
			});
			setReport(doc);
			if (doc) {
				setTitle(doc.title);
				setTagsInput(doc.tags.join(", "));
				setContent(doc.content);
				setDirty(false);
			}
		};
		void run().catch((err) => toast.error(errorText(err)));
	}, [reportId, projectId, workspaceId]);

	useEffect(() => {
		load();
	}, [load]);

	const handleSave = useCallback(() => {
		if (!report || !title.trim()) return;
		setSaving(true);
		const run = async () => {
			const updated = await getTransport().request("studio.report.update", {
				id: report.id,
				projectId,
				workspaceId,
				title: title.trim(),
				tags: parseTagsInput(tagsInput),
				content,
			});
			setReport(updated);
			setDirty(false);
			toast.success(t("studio.reports.saved"));
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setSaving(false));
	}, [report, title, tagsInput, content, projectId, workspaceId, t]);

	const handleExportPdf = () => {
		if (!report) return;
		setExportingPdf(true);
		const renderedHtml = previewRef.current
			? stripUnsafeHtml(previewRef.current.innerHTML)
			: undefined;
		const run = async () => {
			if (dirty) {
				await getTransport().request("studio.report.update", {
					id: report.id,
					projectId,
					workspaceId,
					title: title.trim() || report.title,
					tags: parseTagsInput(tagsInput),
					content,
				});
				setDirty(false);
			}
			const res = await getTransport().request("studio.report.exportPdf", {
				id: report.id,
				projectId,
				workspaceId,
				...(renderedHtml ? { renderedHtml } : {}),
			});
			if (res.ok && res.dataBase64 && res.fileName) {
				downloadBase64File(res.fileName, res.dataBase64, "application/pdf");
				toast.success(t("studio.reports.pdfExported", { name: res.fileName }));
			} else {
				toast.error(t("studio.reports.pdfExportFailed"));
			}
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setExportingPdf(false));
	};

	const handleConvertToPresentation = () => {
		if (!report) return;
		setConvertingDeck(true);
		const slides = convertReportMarkdownToSlides(title.trim() || report.title, content);
		const run = async () => {
			await getTransport().request("studio.presentation.create", {
				projectId,
				workspaceId,
				title: title.trim() || report.title,
				scope: report.scope,
				tags: parseTagsInput(tagsInput),
				slides,
			});
			toast.success(t("studio.reports.converted"));
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setConvertingDeck(false));
	};

	const handleDownloadMarkdown = () => {
		if (!report) return;
		const slug = (title.trim() || report.title)
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "");
		triggerFileDownload(`${slug || "report"}.md`, content, "text/markdown;charset=utf-8");
	};

	const handleInsertMedia = (asset: StudioMediaAsset) => {
		const snippet = `\n![${asset.title}](${asset.url})\n`;
		setContent((prev) => `${prev}${snippet}`);
		setDirty(true);
		if (viewMode === "preview") setViewMode("split");
	};

	const handleDelete = () => {
		if (!report) return;
		const run = async () => {
			await getTransport().request("studio.report.delete", {
				id: report.id,
				projectId,
				workspaceId,
			});
			setConfirmDelete(false);
			onDeleted?.();
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	if (!report) {
		return (
			<div className="flex flex-1 items-center justify-center bg-container-workspace-bg p-24 tr-text-ui text-text-muted">
				{t("common.loading")}
			</div>
		);
	}

	return (
		<div className="flex min-h-0 flex-1 flex-col bg-container-workspace-bg">
			{/* Top toolbar */}
			<div className="flex shrink-0 flex-wrap items-center gap-8 border-border-default border-b bg-container-header-bg px-12 py-8">
				<input
					value={title}
					onChange={(e) => {
						setTitle(e.currentTarget.value);
						setDirty(true);
					}}
					className={cn(STUDIO_INPUT_CLASS, "max-w-sm tr-title-compact")}
					aria-label={t("studio.reports.titlePlaceholder")}
				/>

				<span className="inline-flex items-center gap-4 rounded-sm bg-control-bg px-8 py-4 tr-text-metadata text-text-muted">
					{report.scope === "project" ? (
						<RiFolderLine className="size-14" />
					) : (
						<RiGitBranchLine className="size-14" />
					)}
					{report.scope === "project" ? t("studio.scope.project") : t("studio.scope.workspace")}
				</span>

				<span className="tr-text-metadata text-text-subtle">
					{formatStudioDate(report.createdAt)}
				</span>

				<div className="ml-auto flex flex-wrap items-center gap-6">
					<div className="flex items-center rounded-md border border-border-default bg-container-workspace-bg p-2">
						<Button
							variant={viewMode === "preview" ? "primary" : "ghost"}
							size="s"
							iconLeft={RiEyeLine}
							onClick={() => setViewMode("preview")}
						>
							{t("studio.reports.modePreview")}
						</Button>
						<Button
							variant={viewMode === "split" ? "primary" : "ghost"}
							size="s"
							iconLeft={RiLayoutColumnLine}
							onClick={() => setViewMode("split")}
						>
							{t("studio.reports.modeSplit")}
						</Button>
						<Button
							variant={viewMode === "edit" ? "primary" : "ghost"}
							size="s"
							iconLeft={RiCodeSSlashLine}
							onClick={() => setViewMode("edit")}
						>
							{t("studio.reports.modeEdit")}
						</Button>
					</div>

					<ReadAloudButton messageId={`report-${report.id}`} text={content} />

					<Button
						variant="outline"
						size="s"
						iconLeft={RiImageAddLine}
						onClick={() => setMediaOpen(true)}
					>
						{t("studio.insertCapture")}
					</Button>

					<Button
						variant="outline"
						size="s"
						iconLeft={RiDownloadLine}
						onClick={handleDownloadMarkdown}
					>
						.md
					</Button>

					<Button
						variant="outline"
						size="s"
						iconLeft={RiSlideshowLine}
						loading={convertingDeck}
						onClick={handleConvertToPresentation}
					>
						{t("studio.reports.toPresentation")}
					</Button>

					<Button
						variant="outline"
						size="s"
						iconLeft={RiFilePdf2Line}
						loading={exportingPdf}
						onClick={handleExportPdf}
					>
						{t("studio.reports.exportPdf")}
					</Button>

					<Button
						variant="primary"
						size="s"
						iconLeft={RiSaveLine}
						loading={saving}
						disabled={!dirty}
						onClick={handleSave}
					>
						{t("common.save")}
					</Button>

					<IconButton
						icon={RiDeleteBinLine}
						label={t("common.delete")}
						variant="ghost"
						size="s"
						onClick={() => setConfirmDelete(true)}
					/>
				</div>
			</div>

			{/* Tags bar */}
			<div className="flex shrink-0 items-center gap-8 border-border-muted border-b bg-container-content-bg px-12 py-6">
				<span className="tr-text-metadata text-text-subtle">{t("studio.tagsLabel")}</span>
				<input
					value={tagsInput}
					onChange={(e) => {
						setTagsInput(e.currentTarget.value);
						setDirty(true);
					}}
					placeholder={t("studio.tagsPlaceholder")}
					className={cn(STUDIO_INPUT_CLASS, "max-w-md")}
				/>
			</div>

			{/* Body */}
			<div className="flex min-h-0 flex-1 overflow-hidden">
				{viewMode === "edit" || viewMode === "split" ? (
					<div
						className={cn(
							"flex min-h-0 flex-1 flex-col p-12",
							viewMode === "split" ? "border-border-default border-r" : "",
						)}
					>
						<textarea
							value={content}
							onChange={(e) => {
								setContent(e.currentTarget.value);
								setDirty(true);
							}}
							onKeyDown={(e) => {
								if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
									e.preventDefault();
									handleSave();
								}
							}}
							className={cn(STUDIO_TEXTAREA_CLASS, "min-h-0 flex-1 resize-none leading-relaxed")}
						/>
					</div>
				) : null}

				{viewMode === "preview" || viewMode === "split" ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-24">
						<div ref={previewRef} className="mx-auto max-w-4xl">
							<Markdown text={content} wideBlocks />
						</div>
					</div>
				) : null}
			</div>

			<MediaPickerModal
				open={mediaOpen}
				projectId={projectId}
				workspaceId={workspaceId}
				scope={report.scope}
				onClose={() => setMediaOpen(false)}
				onSelect={handleInsertMedia}
			/>

			<ConfirmDialog
				open={confirmDelete}
				onOpenChange={setConfirmDelete}
				title={t("studio.reports.deleteTitle")}
				description={t("studio.reports.deleteBody", { title: report.title })}
				confirmLabel={t("common.delete")}
				cancelLabel={t("common.cancel")}
				destructive
				onConfirm={handleDelete}
			/>
		</div>
	);
}
