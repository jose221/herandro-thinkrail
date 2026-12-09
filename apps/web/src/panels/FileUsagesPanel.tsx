import {
	RiArrowRightUpLine,
	RiCloseLine,
	RiCodeSSlashLine,
	RiGitBranchLine,
	RiSearchEyeLine,
} from "@remixicon/react";
import type { IdeLocation, IdeNavigationSource } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import { FileTypeIcon } from "@thinkrail/ui/file-icon";
import { LoadingRegion } from "@thinkrail/ui/skeleton";
import { cn } from "@thinkrail/ui/utils";
import { useEffect, useMemo, useRef, useState } from "react";

export type UsagesMode = "references" | "implementations";

interface FileGroup {
	path: string;
	items: IdeLocation[];
}

interface FlatRow {
	group: FileGroup;
	location: IdeLocation;
}

function groupByFile(locations: readonly IdeLocation[]): FileGroup[] {
	const groups = new Map<string, IdeLocation[]>();
	for (const location of locations) {
		const bucket = groups.get(location.path);
		if (bucket) bucket.push(location);
		else groups.set(location.path, [location]);
	}
	return [...groups].map(([path, items]) => ({ path, items }));
}

function splitPath(path: string): { dir: string; name: string } {
	const slash = path.lastIndexOf("/");
	return slash < 0
		? { dir: "", name: path }
		: { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

function HighlightedPreview({ preview, symbol }: { preview: string; symbol: string }) {
	if (!symbol) return <>{preview}</>;
	const parts = preview.split(symbol);
	if (parts.length === 1) return <>{preview}</>;
	return (
		<>
			{parts.map((part, index) => (
				<span key={`${part}:${index}`}>
					{part}
					{index < parts.length - 1 ? (
						<mark className="rounded-xs bg-primary-soft px-2 text-primary">{symbol}</mark>
					) : null}
				</span>
			))}
		</>
	);
}

export function FileUsagesPanel({
	symbol,
	sourcePath,
	mode,
	locations,
	source,
	loading,
	onClose,
	onOpen,
}: {
	symbol: string;
	sourcePath: string;
	mode: UsagesMode;
	locations: readonly IdeLocation[];
	source: IdeNavigationSource;
	loading: boolean;
	onClose: () => void;
	onOpen: (location: IdeLocation) => void;
}) {
	const t = useT();
	const panelRef = useRef<HTMLDivElement | null>(null);
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const groups = useMemo(() => groupByFile(locations), [locations]);
	const rows = useMemo<FlatRow[]>(
		() => groups.flatMap((group) => group.items.map((location) => ({ group, location }))),
		[groups],
	);
	const keyOf = (location: IdeLocation) => `${location.path}:${location.line}:${location.column}`;
	const selectedIndex = Math.max(
		0,
		rows.findIndex((row) => keyOf(row.location) === selectedKey),
	);
	const selected = rows[selectedIndex]?.location ?? null;

	useEffect(() => {
		panelRef.current?.focus();
	}, []);
	useEffect(() => {
		setSelectedKey(rows[0] ? keyOf(rows[0].location) : null);
	}, [rows]);

	const move = (delta: number) => {
		const next = rows[Math.min(rows.length - 1, Math.max(0, selectedIndex + delta))];
		if (!next) return;
		const key = keyOf(next.location);
		setSelectedKey(key);
		panelRef.current
			?.querySelector<HTMLElement>(`[data-usage-key="${CSS.escape(key)}"]`)
			?.scrollIntoView({ block: "nearest" });
	};

	const title = mode === "implementations" ? t("usages.implementations") : t("usages.references");
	const headerPath = splitPath(sourcePath);

	return (
		<div
			ref={panelRef}
			tabIndex={-1}
			role="dialog"
			aria-label={`${title} ${symbol}`}
			data-testid="file-usages-panel"
			data-mode={mode}
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.preventDefault();
					event.stopPropagation();
					onClose();
					return;
				}
				if (event.key === "ArrowDown") {
					event.preventDefault();
					move(1);
					return;
				}
				if (event.key === "ArrowUp") {
					event.preventDefault();
					move(-1);
					return;
				}
				if (event.key === "Enter" && selected) {
					event.preventDefault();
					onOpen(selected);
				}
			}}
			className="absolute top-12 right-12 z-30 flex max-h-[min(34rem,70%)] w-[48rem] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-md border border-border-default bg-container-elevated-bg shadow-[var(--shadow-md)] outline-none focus-visible:focus-ring"
		>
			<header className="flex shrink-0 items-center gap-8 border-border-default border-b bg-container-header-bg py-6 pr-8 pl-12">
				<RiCodeSSlashLine className="size-16 shrink-0 text-primary" aria-hidden="true" />
				<div className="flex min-w-0 flex-1 items-baseline gap-8">
					<span className="shrink-0 tr-title-compact text-text-default">{symbol}</span>
					<span className="min-w-0 truncate tr-text-metadata text-text-muted" title={sourcePath}>
						<span className="text-text-subtle">{headerPath.dir}</span>
						{headerPath.name}
					</span>
				</div>
				<span className="shrink-0 tabular-nums tr-text-metadata text-text-muted">
					{loading
						? t("usages.searching")
						: mode === "implementations"
							? t("usages.implementationCount", { count: locations.length })
							: t("usages.referenceCount", { count: locations.length })}
				</span>
				<span
					className={cn(
						"shrink-0 rounded-full px-6 py-2 tr-text-metadata",
						source === "lsp"
							? "bg-feedback-success-subtle text-feedback-success"
							: "bg-primary-soft text-primary",
					)}
				>
					{source === "lsp"
						? t("panels.filePane.usagesSourceLsp")
						: t("panels.filePane.usagesSourceIndex")}
				</span>
				<IconButton
					size="s"
					variant="ghost"
					icon={RiCloseLine}
					label={t("usages.close")}
					onClick={onClose}
				/>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto py-4">
				{loading ? (
					<LoadingRegion rows={4} className="p-8" />
				) : groups.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-6 px-12 py-16 text-center text-text-subtle">
						<RiSearchEyeLine className="size-24" aria-hidden="true" />
						<p className="tr-text-metadata">{t("panels.filePane.noResults")}</p>
					</div>
				) : (
					groups.map((group) => {
						const split = splitPath(group.path);
						return (
							<section key={group.path} className="flex min-w-0 flex-col">
								<div className="flex min-w-0 items-center gap-6 px-12 py-4">
									<FileTypeIcon path={group.path} className="size-14 shrink-0" />
									<span className="min-w-0 truncate tr-text-metadata text-text-default">
										{split.name}
									</span>
									<span className="min-w-0 flex-1 truncate tr-text-metadata text-text-subtle">
										{split.dir}
									</span>
									<span className="shrink-0 tabular-nums tr-text-metadata text-text-subtle">
										{group.items.length}
									</span>
								</div>
								<ul className="flex flex-col">
									{group.items.map((location) => {
										const key = keyOf(location);
										return (
											<li key={key}>
												<button
													type="button"
													data-usage-key={key}
													aria-current={key === selectedKey}
													onClick={() => onOpen(location)}
													onMouseEnter={() => setSelectedKey(key)}
													className={cn(
														"group flex w-full min-w-0 items-center gap-8 py-2 pr-12 pl-24 text-left transition-colors",
														key === selectedKey
															? "bg-control-bg-selected"
															: "hover:bg-control-bg-hovered",
													)}
												>
													<span className="w-40 shrink-0 text-right tabular-nums tr-code-text-small text-text-subtle">
														{location.line}
													</span>
													<code className="min-w-0 flex-1 truncate tr-code-text-small text-text-muted group-hover:text-text-default">
														<HighlightedPreview
															preview={location.preview ?? symbol}
															symbol={symbol}
														/>
													</code>
													<RiArrowRightUpLine
														className="size-12 shrink-0 text-text-subtle opacity-0 transition-opacity group-hover:opacity-100"
														aria-hidden="true"
													/>
												</button>
											</li>
										);
									})}
								</ul>
							</section>
						);
					})
				)}
			</div>
			<footer className="flex shrink-0 items-center gap-6 border-border-default border-t bg-container-header-bg px-12 py-4">
				<RiGitBranchLine className="size-12 shrink-0 text-text-subtle" aria-hidden="true" />
				<span
					className="min-w-0 flex-1 truncate tr-code-text-small text-text-subtle"
					title={selected?.path}
				>
					{selected ? `~/${selected.path}` : t("usages.pickHint")}
				</span>
			</footer>
		</div>
	);
}
