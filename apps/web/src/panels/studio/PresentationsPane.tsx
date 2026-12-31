import {
	RiAddLine,
	RiArrowLeftSLine,
	RiArrowRightSLine,
	RiDeleteBinLine,
	RiEditLine,
	RiFilePdf2Line,
	RiFilePpt2Line,
	RiFolderLine,
	RiGitBranchLine,
	RiPlayLine,
	RiRefreshLine,
	RiSearchLine,
	RiSlideshow3Line,
} from "@remixicon/react";
import {
	PRESENTATION_THEME_PRESETS,
	type PresentationSummary,
	type SlideTransition,
	type StudioScope,
	type StudioSortField,
	type StudioSortOrder,
} from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import { cn } from "@thinkrail/ui/utils";
import { useCallback, useEffect, useState } from "react";
import { selectWorkspaceById, toast, useAppStore } from "@/store";
import { errorText, getTransport } from "@/transport";
import { ConfirmDialog } from "../ConfirmDialog";
import {
	downloadBase64File,
	formatStudioDate,
	openPresentationTab,
	parseTagsInput,
	STUDIO_INPUT_CLASS,
	STUDIO_SELECT_CLASS,
} from "./shared";

const PAGE_SIZE = 12;

export function PresentationsPane({ workspaceId }: { workspaceId: string }) {
	const t = useT();
	const workspace = useAppStore((s) => selectWorkspaceById(s, workspaceId));
	const projectId = workspace?.projectId ?? "";

	const [items, setItems] = useState<PresentationSummary[]>([]);
	const [allTags, setAllTags] = useState<string[]>([]);
	const [total, setTotal] = useState(0);
	const [page, setPage] = useState(1);
	const [scopeFilter, setScopeFilter] = useState<StudioScope | "all">("all");
	const [tagFilter, setTagFilter] = useState("");
	const [search, setSearch] = useState("");
	const [sortBy, setSortBy] = useState<StudioSortField>("updatedAt");
	const [sortOrder, setSortOrder] = useState<StudioSortOrder>("desc");
	const [loading, setLoading] = useState(false);

	const [creating, setCreating] = useState(false);
	const [newTitle, setNewTitle] = useState("");
	const [newSubtitle, setNewSubtitle] = useState("");
	const [newScope, setNewScope] = useState<StudioScope>("project");
	const [newThemeId, setNewThemeId] = useState(
		PRESENTATION_THEME_PRESETS[0]?.id ?? "midnight-executive",
	);
	const [newTransition, setNewTransition] = useState<SlideTransition>("fade");
	const [newTags, setNewTags] = useState("");

	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameValue, setRenameValue] = useState("");
	const [deletingDeck, setDeletingDeck] = useState<PresentationSummary | null>(null);

	const load = useCallback(() => {
		if (!projectId) return;
		setLoading(true);
		const run = async () => {
			const res = await getTransport().request("studio.presentation.list", {
				projectId,
				workspaceId,
				scope: scopeFilter,
				...(search.trim() ? { search: search.trim() } : {}),
				...(tagFilter ? { tag: tagFilter } : {}),
				sortBy,
				sortOrder,
				page,
				pageSize: PAGE_SIZE,
			});
			setItems(res.items);
			setTotal(res.total);
			setAllTags(res.allTags);
		};
		void run()
			.catch((err) => toast.error(errorText(err)))
			.finally(() => setLoading(false));
	}, [projectId, workspaceId, scopeFilter, search, tagFilter, sortBy, sortOrder, page]);

	useEffect(() => {
		load();
	}, [load]);

	const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

	const handleCreate = () => {
		if (!projectId || !newTitle.trim()) return;
		const run = async () => {
			const created = await getTransport().request("studio.presentation.create", {
				projectId,
				workspaceId,
				scope: newScope,
				title: newTitle.trim(),
				...(newSubtitle.trim() ? { subtitle: newSubtitle.trim() } : {}),
				themeId: newThemeId,
				defaultTransition: newTransition,
				tags: parseTagsInput(newTags),
				createdBy: "user",
			});
			setCreating(false);
			setNewTitle("");
			setNewSubtitle("");
			setNewTags("");
			load();
			openPresentationTab({
				workspaceId,
				projectId,
				presentationId: created.id,
				title: created.title,
			});
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	const handleRename = (deck: PresentationSummary) => {
		const trimmed = renameValue.trim();
		if (!trimmed) {
			setRenamingId(null);
			return;
		}
		const run = async () => {
			await getTransport().request("studio.presentation.update", {
				id: deck.id,
				projectId,
				workspaceId,
				title: trimmed,
			});
			setRenamingId(null);
			load();
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	const handleExport = (deck: PresentationSummary, format: "pptx" | "pdf") => {
		const run = async () => {
			const res =
				format === "pptx"
					? await getTransport().request("studio.presentation.exportPptx", {
							id: deck.id,
							projectId,
							workspaceId,
						})
					: await getTransport().request("studio.presentation.exportPdf", {
							id: deck.id,
							projectId,
							workspaceId,
						});
			if (res.ok && res.dataBase64 && res.fileName) {
				downloadBase64File(
					res.fileName,
					res.dataBase64,
					format === "pptx"
						? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
						: "application/pdf",
				);
				toast.success(t("studio.presentations.exported", { name: res.fileName }));
			} else {
				toast.error(t("studio.presentations.exportFailed"));
			}
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	const handleDeleteConfirm = () => {
		if (!deletingDeck) return;
		const target = deletingDeck;
		const run = async () => {
			await getTransport().request("studio.presentation.delete", {
				id: target.id,
				projectId,
				workspaceId,
			});
			setDeletingDeck(null);
			load();
		};
		void run().catch((err) => toast.error(errorText(err)));
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col bg-container-sidebar-bg">
			<div className="flex shrink-0 items-center justify-between gap-8 px-12 pt-12 pb-8">
				<div className="flex min-w-0 items-center gap-6">
					<RiSlideshow3Line className="size-16 shrink-0 text-primary" />
					<span className="truncate tr-title-compact text-text-default">
						{t("studio.presentations.title")}
					</span>
					<span className="rounded-sm bg-control-bg px-6 py-2 tr-text-metadata text-text-muted">
						{total}
					</span>
				</div>
				<div className="flex shrink-0 items-center gap-4">
					<IconButton
						icon={RiRefreshLine}
						label={t("common.refresh")}
						variant="ghost"
						size="s"
						onClick={load}
					/>
					<Button
						variant="primary"
						size="s"
						iconLeft={RiAddLine}
						onClick={() => setCreating((v) => !v)}
					>
						{t("studio.presentations.new")}
					</Button>
				</div>
			</div>

			{creating ? (
				<div className="mx-12 mb-8 flex shrink-0 flex-col gap-8 rounded-md bg-container-elevated-bg p-12">
					<input
						value={newTitle}
						onChange={(e) => setNewTitle(e.currentTarget.value)}
						placeholder={t("studio.presentations.titlePlaceholder")}
						onKeyDown={(e) => {
							if (e.key === "Enter") handleCreate();
						}}
						className={STUDIO_INPUT_CLASS}
					/>
					<input
						value={newSubtitle}
						onChange={(e) => setNewSubtitle(e.currentTarget.value)}
						placeholder={t("studio.presentations.subtitlePlaceholder")}
						className={STUDIO_INPUT_CLASS}
					/>
					<div className="flex flex-wrap items-center gap-8">
						<select
							value={newScope}
							onChange={(e) => setNewScope(e.currentTarget.value as StudioScope)}
							className={STUDIO_SELECT_CLASS}
						>
							<option value="project">{t("studio.scope.project")}</option>
							<option value="workspace">{t("studio.scope.workspace")}</option>
						</select>
						<select
							value={newThemeId}
							onChange={(e) => setNewThemeId(e.currentTarget.value)}
							className={STUDIO_SELECT_CLASS}
						>
							{PRESENTATION_THEME_PRESETS.map((preset) => (
								<option key={preset.id} value={preset.id}>
									{preset.name}
								</option>
							))}
						</select>
						<select
							value={newTransition}
							onChange={(e) => setNewTransition(e.currentTarget.value as SlideTransition)}
							className={STUDIO_SELECT_CLASS}
						>
							<option value="fade">{t("studio.transition.fade")}</option>
							<option value="slide">{t("studio.transition.slide")}</option>
							<option value="zoom">{t("studio.transition.zoom")}</option>
							<option value="flip">{t("studio.transition.flip")}</option>
							<option value="none">{t("studio.transition.none")}</option>
						</select>
					</div>
					<input
						value={newTags}
						onChange={(e) => setNewTags(e.currentTarget.value)}
						placeholder={t("studio.tagsPlaceholder")}
						className={STUDIO_INPUT_CLASS}
					/>
					<div className="flex justify-end gap-8">
						<Button variant="ghost" size="s" onClick={() => setCreating(false)}>
							{t("common.cancel")}
						</Button>
						<Button variant="primary" size="s" disabled={!newTitle.trim()} onClick={handleCreate}>
							{t("studio.presentations.create")}
						</Button>
					</div>
				</div>
			) : null}

			{/* Search, scope & sort bar */}
			<div className="flex shrink-0 flex-col gap-8 px-12 pb-8">
				<div className="relative flex items-center">
					<RiSearchLine className="pointer-events-none absolute left-8 size-14 text-text-subtle" />
					<input
						value={search}
						onChange={(e) => {
							setSearch(e.currentTarget.value);
							setPage(1);
						}}
						placeholder={t("studio.presentations.searchPlaceholder")}
						className={cn(STUDIO_INPUT_CLASS, "pl-24")}
					/>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-8">
					<div className="inline-flex shrink-0 items-center gap-2 rounded-md bg-container-elevated-bg p-2">
						{(["all", "project", "workspace"] as const).map((scopeOpt) => (
							<button
								key={scopeOpt}
								type="button"
								onClick={() => {
									setScopeFilter(scopeOpt);
									setPage(1);
								}}
								className={cn(
									"rounded-sm px-8 py-4 tr-text-metadata transition-colors",
									scopeFilter === scopeOpt
										? "bg-control-bg text-text-default"
										: "text-text-muted hover:text-text-default",
								)}
							>
								{scopeOpt === "all"
									? t("studio.scope.all")
									: scopeOpt === "project"
										? t("studio.scope.project")
										: t("studio.scope.workspace")}
							</button>
						))}
					</div>
					<select
						value={`${sortBy}:${sortOrder}`}
						onChange={(e) => {
							const [f, o] = e.currentTarget.value.split(":") as [StudioSortField, StudioSortOrder];
							setSortBy(f);
							setSortOrder(o);
							setPage(1);
						}}
						className={STUDIO_SELECT_CLASS}
					>
						<option value="updatedAt:desc">{t("studio.sort.newestUpdated")}</option>
						<option value="createdAt:desc">{t("studio.sort.newestCreated")}</option>
						<option value="createdAt:asc">{t("studio.sort.oldestCreated")}</option>
						<option value="title:asc">{t("studio.sort.titleAsc")}</option>
					</select>
				</div>
				{allTags.length > 0 ? (
					<div className="flex flex-wrap items-center gap-4">
						{tagFilter ? (
							<Button
								variant="ghost"
								size="s"
								onClick={() => {
									setTagFilter("");
									setPage(1);
								}}
							>
								{t("studio.clearTag")}
							</Button>
						) : null}
						{allTags.slice(0, 12).map((tag) => (
							<button
								key={tag}
								type="button"
								onClick={() => {
									setTagFilter(tagFilter === tag ? "" : tag);
									setPage(1);
								}}
								className={cn(
									"rounded-sm px-6 py-2 tr-text-metadata transition-colors",
									tagFilter === tag
										? "bg-primary-subtle text-primary"
										: "bg-control-bg text-text-muted hover:bg-control-bg-hovered",
								)}
							>
								#{tag}
							</button>
						))}
					</div>
				) : null}
			</div>

			{/* Deck list */}
			<div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-12 pb-12">
				{loading && items.length === 0 ? (
					<p className="py-24 text-center tr-text-ui text-text-muted">{t("common.loading")}</p>
				) : items.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-8 rounded-md bg-container-elevated-bg px-16 py-24 text-center">
						<span className="flex size-32 items-center justify-center rounded-full bg-control-bg">
							<RiSlideshow3Line className="size-16 text-text-muted" />
						</span>
						<p className="tr-text-ui text-text-default">{t("studio.presentations.empty")}</p>
						<p className="tr-text-metadata text-text-muted">
							{t("studio.presentations.emptyHint")}
						</p>
					</div>
				) : (
					items.map((deck) => (
						<div
							key={deck.id}
							className="flex flex-col gap-6 rounded-md bg-container-workspace-bg p-12 transition-colors hover:bg-container-elevated-bg"
						>
							<div className="flex items-start justify-between gap-8">
								{renamingId === deck.id ? (
									<input
										value={renameValue}
										onChange={(e) => setRenameValue(e.currentTarget.value)}
										onBlur={() => handleRename(deck)}
										onKeyDown={(e) => {
											if (e.key === "Enter") handleRename(deck);
											if (e.key === "Escape") setRenamingId(null);
										}}
										className={STUDIO_INPUT_CLASS}
									/>
								) : (
									<button
										type="button"
										onClick={() =>
											openPresentationTab({
												workspaceId,
												projectId,
												presentationId: deck.id,
												title: deck.title,
											})
										}
										className="min-w-0 flex-1 text-left"
									>
										<div className="truncate tr-title-compact text-text-default hover:text-primary">
											{deck.title}
										</div>
										{deck.subtitle ? (
											<p className="mt-2 truncate tr-text-metadata text-text-muted">
												{deck.subtitle}
											</p>
										) : null}
									</button>
								)}
								<div className="flex shrink-0 items-center gap-2">
									<IconButton
										icon={RiPlayLine}
										label={t("studio.presentations.present")}
										variant="ghost"
										size="s"
										onClick={() =>
											openPresentationTab({
												workspaceId,
												projectId,
												presentationId: deck.id,
												title: deck.title,
												startPresenting: true,
											})
										}
									/>
									<IconButton
										icon={RiFilePpt2Line}
										label={t("studio.presentations.exportPptx")}
										variant="ghost"
										size="s"
										onClick={() => handleExport(deck, "pptx")}
									/>
									<IconButton
										icon={RiFilePdf2Line}
										label={t("studio.presentations.exportPdf")}
										variant="ghost"
										size="s"
										onClick={() => handleExport(deck, "pdf")}
									/>
									<IconButton
										icon={RiEditLine}
										label={t("common.rename")}
										variant="ghost"
										size="s"
										onClick={() => {
											setRenamingId(deck.id);
											setRenameValue(deck.title);
										}}
									/>
									<IconButton
										icon={RiDeleteBinLine}
										label={t("common.delete")}
										variant="ghost"
										size="s"
										onClick={() => setDeletingDeck(deck)}
									/>
								</div>
							</div>

							<div className="flex flex-wrap items-center gap-6 tr-text-metadata text-text-subtle">
								<span className="inline-flex items-center gap-4 rounded-sm bg-control-bg px-6 py-2 text-text-muted">
									{deck.scope === "project" ? (
										<RiFolderLine className="size-12" />
									) : (
										<RiGitBranchLine className="size-12" />
									)}
									{deck.scope === "project"
										? t("studio.scope.project")
										: t("studio.scope.workspace")}
								</span>
								<span>{t("studio.presentations.slidesCount", { count: deck.slideCount })}</span>
								<span>·</span>
								<span>{formatStudioDate(deck.updatedAt)}</span>
								{deck.tags.map((tag) => (
									<span key={tag} className="rounded-sm bg-primary-subtle px-6 py-2 text-primary">
										#{tag}
									</span>
								))}
							</div>
						</div>
					))
				)}
			</div>

			{totalPages > 1 ? (
				<div className="flex shrink-0 items-center justify-between px-12 py-8 tr-text-metadata text-text-muted">
					<span>{t("studio.pagination", { page, totalPages })}</span>
					<div className="flex items-center gap-4">
						<IconButton
							icon={RiArrowLeftSLine}
							label={t("studio.prevPage")}
							variant="ghost"
							size="s"
							disabled={page <= 1}
							onClick={() => setPage((p) => Math.max(1, p - 1))}
						/>
						<IconButton
							icon={RiArrowRightSLine}
							label={t("studio.nextPage")}
							variant="ghost"
							size="s"
							disabled={page >= totalPages}
							onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
						/>
					</div>
				</div>
			) : null}

			<ConfirmDialog
				open={deletingDeck !== null}
				onOpenChange={(open) => {
					if (!open) setDeletingDeck(null);
				}}
				title={t("studio.presentations.deleteTitle")}
				description={t("studio.presentations.deleteBody", {
					title: deletingDeck?.title ?? "",
				})}
				confirmLabel={t("common.delete")}
				cancelLabel={t("common.cancel")}
				destructive
				onConfirm={handleDeleteConfirm}
			/>
		</div>
	);
}
